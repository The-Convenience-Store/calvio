// The menu bar: the mark, the panel under it, and the look at the server every five minutes that feeds both the panel
// and the notifications. Names and titles stay in memory. On disk are only the server, booking ids and start times.

use crate::meetings::{self, Meeting, Seen, Status, MINUTE};
use crate::{signin, version};
use serde_json::{json, Value};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant, SystemTime};
use std::{fs, path::PathBuf};
use tauri::tray::{MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, Rect, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

const WIDTH: f64 = 300.0;

pub enum Ask {
    /// The panel can draw, and write times the way the dashboard does.
    Ready,
    SignedIn(String, String),
    SignedOut(String),
    /// The panel was opened, so its list should be fresh.
    Opened,
}

/// What the panel shows.
#[derive(Default)]
struct Shown {
    server: Option<String>,
    signed_in: bool,
    away: bool,
    list: Vec<Meeting>,
    checked: Option<i64>,
    link: Option<String>,
    profile: Value,
    /// Where a newer version is, when there is one and it has a download page.
    update: Option<String>,
}

pub struct MenuBar {
    ask: Sender<Ask>,
    shown: Mutex<Shown>,
    hidden: Mutex<Option<Instant>>,
}

fn held<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

pub fn tell(app: &AppHandle, ask: Ask) {
    let _ = app.state::<MenuBar>().ask.send(ask);
}

fn now() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(0))
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let (ask, inbox) = channel();
    app.manage(MenuBar { ask, shown: Mutex::default(), hidden: Mutex::default() });

    let (acts, ready) = (app.clone(), app.clone());
    let panel = WebviewWindowBuilder::new(app, "panel", WebviewUrl::App("panel.html".into()))
        .title(crate::name(app))
        .initialization_script(crate::name_script(app))
        .inner_size(WIDTH, 200.0)
        .decorations(false)
        .transparent(true)
        .resizable(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .accept_first_mouse(true)
        .visible(false)
        .on_navigation(move |url| {
            if url.scheme() == "do" {
                act(&acts, url.path());
                return false;
            }
            crate::is_start_page(url)
        })
        .on_page_load(move |_, load| {
            if load.event() == PageLoadEvent::Finished {
                tell(&ready, Ask::Ready);
            }
        })
        .build()?;
    let app_ = app.clone();
    panel.on_window_event(move |e| {
        if matches!(e, WindowEvent::Focused(false)) {
            hide(&app_);
        }
    });

    TrayIconBuilder::with_id("menu-bar")
        .icon_templated(tauri::include_image!("icons/menu-bar.png"))
        .tooltip(crate::name(app))
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { rect, button_state: MouseButtonState::Up, .. } = e {
                toggle(tray.app_handle(), rect);
            }
        })
        .build(app)?;

    // A click on a notification brings the bookings forward.
    let clicked = app.clone();
    if let Err(e) = app.notification().on_action(move |_| show_section(&clicked, "bookings")) {
        eprintln!("notification clicks won't open the app: {e}");
    }

    let app = app.clone();
    std::thread::spawn(move || watch(&app, &inbox));
    Ok(())
}

fn hide(app: &AppHandle) {
    if let Some(p) = app.get_webview_window("panel") {
        let _ = p.hide();
    }
    *held(&app.state::<MenuBar>().hidden) = Some(Instant::now());
}

/// Opens the panel under the mark, or closes it. A click on the mark while it's open has just closed it by taking the
/// focus away, so one that comes right after must not open it again.
fn toggle(app: &AppHandle, mark: Rect) {
    let Some(panel) = app.get_webview_window("panel") else { return };
    if held(&app.state::<MenuBar>().hidden).is_some_and(|t| t.elapsed() < Duration::from_millis(300)) {
        return;
    }
    if panel.is_visible().unwrap_or(false) {
        return hide(app);
    }
    tell(app, Ask::Opened);
    draw(app);
    let at = mark.position.to_physical::<f64>(1.0);
    let screen = app.available_monitors().unwrap_or_default().into_iter().find(|m| {
        let (left, width) = (f64::from(m.position().x), f64::from(m.size().width));
        (left..left + width).contains(&at.x)
    });
    if let Some(m) = screen {
        let (scale, left) = (m.scale_factor(), f64::from(m.position().x));
        let size = mark.size.to_physical::<f64>(scale);
        let x = beside(at.x + size.width / 2.0, WIDTH * scale, left, left + f64::from(m.size().width), 8.0 * scale);
        let _ = panel.set_position(PhysicalPosition::new(x, at.y + size.height + 4.0 * scale));
    }
    let _ = panel.show();
    let _ = panel.set_focus();
}

/// Where the panel's left edge goes: centred under the mark, and always whole on its screen.
fn beside(mark: f64, width: f64, left: f64, right: f64, gap: f64) -> f64 {
    (mark - width / 2.0).min(right - width - gap).max(left + gap)
}

/// What a button in the panel or on the start screen asks for. The names are fixed, and only the app's own pages get here.
pub fn act(app: &AppHandle, what: &str) {
    let (what, detail) = what.split_once('/').unwrap_or((what, ""));
    let state = app.state::<MenuBar>();
    match what {
        "join" => {
            let link = held(&state.shown).list.iter().find(|m| m.id == detail).and_then(|m| m.join.clone());
            hide(app);
            if let Some(link) = link {
                let _ = app.opener().open_url(link, None::<&str>);
            }
        }
        "copy" => copy_link(app),
        "open" => {
            hide(app);
            crate::show_main(app);
        }
        "settings" => show_section(app, "settings"),
        "sign-in" => {
            hide(app);
            let server = if detail.is_empty() { held(&state.shown).server.clone() } else { Some(detail.to_string()) };
            crate::show_main(app);
            if let Some(server) = server.and_then(|s| Url::parse(&s).ok()).filter(signin::private) {
                signin::in_browser(app.clone(), server.origin().ascii_serialization());
            }
        }
        "update" => {
            let page = held(&state.shown).update.clone();
            if let Some(page) = page {
                let _ = app.opener().open_url(page, None::<&str>);
            }
        }
        "close" => hide(app),
        "quit" => app.exit(0),
        _ => {}
    }
}

/// Opens the window on one of the dashboard's screens.
pub fn show_section(app: &AppHandle, section: &str) {
    hide(app);
    crate::show_main(app);
    let server = held(&app.state::<MenuBar>().shown).server.clone().unwrap_or_default();
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.eval(format!("if (location.origin === {}) location.hash = {}", json!(server), json!(section)));
    }
}

pub fn copy_link(app: &AppHandle) {
    use std::io::Write;
    let Some(link) = held(&app.state::<MenuBar>().shown).link.clone() else { return };
    // The Mac's own copy tool, so a menu shortcut can copy too: a page may only copy on a click inside it.
    let copied = std::process::Command::new("/usr/bin/pbcopy").stdin(std::process::Stdio::piped()).spawn().and_then(|mut p| {
        if let Some(mut to) = p.stdin.take() {
            to.write_all(link.as_bytes())?;
        }
        p.wait()
    });
    if let Err(e) = copied {
        eprintln!("the link wasn't copied: {e}");
    }
}

/// Draws the panel from what is known, and makes the window as tall as its content.
fn draw(app: &AppHandle) {
    let Some(panel) = app.get_webview_window("panel") else { return };
    let state = view(&held(&app.state::<MenuBar>().shown), now()).to_string();
    let sized = panel.clone();
    let _ = panel.eval_with_callback(format!("show({state})"), move |height| {
        if let Ok(h) = height.parse::<f64>() {
            let _ = sized.set_size(LogicalSize::new(WIDTH, h.clamp(60.0, 800.0)));
        }
    });
}

fn view(s: &Shown, now: i64) -> Value {
    let row = |m: &Meeting| json!({ "id": m.id, "start": m.start, "who": m.who, "title": m.title, "place": m.place, "join": m.join.is_some() });
    let next = meetings::next(&s.list, now);
    let mut later: Vec<&Meeting> = Vec::new();
    for m in s.list.iter().filter(|m| m.status == Status::Confirmed && next.is_some_and(|n| m.start > n.start)) {
        // A group session is one row, however many guests share it.
        if !later.iter().any(|l| l.start == m.start && l.title == m.title) {
            later.push(m);
        }
    }
    json!({
        "now": now, "signedIn": s.signed_in, "away": s.away, "checked": s.checked, "link": s.link.is_some(), "update": s.update.is_some(),
        "zone": s.profile["timezone"], "hour12": s.profile["time_format"] != "24h",
        "next": next.map(row), "later": later.into_iter().take(20).map(row).collect::<Vec<_>>(),
    })
}

/// Times as the dashboard writes them, in the owner's zone and clock. Asked of the panel's page, which has the Mac's own words for days.
fn times(app: &AppHandle, starts: &[i64], profile: &Value) -> Vec<String> {
    let (tx, rx) = channel();
    let ask = format!("times({}, {}, {})", json!(starts), profile["timezone"], profile["time_format"] != "24h");
    let sent = app.get_webview_window("panel").is_some_and(|p| {
        p.eval_with_callback(ask, move |out| {
            let _ = tx.send(out);
        })
        .is_ok()
    });
    let out = if sent { rx.recv_timeout(Duration::from_secs(5)).unwrap_or_default() } else { String::new() };
    serde_json::from_str(&out).unwrap_or_default()
}

enum Fail {
    /// The server no longer knows this session.
    SignedOut,
    /// No internet, a server that is down, or an answer that makes no sense.
    Away,
}

fn call(server: &str, token: &str, tool: &str, args: &Value) -> Result<Value, Fail> {
    let mut reply = signin::agent()
        .post(format!("{server}/api/action"))
        .header("cookie", format!("owner_session={token}"))
        .send_json(json!({ "tool": tool, "args": args }))
        .map_err(|e| if matches!(e, ureq::Error::StatusCode(401)) { Fail::SignedOut } else { Fail::Away })?;
    reply.body_mut().read_json().map_err(|_| Fail::Away)
}

struct Watch {
    session: Option<(String, String)>,
    seen: Option<Seen>,
    /// When the list was last asked for, and when the owner's settings and the newest version were.
    last: Option<i64>,
    settled: Option<i64>,
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("bookings.json"))
}

fn watch(app: &AppHandle, inbox: &Receiver<Ask>) {
    while !matches!(inbox.recv(), Ok(Ask::Ready) | Err(_)) {}
    // After a restart, the menu bar works before the window has signed in, and without internet.
    let known = file(app).and_then(|f| fs::read_to_string(f).ok()).unwrap_or_default();
    let session = meetings::server_of(&known).and_then(|s| Some((s.clone(), signin::saved(app, &s)?)));
    let seen = session.as_ref().and_then(|(s, _)| meetings::load(&known, s));
    let mut me = Watch { session: None, seen: None, last: None, settled: None };
    if let Some((server, token)) = session {
        signed_in(app, &mut me, server, token);
        me.seen = seen;
    }
    loop {
        if me.session.is_some() {
            let every = if held(&app.state::<MenuBar>().shown).away { MINUTE } else { meetings::EVERY };
            if meetings::due(me.last, now(), every) {
                me.last = Some(now());
                look(app, &mut me);
            }
        }
        draw(app);
        // Woken every 20 seconds, so a Mac that slept asks soon after it wakes.
        match inbox.recv_timeout(Duration::from_secs(20)) {
            Ok(Ask::SignedIn(server, token)) => {
                // The window signs in again at each launch. The same server's known bookings still count.
                let seen = me.session.as_ref().is_some_and(|(s, _)| *s == server).then(|| me.seen.take()).flatten();
                signed_in(app, &mut me, server, token);
                me.seen = seen;
            }
            Ok(Ask::SignedOut(server)) if me.session.as_ref().is_some_and(|(s, _)| *s == server) => {
                me = Watch { session: None, seen: None, last: None, settled: None };
                *held(&app.state::<MenuBar>().shown) = Shown { server: Some(server), ..Shown::default() };
                if let Some(f) = file(app) {
                    let _ = fs::remove_file(f);
                }
            }
            Ok(Ask::Opened) if meetings::due(me.last, now(), MINUTE) => me.last = None,
            Err(RecvTimeoutError::Disconnected) => return,
            _ => {}
        }
    }
}

fn signed_in(app: &AppHandle, me: &mut Watch, server: String, token: String) {
    *held(&app.state::<MenuBar>().shown) = Shown { server: Some(server.clone()), signed_in: true, ..Shown::default() };
    *me = Watch { session: Some((server, token)), seen: None, last: None, settled: None };
}

fn look(app: &AppHandle, me: &mut Watch) {
    let Some((server, token)) = me.session.clone() else { return };
    if let Err(fail) = ask(app, me, &server, &token) {
        match fail {
            Fail::Away => held(&app.state::<MenuBar>().shown).away = true,
            Fail::SignedOut => signin::ended(app, &server, &token),
        }
    }
}

fn ask(app: &AppHandle, me: &mut Watch, server: &str, token: &str) -> Result<(), Fail> {
    let state = app.state::<MenuBar>();
    // The version, the link and the clock hardly ever change, so once an hour is enough.
    if meetings::due(me.settled, now(), 60 * MINUTE) {
        current(app, server);
        let profile = call(server, token, "get_profile", &json!({}))?["result"].take();
        let own = call(server, token, "get_custom_domain", &json!({})).map_or(Value::Null, |mut v| v["result"]["domain"].take());
        let mut s = held(&state.shown);
        s.link = meetings::link(server, &profile, &own);
        s.profile = profile;
        me.settled = Some(now());
    }
    let list = meetings::read(&call(server, token, "list_bookings", &json!({ "include_cancelled": true }))?).map_err(|_| Fail::Away)?;
    let (changes, seen) = meetings::changes(me.seen.as_ref(), &list);
    let profile = {
        let mut s = held(&state.shown);
        (s.list, s.away, s.checked) = (list, false, Some(now()));
        s.profile.clone()
    };
    // Kept before telling, so a crash can't tell the same thing twice.
    if let Some(f) = file(app) {
        let kept = f.parent().map_or(Ok(()), fs::create_dir_all).and_then(|()| fs::write(&f, meetings::save(server, &seen)));
        if let Err(e) = kept {
            eprintln!("the known bookings weren't kept: {e}");
        }
    }
    me.seen = Some(seen);
    if !changes.is_empty() {
        let written = times(app, &changes.iter().map(|c| c.meeting().start).collect::<Vec<_>>(), &profile);
        for (title, body) in meetings::notices(&changes, &written) {
            let _ = app.notification().builder().title(title).body(body).show();
        }
    }
    Ok(())
}

/// Asks the server about versions. One too old to sign in says so in the window.
pub fn current(app: &AppHandle, server: &str) {
    let reply = signin::agent().get(format!("{server}/api/desktop-version")).call().ok().and_then(|mut r| r.body_mut().read_json().ok()).unwrap_or(Value::Null);
    let (page, too_old) = match version::standing(signin::VERSION, &reply) {
        version::Standing::Current => (String::new(), false),
        version::Standing::Newer(p) => (p, false),
        version::Standing::TooOld(p) => (p, true),
    };
    let has_page = !page.is_empty();
    held(&app.state::<MenuBar>().shown).update = has_page.then_some(page);
    if too_old {
        crate::show_start(app, if has_page { "old&page" } else { "old" });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_panel_is_always_whole_on_its_screen() {
        assert!((beside(700.0, 300.0, 0.0, 1440.0, 8.0) - 550.0).abs() < 0.1);
        assert!((beside(1430.0, 300.0, 0.0, 1440.0, 8.0) - 1132.0).abs() < 0.1, "a mark at the right edge");
        assert!((beside(-1430.0, 300.0, -1440.0, 0.0, 8.0) + 1432.0).abs() < 0.1, "a second screen on the left");
    }

    #[test]
    fn the_panel_gets_the_next_meeting_and_one_row_for_each_later_time() {
        let at = |id: &str, start: i64, title: &str| Meeting {
            id: id.into(), start, end: start + 30 * MINUTE, title: title.into(), guest: "Sam".into(), who: "Sam".into(),
            status: Status::Confirmed, place: None, join: Some("https://meet.example/secret".into()),
        };
        let list = vec![at("a", 5, "Intro"), at("b", 90 * MINUTE, "Class"), at("c", 90 * MINUTE, "Class"), at("d", 90 * MINUTE, "Intro")];
        let v = view(&Shown { list, signed_in: true, ..Shown::default() }, 0);
        assert_eq!(v["next"]["id"], "a");
        assert_eq!(v["later"].as_array().unwrap().iter().map(|r| r["id"].as_str().unwrap()).collect::<Vec<_>>(), ["b", "d"]);
        assert!(!v.to_string().contains("secret"), "the link stays in the app; the panel only knows there is one");
        assert_eq!(view(&Shown::default(), 0)["next"], Value::Null);
    }
}
