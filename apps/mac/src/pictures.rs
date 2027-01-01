//! Every screen as it really draws, light and dark, with made-up people, saved as PNGs for the
//! owner to look at. `CALVIO_PICTURES=<folder> cargo run --features pictures`

use std::{
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use futures::channel::mpsc;
use gpui::{AnyWindowHandle, AppContext, Context, Entity, HeadlessAppContext, Pixels, Size, px, size};

use crate::{
    dialogs::Dialog,
    events::{self, Section},
    first::{Calendar, First},
    hours, meetings,
    menu_bar::Shown,
    model, panel,
    screen::Page,
    server,
    shell::{NAME, Shell},
    today::{self, NOW},
    ui::{input, select, theme},
    update::Ready,
};

static TAKING: AtomicBool = AtomicBool::new(false);

/// True while the pictures are drawn, so the clock stands still.
pub fn taking() -> bool {
    TAKING.load(Ordering::Relaxed)
}

const SERVER: &str = "https://book.example.com";
const HOUR: i64 = 3_600_000;

/// What the look at the server would hold, signed in.
fn day() -> Shown {
    let reply = today::sample_reply();
    let mut shown = Shown::default();
    shown.started = true;
    shown.signed_in = true;
    shown.checked = Some(NOW);
    shown.profile = Some(today::sample_owner());
    shown.link = Some(format!("{SERVER}/sam"));
    shown.bookings = model::bookings(&reply).expect("a list");
    shown.set_meetings(meetings::read(&reply).expect("a list"));
    shown
}

fn signed_out() -> Shown {
    let mut shown = Shown::default();
    shown.started = true;
    shown
}

fn offline() -> Shown {
    let mut shown = signed_out();
    shown.signed_in = true;
    shown.away = true;
    shown
}

fn window_size() -> Size<Pixels> {
    size(px(1080.), px(680.))
}

fn save(cx: &mut HeadlessAppContext, window: AnyWindowHandle, path: &Path) {
    cx.run_until_parked();
    cx.update_window(window, |_, window, cx| window.draw(cx).clear(cx)).expect("drawn");
    cx.capture_screenshot(window).expect("a picture").save(path).expect("saved");
    println!("{}", path.display());
}

/// One picture of the window: what's known, then what was pressed.
fn screen(cx: &mut HeadlessAppContext, folder: &Path, path: &Path, shown: Shown, press: impl FnOnce(&mut Shell, &mut gpui::Window, &mut Context<Shell>)) {
    screen_sized(window_size(), cx, folder, path, shown, press);
}

fn screen_sized(
    size: Size<Pixels>,
    cx: &mut HeadlessAppContext,
    folder: &Path,
    path: &Path,
    shown: Shown,
    press: impl FnOnce(&mut Shell, &mut gpui::Window, &mut Context<Shell>),
) {
    let (ask, _) = std::sync::mpsc::channel();
    let (events, _) = mpsc::unbounded();
    let folder = folder.to_path_buf();
    let mut made: Option<Entity<Shell>> = None;
    let window = cx
        .open_window(size, |_, cx| {
            let shell = cx.new(|cx| Shell::new(folder, Arc::new(Mutex::new(shown)), ask, events, cx));
            made = Some(shell.clone());
            shell
        })
        .expect("a window");
    let shell = made.expect("a window's view");
    cx.update_window(window.into(), |_, window, cx| {
        shell.update(cx, |shell, cx| press(shell, window, cx));
    })
    .expect("pressed");
    save(cx, window.into(), path);
}

pub fn take() {
    TAKING.store(true, Ordering::Relaxed);
    let out = PathBuf::from(std::env::var_os("CALVIO_PICTURES").unwrap_or_else(|| ".".into()));
    std::fs::create_dir_all(&out).expect("a folder for the pictures");
    // A made-up server's address, where the app keeps a typed one.
    let folder = std::env::temp_dir().join("calvio-pictures");
    server::remember(&folder, SERVER).expect("an address");

    let text = gpui_platform::current_platform(true).text_system();
    let mut cx = HeadlessAppContext::with_platform(text, Arc::new(()), gpui_platform::current_headless_renderer);
    cx.update(theme::load_fonts);
    cx.update(|cx| cx.bind_keys(input::keys()));
    cx.update(|cx| cx.bind_keys(select::keys()));

    for (look, dark) in [("light", false), ("dark", true)] {
        theme::DARK.store(dark, Ordering::Relaxed);
        let path = |name: &str| out.join(format!("{name}-{look}.png"));

        screen(&mut cx, &folder, &path("today"), day(), |_, _, _| {});
        for page in Page::ALL.into_iter().filter(|page| *page != Page::Today && page.built()) {
            let name = page.name().to_lowercase().replace(' ', "-");
            screen(&mut cx, &folder, &path(&name), day(), |shell, window, cx| shell.go(page, window, cx));
        }
        // Hours is longer than the window, so its page is drawn tall, then each thing that opens over it.
        for (name, what) in [
            ("hours-all", ""),
            ("hours-one-set", "one-set"),
            ("hours-menu", "menu"),
            ("hours-add-set", "add-set"),
            ("hours-rename", "rename"),
            ("hours-delete", "delete"),
            ("hours-add-date", "add-date"),
            ("hours-edit-date", "edit-date"),
        ] {
            let tall = if matches!(what, "" | "one-set") { size(px(1080.), px(1100.)) } else { window_size() };
            screen_sized(tall, &mut cx, &folder, &path(name), day(), |shell, window, cx| {
                shell.go(Page::Hours, window, cx);
                let view = shell.screen_view().and_then(|view| view.downcast::<hours::View>().ok()).expect("the Hours screen");
                view.update(cx, |view, cx| view.show(what, window, cx));
            });
        }
        for (name, section) in [
            ("event-edit", None),
            ("event-edit-link", Some(Section::Link)),
            ("event-edit-description", Some(Section::Description)),
            ("event-edit-limits", Some(Section::Limits)),
            ("event-edit-late", Some(Section::Late)),
            ("event-edit-repeats", Some(Section::Repeats)),
            ("event-edit-waitlist", Some(Section::Waitlist)),
            ("event-edit-hours", Some(Section::Hours)),
            ("event-edit-questions", Some(Section::Questions)),
            ("event-edit-confirm", Some(Section::Confirm)),
            ("event-edit-after", Some(Section::After)),
            ("event-edit-who", Some(Section::Who)),
            ("event-edit-calendar", Some(Section::Calendar)),
        ] {
            screen(&mut cx, &folder, &path(name), day(), |shell, window, cx| {
                shell.go(Page::Events, window, cx);
                let view = shell.screen_view().and_then(|view| view.downcast::<events::View>().ok()).expect("the Event types screen");
                view.update(cx, |view, cx| view.open_first(section, window, cx));
            });
        }
        screen(&mut cx, &folder, &path("event-new"), day(), |shell, window, cx| {
            shell.go(Page::Events, window, cx);
            let view = shell.screen_view().and_then(|view| view.downcast::<events::View>().ok()).expect("the Event types screen");
            view.update(cx, |view, cx| view.edit(None, window, cx));
        });
        for (name, calendar) in [("first", Calendar::Ready), ("first-connected", Calendar::Connected), ("first-own-server", Calendar::Unknown)] {
            let mut new = day();
            new.setup = Some(First { made: Some("Guests can book a 30 minute meeting, Monday to Friday, 9 to 5, Kolkata time.".into()), calendar });
            screen(&mut cx, &folder, &path(name), new, |_, _, _| {});
        }
        screen(&mut cx, &folder, &path("sign-in"), signed_out(), |_, _, _| {});
        // With a typed server in use, the small link is the way back (in a build that has its own server).
        server::remember(&folder, "https://own.example").expect("an address");
        screen(&mut cx, &folder, &path("sign-in-own-server"), signed_out(), |_, _, _| {});
        server::remember(&folder, SERVER).expect("an address");
        screen(&mut cx, &folder, &path("signed-out"), signed_out(), |shell, _, _| {
            shell.ended = true;
        });
        screen(&mut cx, &folder, &path("offline"), offline(), |_, _, _| {});
        screen(&mut cx, &folder, &path("server-address"), signed_out(), |shell, _, cx| {
            shell.change_server(cx);
        });
        screen(&mut cx, &folder, &path("decline"), day(), |shell, window, cx| {
            shell.open_dialog("c", false, window, cx);
        });
        screen(&mut cx, &folder, &path("move"), day(), |shell, window, cx| {
            shell.open_dialog("a", true, window, cx);
            if let Some(Dialog::Move { times, pick, .. }) = &mut shell.dialog {
                let free = [24, 24 + 1, 47, 48].map(|hours| NOW + hours * HOUR + HOUR * 5 / 12);
                *times = Some(Ok(free.to_vec()));
                *pick = Some(free[2]);
            }
        });

        let mut old = signed_out();
        (old.too_old, old.ready) = (true, Some(Ready::sample()));
        screen(&mut cx, &folder, &path("too-old-update"), old, |_, _, _| {});
        screen(&mut cx, &folder, &path("update-failed"), day(), |shell, _, cx| {
            shell.say("The update didn’t go in. Try again.", cx);
        });

        for (name, ready) in [("menu-bar", None), ("menu-bar-update", Some(Ready::sample()))] {
            let mut shown = day();
            shown.ready = ready;
            let window = cx
                .open_window(size(px(300.), px(if name == "menu-bar" { 360. } else { 450. })), |_, cx| {
                    let content = panel::Content::of(&shown, NAME, NOW);
                    let view = panel::still(content, NAME.into(), cx);
                    cx.new(|_| view)
                })
                .expect("a window");
            save(&mut cx, window.into(), &path(name));
        }
    }
}
