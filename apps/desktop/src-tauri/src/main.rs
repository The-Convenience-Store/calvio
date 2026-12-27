// The owner's desktop app: a window onto their booking server's dashboard.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![forbid(unsafe_code)]

mod login_item;
mod meetings;
mod menu_bar;
mod signin;
mod version;

use std::sync::PoisonError;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::webview::DownloadEvent;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_opener::OpenerExt;

const OPEN_EXTERNAL: &str = r#"
// Tells the dashboard it runs in this window, where passkeys and provider sign-ins can't be added.
window.inDesktopApp = true;
document.addEventListener("click", (e) => {
  const a = e.target.closest && e.target.closest("a[target=_blank]");
  if (!a || !/^https?:/.test(a.href)) return;
  e.preventDefault();
  location.href = "open-external:" + a.href;
}, true);
"#;

/// The web link behind an `open-external:` address, query and fragment included.
fn external_target(url: &Url) -> Option<Url> {
    let target = Url::parse(url.as_str().strip_prefix("open-external:")?).ok()?;
    matches!(target.scheme(), "http" | "https").then_some(target)
}

/// A dashboard link that connects a calendar or Zoom. Google turns down its sign-in inside an app's window,
/// so these go to the system browser like sign-in does.
fn is_connect_start(url: &Url) -> bool {
    let parts: Vec<&str> = url.path_segments().into_iter().flatten().collect();
    matches!(url.scheme(), "http" | "https") && matches!(parts[..], ["oauth", _, "start"])
}

fn is_web(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
}

/// What the system may open for a page: web links in the browser, a guest's address in the mail app. Nothing else.
fn opens_outside(url: &Url) -> bool {
    is_web(url) || url.scheme() == "mailto"
}

/// Whether a navigation may happen in this window, given the page it's on. The window stays on the owner's server, the one
/// the start screen opened, because the owner is signed in here; any other site opens in the system browser.
fn stays_in_window(page: Option<&Url>, to: &Url) -> bool {
    is_start_page(to) || (is_web(to) && page.is_none_or(|p| is_start_page(p) || p.origin() == to.origin()))
}

/// The app's own pages, the only ones that may open another site in this window. Windows serves them from
/// `tauri.localhost`. On a Mac that's an ordinary address, where any program on this computer could answer.
fn is_start_page(url: &Url) -> bool {
    url.scheme() == "tauri" || (cfg!(windows) && is_web(url) && url.host_str() == Some("tauri.localhost"))
}

/// Whether the page showing may start a sign-in to this server: the start screen, or the server's own pages. Another
/// server's page must not, since a saved session is brought back into the window it's in.
fn may_sign_in(page: Option<&Url>, server: &str) -> bool {
    Url::parse(server).is_ok_and(|s| stays_in_window(page, &s))
}

/// Whether this signed-out page may drop the saved session: only when it follows the server's own page. Not from the start
/// screen, which a server could still be showing when it redirects to another one's.
fn may_forget(page: Option<&Url>, signed_out: &Url) -> bool {
    page.is_some_and(|p| p.origin() == signed_out.origin())
}

/// The app's name, from its settings, so no screen has it written in.
fn name(app: &AppHandle) -> String {
    app.config().product_name.clone().unwrap_or_default()
}

fn name_script(app: &AppHandle) -> String {
    // The server comes from whoever builds the app, so no address is in the code.
    let server = option_env!("APP_SERVER");
    format!("window.appName = {}; window.appServer = {};", serde_json::json!(name(app)), serde_json::json!(server))
}

/// The start screen's address, kept since the window is usually on the server.
struct Start(Url);

/// Shows the start screen as one of its states: `sign-in`, `out`, `old` or `change`.
pub fn show_start(app: &AppHandle, state: &str) {
    if let (Some(w), Ok(url)) = (app.get_webview_window("main"), app.state::<Start>().0.join(&format!("index.html?{state}"))) {
        let _ = w.navigate(url);
    }
}

pub fn show_main(app: &AppHandle) {
    in_dock(app, true);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// With the window closed the app lives in the menu bar alone, so it leaves the Dock.
#[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
fn in_dock(app: &AppHandle, yes: bool) {
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(if yes { tauri::ActivationPolicy::Regular } else { tauri::ActivationPolicy::Accessory });
}

/// Turns "Open at login" on or off, or with None points it at this copy of the app if it was on. Returns whether it's on now.
fn open_at_login(app: &AppHandle, on: Option<bool>) -> bool {
    let (Ok(home), Ok(exe)) = (app.path().home_dir(), std::env::current_exe()) else { return false };
    let id = &app.config().identifier;
    if on.is_some() || login_item::is_on(&home, id) {
        if let Err(e) = login_item::set(&home, id, &exe, on.unwrap_or(true)) {
            eprintln!("open at login wasn't changed: {e}");
        }
    }
    login_item::is_on(&home, id)
}

/// The app's own menu gets settings, the link, the server and open at login. The rest is what every Mac app has.
fn menus(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, text: &str, keys: Option<&str>| MenuItem::with_id(app, id, text, true, keys);
    let menu = Menu::default(app)?;
    let login = CheckMenuItem::with_id(app, "login", "Open at Login", true, open_at_login(app, None), None::<&str>)?;
    if let Some(own) = menu.items()?.first().and_then(|m| m.as_submenu().cloned()) {
        let (settings, copy) = (item("settings", "Settings", Some("CmdOrCtrl+,"))?, item("copy", "Copy My Link", Some("CmdOrCtrl+Shift+C"))?);
        own.insert_items(&[&settings, &copy, &login, &item("change-server", "Change Server Address", None)?, &PredefinedMenuItem::separator(app)?], 2)?;
    }
    app.set_menu(menu)?;
    app.on_menu_event(move |app, e| match e.id().as_ref() {
        "settings" => menu_bar::show_section(app, "settings"),
        "copy" => menu_bar::copy_link(app),
        "login" => {
            let on = open_at_login(app, Some(login.is_checked().unwrap_or(false)));
            let _ = login.set_checked(on);
        }
        "change-server" => {
            show_start(app, "change");
            show_main(app);
        }
        _ => {}
    });
    Ok(())
}

fn main() {
    // No keychain box for as long as the app runs: a new build is refused what an older one saved, and signs in again.
    #[cfg(target_os = "macos")]
    let _quiet = security_framework::os::macos::keychain::SecKeychain::disable_user_interaction();
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            // Opened by the Mac at login: only the menu bar, until the window is asked for.
            let quiet = std::env::args().any(|a| a == "--in-menu-bar");
            in_dock(app.handle(), !quiet);
            menu_bar::build(app.handle())?;
            let handle = app.handle().clone();
            // The page the window shows now, kept here since the navigation callback can't ask the window.
            let page = std::sync::Arc::new(std::sync::Mutex::new(None::<Url>));
            let loaded = page.clone();
            let (finder, saving) = (app.handle().clone(), std::sync::Mutex::new(None));
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title(name(app.handle()))
                .visible(!quiet)
                .initialization_script(name_script(app.handle()))
                .inner_size(1200.0, 800.0)
                .min_inner_size(400.0, 560.0)
                // Links that would open a new tab (booking pages, meeting links) go to the default browser instead.
                .initialization_script(OPEN_EXTERNAL)
                .on_navigation(move |url| {
                    let here = page.lock().unwrap_or_else(PoisonError::into_inner).clone();
                    // The start screen's own buttons. A server's page has none of these.
                    if url.scheme() == "do" {
                        if here.as_ref().is_some_and(is_start_page) {
                            menu_bar::act(&handle, url.path());
                        }
                        return false;
                    }
                    if signin::is_signed_out(url) && may_sign_in(here.as_ref(), &url.origin().ascii_serialization()) {
                        // Only now has the server ended the session. If signing out fails there, this Mac keeps it.
                        if may_forget(here.as_ref(), url) {
                            signin::forget(&handle, &url.origin().ascii_serialization());
                        }
                        let app = handle.clone();
                        std::thread::spawn(move || show_start(&app, "out"));
                        return false;
                    }
                    // Sign-in happens in the system browser, never in this window.
                    let server = signin::server_of_sign_in(url).or_else(|| signin::server_of_login(url));
                    if let Some(server) = server.filter(|s| may_sign_in(here.as_ref(), s)) {
                        signin::start(handle.clone(), server);
                        return false;
                    }
                    if is_connect_start(url) {
                        let _ = handle.opener().open_url(url.as_str(), None::<&str>);
                        // Show the new connection when the owner comes back from the browser.
                        if let Some(w) = handle.get_webview_window("main") {
                            let _ = w.eval(r#"addEventListener("focus", () => location.reload(), { once: true })"#);
                        }
                        return false;
                    }
                    if url.scheme() == "open-external" {
                        if let Some(target) = external_target(url) {
                            let _ = handle.opener().open_url(target.as_str(), None::<&str>);
                        }
                        return false;
                    }
                    if stays_in_window(here.as_ref(), url) {
                        return true;
                    }
                    if opens_outside(url) {
                        let _ = handle.opener().open_url(url.as_str(), None::<&str>);
                    }
                    false
                })
                // Without this, saving a file does nothing. It goes to Downloads, and Finder shows it there.
                .on_download(move |_, event| {
                    let mut saving = saving.lock().unwrap_or_else(PoisonError::into_inner);
                    match event {
                        // The Mac doesn't say where the file went once it's saved, so remember it here.
                        DownloadEvent::Requested { destination, .. } => *saving = Some(destination.clone()),
                        DownloadEvent::Finished { success: true, .. } => {
                            if let Some(file) = saving.take() {
                                let _ = finder.opener().reveal_item_in_dir(file);
                            }
                        }
                        _ => {}
                    }
                    true
                })
                .on_page_load(move |_, load| *loaded.lock().unwrap_or_else(PoisonError::into_inner) = Some(load.url().clone()))
                .build()?;

            app.manage(Start(window.url()?));
            // Closing the window keeps the menu bar going. Quit is in the menu, and on the panel.
            let closing = window.clone();
            window.on_window_event(move |e| {
                if let WindowEvent::CloseRequested { api, .. } = e {
                    api.prevent_close();
                    let _ = closing.hide();
                    in_dock(closing.app_handle(), false);
                }
            });
            menus(app.handle())
                .map_err(Into::into)
        })
        .build(tauri::generate_context!())
        .expect("the app could not start")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                show_main(app);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_the_whole_link_in_the_browser() {
        for link in [
            "https://zoom.us/j/123?pwd=abc",
            "https://teams.microsoft.com/l/meetup-join/x?context=%7B%22Tid%22%3A1%7D",
            "https://book.example/plan#upgrade",
        ] {
            let wrapped = Url::parse(&format!("open-external:{link}")).unwrap();
            assert_eq!(external_target(&wrapped).unwrap().as_str(), link);
        }
        assert_eq!(external_target(&Url::parse("open-external:file:///etc/passwd").unwrap()), None);
        assert_eq!(external_target(&Url::parse("https://zoom.us/j/1").unwrap()), None);
    }

    #[test]
    fn keeps_the_window_on_the_owners_server() {
        let data = Url::parse("data:text/html,x").unwrap();
        assert!(!stays_in_window(Some(&data), &Url::parse("https://evil.example/").unwrap()), "a data: page can't open another site here");
        let u = |s: &str| Url::parse(s).unwrap();
        let start = u("tauri://localhost/index.html");
        let server = u("https://book.example/dashboard");
        // The start screen opens whichever server the owner typed, and any redirect on the way.
        for from in [None, Some(&start)] {
            assert!(stays_in_window(from, &server));
            assert!(stays_in_window(from, &u("http://localhost:8787/dashboard")));
        }
        assert!(stays_in_window(Some(&server), &u("https://book.example/login?out")));
        assert!(stays_in_window(Some(&server), &u("tauri://localhost/index.html?change")), "back to the start screen");
        for other in ["https://evil.example/", "http://book.example/dashboard", "https://book.example:8443/", "https://sub.book.example/"] {
            assert!(!stays_in_window(Some(&server), &u(other)), "{other}");
        }
    }

    #[test]
    fn only_windows_serves_the_start_screen_from_a_web_address() {
        for at in ["http://tauri.localhost/index.html", "https://tauri.localhost/"] {
            let (at, server) = (Url::parse(at).unwrap(), Url::parse("https://book.example/dashboard").unwrap());
            assert_eq!(is_start_page(&at), cfg!(windows));
            assert_eq!(stays_in_window(Some(&at), &server), cfg!(windows));
            assert_eq!(stays_in_window(Some(&server), &at), cfg!(windows));
        }
    }

    #[test]
    fn a_guests_address_opens_in_the_mail_app() {
        let (start, server) = (Url::parse("tauri://localhost/index.html").unwrap(), Url::parse("https://book.example/dashboard").unwrap());
        for (to, outside) in [("mailto:robin@example.com", true), ("file:///etc/passwd", false), ("data:text/html,x", false), ("about:blank", false), ("other-app:run", false)] {
            let to = Url::parse(to).unwrap();
            assert_eq!(opens_outside(&to), outside, "{to}");
            for from in [None, Some(&start), Some(&server)] {
                assert!(!stays_in_window(from, &to), "{to}");
            }
        }
    }

    #[test]
    fn one_server_cannot_touch_anothers_saved_session() {
        let u = |s: &str| Url::parse(s).unwrap();
        let (mine, start) = (u("https://book.example/dashboard"), u("tauri://localhost/index.html"));
        for from in [None, Some(&start), Some(&mine)] {
            assert!(may_sign_in(from, "https://book.example"));
        }
        assert!(may_forget(Some(&mine), &u("https://book.example/login?out")));
        for other in ["https://evil.example/", "https://sub.book.example/", "http://book.example/", "https://book.example:8443/", "data:text/html,x"] {
            assert!(!may_sign_in(Some(&u(other)), "https://book.example"), "{other}");
            assert!(!may_forget(Some(&u(other)), &u("https://book.example/login?out")), "{other}");
        }
        assert!(!may_forget(Some(&start), &u("https://book.example/login?out")), "a redirect while the start screen still shows");
        assert!(!may_forget(None, &u("https://book.example/login?out")));
    }

    #[test]
    fn sends_connect_links_to_the_browser() {
        for u in ["https://book.example/oauth/google/start", "http://localhost:8787/oauth/zoom/start"] {
            assert!(is_connect_start(&Url::parse(u).unwrap()), "{u}");
        }
        for u in ["https://book.example/oauth/google/callback?code=c", "https://book.example/dashboard", "https://accounts.google.com/o/oauth2/v2/auth"] {
            assert!(!is_connect_start(&Url::parse(u).unwrap()), "{u}");
        }
    }
}
