//! The app's own menu, at the top of the screen. `main.rs` calls `install`, then `refresh` and `server_confirmed`.

use std::{
    io,
    path::{Path, PathBuf},
    rc::Rc,
    sync::{Arc, Mutex, MutexGuard, PoisonError, mpsc::Sender},
};

use gpui::{App, ClipboardItem, Global, KeyBinding, Menu, MenuItem, OsAction, actions};

use crate::{
    login_item,
    menu_bar::{Ask, Shown},
    server::{self, Session},
    shell, signin,
    ui::input::{Copy as CopyText, Cut, Paste, SelectAll},
};

actions!(calvio_menu, [CopyMyLink, OpenAtLogin, ChangeServer, SignOut, Quit, Hide, HideOthers, ShowAll, Minimise]);

/// Said after Sign Out when the server didn't hear of it.
pub const NOT_TOLD: &str = "You’re signed out on this Mac, but the server couldn’t be told.";

/// What the menu shows that can change.
#[derive(Clone, Copy, PartialEq)]
struct Now {
    signed_in: bool,
    link: bool,
    at_login: bool,
}

struct Own {
    id: &'static str,
    name: &'static str,
    home: PathBuf,
    shown: Arc<Mutex<Shown>>,
    ask: Sender<Ask>,
}

impl Own {
    fn shown(&self) -> MutexGuard<'_, Shown> {
        self.shown.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn link(&self) -> Option<String> {
        self.shown().link.clone()
    }

    fn now(&self) -> Now {
        let at_login = login_item::is_on(&self.home, self.id);
        // One lock for both: `self.link()` here would wait forever for the one `self.shown()` still holds.
        let shown = self.shown();
        Now { signed_in: shown.signed_in, link: shown.link.is_some(), at_login }
    }

    fn toggle_login(&self, on: bool) {
        let done = std::env::current_exe().and_then(|exe| login_item::set(&self.home, self.id, &exe, on));
        if let Err(e) = done {
            eprintln!("open at login wasn't changed: {e}");
        }
    }
}

struct Installed {
    own: Rc<Own>,
    last: Now,
}

impl Global for Installed {}

/// Sets the menu. `change_server` opens the address screen and nothing else: nobody is signed out by the click.
/// `signed_out` runs after Sign Out: the window then shows the sign-in screen. It's given false when the server couldn't
/// be told, and the window says `NOT_TOLD`.
pub fn install(
    id: &'static str,
    name: &'static str,
    shown: Arc<Mutex<Shown>>,
    ask: Sender<Ask>,
    change_server: impl Fn(&mut App) + 'static,
    signed_out: impl Fn(bool, &mut App) + 'static,
    cx: &mut App,
) {
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else { return };
    let own = Rc::new(Own { id, name, home, shown, ask });
    // A moved app still opens at login.
    if own.now().at_login {
        own.toggle_login(true);
    }

    // The text fields bind their own keys, in `ui::input::keys`.
    cx.bind_keys([
        KeyBinding::new("cmd-shift-c", CopyMyLink, None),
        KeyBinding::new("cmd-q", Quit, None),
        KeyBinding::new("cmd-h", Hide, None),
        KeyBinding::new("cmd-alt-h", HideOthers, None),
        KeyBinding::new("cmd-m", Minimise, None),
    ]);
    cx.on_action(|_: &Hide, cx| cx.hide());
    cx.on_action(|_: &HideOthers, cx| cx.hide_other_apps());
    cx.on_action(|_: &ShowAll, cx| cx.unhide_other_apps());
    // A menu action runs inside the window's own update, where the window can't be reached.
    cx.on_action(|_: &Minimise, cx| {
        cx.defer(|cx| {
            if let Some(window) = cx.active_window() {
                // Fails only if it closed in between.
                let _ = window.update(cx, |_, window, _| window.minimize_window());
            }
        });
    });
    cx.on_action(|_: &Quit, cx| cx.quit());
    cx.on_action({
        let own = own.clone();
        move |_: &CopyMyLink, cx| {
            if let Some(link) = own.link() {
                cx.write_to_clipboard(ClipboardItem::new_string(link));
            }
        }
    });
    cx.on_action({
        let own = own.clone();
        move |_: &OpenAtLogin, cx| {
            own.toggle_login(!own.now().at_login);
            refresh(cx);
        }
    });
    cx.on_action(move |_: &ChangeServer, cx| change_server(cx));
    let signed_out = Rc::new(signed_out);
    cx.on_action({
        let own = own.clone();
        move |_: &SignOut, cx| {
            let (id, done) = (own.id, signed_out.clone());
            let session = server::folder(id).and_then(|folder| server::chosen(&folder)).and_then(|server| signin::saved(id, &server));
            signin::cancel();
            // Off the main thread: the server is asked to end the session. With none to read, it can't be.
            let leaving = cx.background_executor().spawn(async move { session.is_some_and(|session| signin::sign_out(id, &session)) });
            // At once, so this arrives before any later sign-in.
            let _ = own.ask.send(Ask::SignedOut);
            cx.spawn(async move |cx| {
                let told = leaving.await;
                cx.update(|cx| done(told, cx));
            })
            .detach();
        }
    });

    let last = own.now();
    set(name, last, cx);
    cx.set_global(Installed { own, last });
}

/// Sets the menu again only if what it shows has changed, so an open menu isn't pulled away for nothing. Call it on
/// each `Tell::Draw`: GPUI says nothing when a menu opens.
// shortcut: a change made outside the app shows up to 20 seconds late. Ask AppKit for the opening when that matters.
pub fn refresh(cx: &mut App) {
    let Some(installed) = cx.try_global::<Installed>() else { return };
    let (own, now) = (installed.own.clone(), installed.own.now());
    if now != installed.last {
        set(own.name, now, cx);
        cx.set_global(Installed { own, last: now });
    }
}

/// Whether `address` is a server the app may sign in to, and not the one it has.
fn is_another(address: &str, current: Option<&str>) -> bool {
    server::server_from(address).is_some_and(|new| Some(new.as_str()) != current)
}

/// The address screen's button. For a different address everything on this Mac changes first, in one go, then `done`
/// runs: start the sign-in there. The old server is told afterwards. The same address runs `done` at once. When the old
/// address can't be removed, nothing changes and `done` doesn't run.
pub fn server_confirmed(address: &str, done: impl FnOnce(&mut App) + 'static, cx: &mut App) {
    let Some(own) = cx.try_global::<Installed>().map(|installed| installed.own.clone()) else { return };
    let id = own.id;
    let Some(folder) = server::folder(id) else { return done(cx) };
    if !is_another(address, server::chosen(&folder).as_deref()) {
        return done(cx);
    }
    // A sign-in still waiting in the browser must not save after this.
    signin::cancel();
    match leave(&folder, |server| signin::saved(id, server), |session| signin::remove(id, session)) {
        Ok(session) => {
            // Before `done`, so this arrives before any later sign-in. The watch is gone only when the app is closing.
            let _ = own.ask.send(Ask::SignedOut);
            if let Some(session) = session {
                // Not `signin::sign_out`: that would stop the sign-in `done` starts.
                cx.background_executor().spawn(async move { server::end_session(&session) }).detach();
            }
            done(cx);
        }
        Err(e) => eprintln!("the server's address wasn't removed: {e}"),
    }
}

/// Forgets the address in `folder` and then its saved session, which is given back to end at its server. The address
/// goes first: if it can't, the person stays signed in where they are. Waits for no server.
fn leave(folder: &Path, saved: impl FnOnce(&str) -> Option<Session>, remove: impl FnOnce(&Session)) -> io::Result<Option<Session>> {
    let session = server::chosen(folder).and_then(|server| saved(&server));
    server::forget_server(folder)?;
    if let Some(session) = &session {
        remove(session);
    }
    Ok(session)
}

fn set(name: &str, now: Now, cx: &mut App) {
    let mut own = vec![MenuItem::action("Copy My Link", CopyMyLink).disabled(!now.link), MenuItem::action("Open at Login", OpenAtLogin).checked(now.at_login)];
    own.push(MenuItem::action("Change Server Address", ChangeServer));
    own.push(MenuItem::separator());
    if now.signed_in {
        own.extend([MenuItem::action("Sign Out", SignOut), MenuItem::separator()]);
    }
    own.extend([
        MenuItem::action(format!("Hide {name}"), Hide),
        MenuItem::action("Hide Others", HideOthers),
        MenuItem::action("Show All", ShowAll),
        MenuItem::separator(),
    ]);
    own.push(MenuItem::action(format!("Quit {name}"), Quit));
    cx.set_menus([
        Menu::new(name.to_string()).items(own),
        Menu::new("Edit").items([
            MenuItem::os_action("Cut", Cut, OsAction::Cut),
            MenuItem::os_action("Copy", CopyText, OsAction::Copy),
            MenuItem::os_action("Paste", Paste, OsAction::Paste),
            MenuItem::os_action("Select All", SelectAll, OsAction::SelectAll),
        ]),
        Menu::new("Window").items([MenuItem::action("Minimise", Minimise), MenuItem::action("Close Window", shell::CloseWindow)]),
    ]);
}

#[cfg(test)]
mod tests {
    use std::{sync::mpsc::channel, thread, time::Duration};

    use super::*;

    #[test]
    fn reading_the_menu_never_waits_for_itself() {
        let mut shown = Shown::default();
        shown.signed_in = true;
        shown.link = Some("https://book.example/mira".into());
        let (ask, _inbox) = channel();
        let own = Own { id: "calvio.test", name: "Calvio", home: PathBuf::from("/nowhere"), shown: Arc::new(Mutex::new(shown)), ask };
        let (done, answer) = channel();
        // On its own thread, so a stuck read fails this test instead of hanging it.
        thread::spawn(move || done.send(own.now()));
        let now = answer.recv_timeout(Duration::from_secs(5)).expect("no answer: it waits for its own lock");
        assert!(now.signed_in && now.link && !now.at_login);
    }

    #[test]
    fn only_a_different_server_signs_out() {
        let current = Some("https://book.example");
        assert!(!is_another("https://book.example/dashboard", current));
        assert!(!is_another("not an address", current), "a slip costs nothing");
        assert!(is_another("https://other.example", current));
        assert!(is_another("https://book.example", None));
    }

    /// A made-up server that takes a connection and never answers, and a folder that remembers it.
    fn silent_server(name: &str) -> (std::net::TcpListener, PathBuf, Session) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let folder = std::env::temp_dir().join(format!("calvio-{name}-{}", std::process::id()));
        server::remember(&folder, &address).unwrap();
        let session = Session::new(&address, &"a".repeat(43)).unwrap();
        (listener, folder, session)
    }

    #[test]
    fn leaving_waits_for_no_server() {
        let (_listener, folder, session) = silent_server("silent");
        let mut removed = false;
        let started = std::time::Instant::now();
        let left = leave(&folder, |_| Some(session.clone()), |_| removed = true).unwrap();
        assert!(started.elapsed() < Duration::from_secs(2), "it asked the old server first");
        assert!(left == Some(session) && removed && !folder.join("server").exists());
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn an_address_that_stays_keeps_its_session() {
        use std::os::unix::fs::PermissionsExt;

        let (_listener, folder, session) = silent_server("kept");
        let lock = |mode| std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(mode)).unwrap();
        let mut removed = false;
        lock(0o500);
        let left = leave(&folder, |_| Some(session.clone()), |_| removed = true);
        lock(0o700);
        assert!(left.is_err() && !removed, "the session went although the address stayed");
        std::fs::remove_dir_all(folder).unwrap();
    }
}
