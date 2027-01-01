//! The window: its frame, what it shows, and what its buttons do. The look at the server is
//! `menu_bar::watch`'s, so nothing is asked twice.

use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    rc::Rc,
    sync::{Arc, Mutex, PoisonError, mpsc::Sender},
    time::{Duration, SystemTime},
};

use futures::channel::mpsc::UnboundedSender;
use gpui::{
    AnyElement, ClipboardItem, Context, Div, Entity, FocusHandle, Focusable, FontWeight, KeyBinding, KeyDownEvent, Render, Role, ScrollHandle, SharedString,
    Window, actions, div, prelude::*, px, rgb,
};

use crate::{
    actions as booking,
    dialogs::{self, Dialog},
    first, menu,
    menu_bar::{Ask, Shown},
    screen::{Host, Open, Page},
    server::{self, Fail, Session},
    signin::{self, Failed, Heard},
    today::{self, Act, MARK, OnAct, State},
    ui::{
        input::TextInput,
        parts::{Kind, button, display, icon},
        theme::{self, Palette, SANS},
    },
    version::{Standing, web_link},
};

pub const NAME: &str = "Calvio";
/// Its own id while the old app is on the same Mac, so neither takes the other's keychain entry.
pub const ID: &str = "ai.theconveniencestore.booking.next";

actions!(calvio, [NextControl, PreviousControl, CloseWindow, Dismiss]);

pub fn keys() -> [KeyBinding; 4] {
    [
        KeyBinding::new("tab", NextControl, None),
        KeyBinding::new("shift-tab", PreviousControl, None),
        KeyBinding::new("cmd-w", CloseWindow, None),
        KeyBinding::new("escape", Dismiss, None),
    ]
}

/// What happens off the main thread, and in the menu bar.
pub enum Event {
    Draw,
    SessionEnded,
    TooOld(String),
    MarkClicked,
    SignedIn(Result<Session, Failed>),
    Heard(Heard),
}

pub struct Shell {
    pub shown: Arc<Mutex<Shown>>,
    pub ask: Sender<Ask>,
    pub events: UnboundedSender<Event>,
    folder: PathBuf,
    /// The build's own server. A field, so a test can give one.
    built_in: Option<String>,
    focus: FocusHandle,
    dialog_focus: FocusHandle,
    pub(crate) dialog: Option<Dialog>,
    page: Page,
    /// The screen for `page`, unless that's Today.
    open: Option<Box<dyn Open>>,
    /// The focus of the open screen's dialog, while it has one.
    over: Option<FocusHandle>,
    address: Entity<TextInput>,
    bad_address: bool,
    /// Change Server Address was picked, and there's a way back.
    changing: bool,
    /// The saved session was turned down, which reads differently from never having signed in.
    pub ended: bool,
    pub sign_in_failed: bool,
    pub too_old: Option<String>,
    /// Pressed buttons by booking id. None: not answered yet. Some: when it was answered; the
    /// button waits for a list asked for since.
    busy: HashMap<String, Option<i64>>,
    message: Option<SharedString>,
    messages: usize,
}

pub fn now() -> i64 {
    // The pictures are of one made-up morning.
    #[cfg(feature = "pictures")]
    if crate::pictures::taking() {
        return crate::today::NOW;
    }
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(0))
}

/// The saved session for `server`, from the keychain.
pub fn session(server: &str) -> Option<Session> {
    // A picture run never touches the owner's keychain.
    #[cfg(feature = "pictures")]
    if crate::pictures::taking() {
        return None;
    }
    signin::saved(ID, server)
}

impl Shell {
    pub fn new(folder: PathBuf, shown: Arc<Mutex<Shown>>, ask: Sender<Ask>, events: UnboundedSender<Event>, cx: &mut Context<Self>) -> Self {
        Self {
            shown,
            ask,
            events,
            folder,
            built_in: server::built_in(),
            focus: cx.focus_handle(),
            dialog_focus: cx.focus_handle(),
            dialog: None,
            page: Page::Today,
            open: None,
            over: None,
            address: cx.new(|cx| TextInput::new("Server address", "https://", cx)),
            bad_address: false,
            changing: false,
            ended: false,
            sign_in_failed: false,
            too_old: None,
            busy: HashMap::new(),
            message: None,
            messages: 0,
        }
    }

    /// The menu's Sign Out. The sign-in screen follows from nobody being signed in.
    pub fn signed_out(&mut self, told: bool, cx: &mut Context<Self>) {
        (self.ended, self.sign_in_failed, self.changing) = (false, false, false);
        self.dialog = None;
        self.busy.clear();
        if !told {
            self.say(menu::NOT_TOLD, cx);
        }
        cx.notify();
    }

    /// Opens the address screen and nothing else: nobody is signed out by the click.
    pub fn change_server(&mut self, cx: &mut Context<Self>) {
        let current = server::typed(&self.folder).unwrap_or_default();
        self.address.update(cx, |field, cx| field.set_text(&current, cx));
        (self.changing, self.bad_address, self.dialog) = (true, false, None);
        cx.notify();
    }

    /// What this window needs each time one is opened.
    pub fn attach(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        window.focus(&self.focus, cx);
        // Light and dark follow the Mac while the window is open.
        window.observe_window_appearance(|window, _| window.refresh()).detach();
        // Coming forward asks again, at most once a minute.
        cx.observe_window_activation(window, |this, window, _| {
            if window.is_window_active() {
                let _ = this.ask.send(Ask::Opened);
            }
        })
        .detach();
    }

    pub fn server(&self) -> Option<String> {
        server::pick(&self.folder, self.built_in.clone())
    }

    /// The first screen's small link. Without a server of the build's own the address is asked for first anyway.
    fn link(&self) -> Option<Act> {
        if server::back(&self.folder, self.built_in.clone()).is_some() {
            return Some(Act::Hosted);
        }
        self.built_in.is_some().then_some(Act::OwnServer)
    }

    /// Read from the keychain each time, so no second copy of the session is kept.
    fn session(&self) -> Option<Session> {
        session(&self.server()?)
    }

    /// A side bar entry. The screen is made when it's picked and dropped when another is.
    /// The open screen, for the pictures to open its dialogs.
    #[cfg(feature = "pictures")]
    pub(crate) fn screen_view(&self) -> Option<gpui::AnyView> {
        self.open.as_ref().map(|open| open.view())
    }

    pub(crate) fn go(&mut self, page: Page, window: &mut Window, cx: &mut Context<Self>) {
        if page == self.page || !page.built() {
            return;
        }
        let host = Host { folder: self.folder.clone(), shown: self.shown.clone(), ask: self.ask.clone(), shell: cx.weak_entity() };
        (self.page, self.open, self.over) = (page, page.open(host, window, cx), None);
        if let Some(open) = &self.open {
            open.watch(cx);
        }
        window.focus(&self.focus, cx);
        cx.notify();
    }

    fn state(&self) -> State {
        if self.changing {
            return State::Setup { bad: self.bad_address };
        }
        let shown = self.shown.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(page) = self.too_old.clone().or_else(|| shown.too_old.then(|| shown.update.clone().unwrap_or_default())) {
            return State::TooOld { page: page.into(), ready: shown.ready.is_some() };
        }
        if !shown.started {
            return State::Loading;
        }
        if !shown.signed_in {
            let failed = self.sign_in_failed;
            return if self.server().is_none() {
                State::Setup { bad: self.bad_address }
            } else if self.ended {
                State::SignedOut { failed }
            } else {
                State::Welcome { failed, link: self.link() }
            };
        }
        let (Some(checked), Some(me)) = (shown.checked, shown.profile.as_ref()) else {
            return if shown.away { State::Offline } else { State::Loading };
        };
        if let Some(first) = &shown.setup {
            return State::First { first: first.clone(), link: shown.link.clone().map(Into::into) };
        }
        let old = shown.away.then(|| format!("We can’t reach {NAME}. Checked at {}.", crate::model::time(checked, me)).into());
        let busy: HashSet<String> = self.busy.keys().cloned().collect();
        today::state(&shown.bookings, me, shown.link.as_deref(), old, &busy, now())
    }

    pub(crate) fn say(&mut self, words: impl Into<SharedString>, cx: &mut Context<Self>) {
        self.message = Some(words.into());
        self.messages += 1;
        let mine = self.messages;
        cx.notify();
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(Duration::from_secs(6)).await;
            this.update(cx, |this, cx| {
                if this.messages == mine {
                    this.message = None;
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    /// Puts the new version in place and starts it. It's taken out first, so a second press finds nothing to do.
    pub fn update(&mut self, cx: &mut Context<Self>) {
        let taken = self.shown.lock().unwrap_or_else(PoisonError::into_inner).ready.take();
        let Some(ready) = taken else { return };
        self.say(format!("Updating. {NAME} opens again in a moment."), cx);
        cx.spawn(async move |this, cx| {
            let (done, ready) = cx.background_executor().spawn(async move { (ready.install(), ready) }).await;
            this.update(cx, |this, cx| match done {
                Ok(()) => cx.restart(),
                Err(why) => {
                    eprintln!("the update wasn't put in: {why}");
                    this.shown.lock().unwrap_or_else(PoisonError::into_inner).ready = Some(ready);
                    this.say("The update didn’t go in. Try again.", cx);
                }
            })
            .ok();
        })
        .detach();
    }

    /// Sends what a button asked for, once. The id stays busy until the list has caught up.
    fn send(&mut self, id: String, job: impl FnOnce(&Session, &str) -> Result<String, Fail> + Send + 'static, cx: &mut Context<Self>) {
        // A version the server turned away runs nothing.
        let too_old = self.shown.lock().unwrap_or_else(PoisonError::into_inner).too_old;
        if too_old || self.busy.contains_key(&id) {
            return;
        }
        let Some(session) = self.session() else {
            // Nothing was sent. The watch finds out why and the window follows.
            self.say(booking::NOT_READ, cx);
            let _ = self.ask.send(Ask::Again);
            return;
        };
        self.busy.insert(id.clone(), None);
        cx.notify();
        let booking = id.clone();
        let work = cx.background_executor().spawn(async move { job(&session, &booking) });
        cx.spawn(async move |this, cx| {
            let done = work.await;
            this.update(cx, |this, cx| {
                match done {
                    Ok(words) => {
                        this.busy.insert(id, Some(now()));
                        this.say(words, cx);
                    }
                    Err(fail) => {
                        this.busy.remove(&id);
                        this.say(booking::failed(&fail).to_string(), cx);
                    }
                }
                let _ = this.ask.send(Ask::Again);
            })
            .ok();
        })
        .detach();
    }

    pub fn sign_in(&mut self, cx: &mut Context<Self>) {
        let Some(server) = self.server() else { return };
        self.sign_in_failed = false;
        cx.notify();
        let folder = self.folder.clone();
        let events = self.events.clone();
        std::thread::spawn(move || {
            let heard = events.clone();
            let done = signin::sign_in(ID, &folder, NAME, &server, move |what| {
                let _ = heard.unbounded_send(Event::Heard(what));
            });
            let too_old = matches!(done, Err(Failed::TooOld));
            let _ = events.unbounded_send(Event::SignedIn(done));
            // The update screen needs the page to update from.
            if too_old && let Standing::TooOld(page) = server::current(&server) {
                let _ = events.unbounded_send(Event::TooOld(page));
            }
        });
    }

    pub(crate) fn open_dialog(&mut self, id: &str, moving: bool, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy.contains_key(id) {
            return;
        }
        let shown = self.shown.lock().unwrap_or_else(PoisonError::into_inner);
        let (Some(b), Some(me)) = (shown.bookings.iter().find(|b| b.id == id).cloned(), shown.profile.clone()) else {
            return;
        };
        drop(shown);
        // A group's time can't be moved for one of its guests.
        if moving && b.group.is_some() {
            return;
        }
        let told = b.told(&me);
        if moving {
            let guest = match b.one_guest() {
                Some(name) => name.to_string(),
                None => format!("{} guests", b.group.unwrap_or_default()),
            };
            self.dialog = Some(Dialog::Move {
                id: b.id.clone(),
                what: format!("{} with {guest}", b.title),
                start: b.start,
                me,
                told,
                times: None,
                pick: None,
                scroll: ScrollHandle::new(),
            });
            self.read_times(b.id, b.slug, b.start, cx);
            window.focus(&self.dialog_focus, cx);
        } else {
            let reason = cx.new(|cx| TextInput::new("Reason", "Reason, if you want to give one", cx));
            window.focus(&reason.focus_handle(cx), cx);
            self.dialog = Some(Dialog::Decline { id: b.id, guest: b.guest, told, reason });
        }
        cx.notify();
    }

    fn read_times(&mut self, id: String, slug: String, start: i64, cx: &mut Context<Self>) {
        const DAY: i64 = 86_400_000;
        let Some(session) = self.session() else {
            if let Some(Dialog::Move { times, .. }) = &mut self.dialog {
                *times = Some(Err(()));
            }
            let _ = self.ask.send(Ask::Again);
            return;
        };
        // shortcut: 31 days from a few days before the booking. Page on like the web when asked for.
        let from = now().max(start - 3 * DAY);
        let booking_id = id.clone();
        let work = cx.background_executor().spawn(async move { booking::free_times(&session, &booking_id, &slug, start, from, from + 31 * DAY) });
        cx.spawn(async move |this, cx| {
            let found = work.await;
            this.update(cx, |this, cx| {
                // Only for the dialog that asked, if it's still open.
                if let Some(Dialog::Move { id: open, times, .. }) = &mut this.dialog
                    && *open == id
                {
                    *times = Some(found.map_err(|_| ()));
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    fn close_dialog(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.dialog.take().is_some() {
            window.focus(&self.focus, cx);
            cx.notify();
        }
    }

    pub fn perform(&mut self, act: Act, window: &mut Window, cx: &mut Context<Self>) {
        match act {
            Act::CopyLink(link) => {
                cx.write_to_clipboard(ClipboardItem::new_string(link.to_string()));
                self.say("Link copied", cx);
            }
            Act::Join(url) | Act::Download(url) => {
                if web_link(&url) {
                    cx.open_url(&url);
                }
            }
            Act::Update => self.update(cx),
            Act::SeeAll => {
                if let Some(server) = self.server() {
                    cx.open_url(&format!("{server}/dashboard#bookings"));
                }
            }
            Act::Approve(id) => self.send(id.to_string(), booking::approve, cx),
            Act::Decline(id) => self.open_dialog(&id, false, window, cx),
            Act::Move(id) => self.open_dialog(&id, true, window, cx),
            Act::SignIn => self.sign_in(cx),
            Act::OwnServer => self.change_server(cx),
            Act::Hosted => {
                // Now, not after the old server has answered: a sign-in waiting in the browser must not finish.
                signin::cancel();
                if let Some(to) = server::back(&self.folder, self.built_in.clone()) {
                    Self::switch_to(to, false, cx);
                }
            }
            Act::Go(page) => self.go(page, window, cx),
            Act::TryAgain => {
                let _ = self.ask.send(Ask::Again);
            }
            Act::Connect => self.connect(cx),
            Act::ConnectCalendar => {
                if let Some(server) = self.server() {
                    cx.open_url(&format!("{server}/oauth/google/start"));
                }
            }
            Act::EndSetup(page) => self.end_setup(page, window, cx),
            Act::Dismiss => {
                if self.changing {
                    self.changing = false;
                    cx.notify();
                }
                self.close_dialog(window, cx);
            }
            Act::Pick(at) => {
                if let Some(Dialog::Move { pick, .. }) = &mut self.dialog {
                    *pick = Some(at);
                    cx.notify();
                }
            }
            Act::SendDecline => {
                if let Some(Dialog::Decline { id, reason, .. }) = &self.dialog {
                    let (id, reason) = (id.clone(), reason.read(cx).text().to_string());
                    self.close_dialog(window, cx);
                    self.send(id, move |s, id| booking::decline(s, id, &reason), cx);
                }
            }
            Act::SendMove => {
                if let Some(Dialog::Move { id, pick: Some(at), .. }) = &self.dialog {
                    let (id, at) = (id.clone(), *at);
                    self.close_dialog(window, cx);
                    self.send(id, move |s, id| booking::move_to(s, id, at), cx);
                }
            }
        }
    }

    /// Leaves the first setup once the server knows it's over, so it doesn't come back.
    fn end_setup(&mut self, page: Page, window: &mut Window, cx: &mut Context<Self>) {
        let Some(session) = self.session() else {
            self.say(booking::NOT_READ, cx);
            let _ = self.ask.send(Ask::Again);
            return;
        };
        let work = cx.background_executor().spawn(async move { first::finish(&session) });
        cx.spawn_in(window, async move |this, cx| {
            let done = work.await;
            this.update_in(cx, |this, window, cx| {
                if done.is_err() {
                    return this.say(booking::NOT_READ, cx);
                }
                this.shown.lock().unwrap_or_else(PoisonError::into_inner).setup = None;
                let _ = this.ask.send(Ask::Again);
                this.go(page, window, cx);
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    /// The address screen's button. A different server is signed out of first, then the browser
    /// opens at the new one.
    fn connect(&mut self, cx: &mut Context<Self>) {
        let typed = self.address.read(cx).text().to_string();
        let to = server::address_for(&typed, server::back(&self.folder, self.built_in.clone()));
        self.bad_address = to.is_none();
        cx.notify();
        let Some(to) = to else { return };
        // The same server while signed in: just go back.
        let signed_in = self.shown.lock().unwrap_or_else(PoisonError::into_inner).signed_in;
        if signed_in && Some(&to) == self.server().as_ref() {
            self.changing = false;
            return;
        }
        Self::switch_to(to, true, cx);
    }

    /// Moves to another server, signing out of the one in use first.
    fn switch_to(to: String, then_sign_in: bool, cx: &mut Context<Self>) {
        let entity = cx.entity();
        // After this update: for the same server `done` runs at once, and it updates the window.
        cx.defer(move |cx| {
            let address = to.clone();
            menu::server_confirmed(
                &to,
                move |_, cx| {
                    entity.update(cx, |this, cx| {
                        if this.left(&address, then_sign_in, cx) {
                            this.sign_in(cx);
                        }
                    });
                },
                cx,
            );
        });
    }

    /// Once the old server is left: keeps the new address. True when a sign-in should start there.
    fn left(&mut self, address: &str, then_sign_in: bool, cx: &mut Context<Self>) -> bool {
        if let Err(e) = server::keep(&self.folder, address, self.built_in.as_deref()) {
            eprintln!("the server's address wasn't kept: {e}");
        }
        (self.changing, self.ended, self.too_old, self.sign_in_failed) = (false, false, None, false);
        cx.notify();
        // Not moved: the server in use stays, and nothing is opened for it unasked.
        then_sign_in && self.server().as_deref() == Some(address)
    }

    /// What came of a sign-in. One that finished for a server no longer in use is dropped.
    pub fn signed_in(&mut self, done: Result<Session, Failed>, cx: &mut Context<Self>) {
        match done {
            Ok(session) if self.server().as_deref() != Some(session.server()) => {}
            Ok(session) => {
                self.ended = false;
                self.sign_in_failed = false;
                let _ = self.ask.send(Ask::SignedIn(session));
            }
            Err(Failed::TooOld) => self.too_old = Some(String::new()),
            // A newer try or a sign-out took its place.
            Err(Failed::Cancelled) => {}
            Err(Failed::Other(why)) => {
                eprintln!("sign-in didn't finish: {why}");
                self.sign_in_failed = true;
            }
        }
        cx.notify();
    }

    /// Return in a text field does what the screen's main button does.
    fn submit(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        if event.keystroke.key != "enter" {
            return;
        }
        if self.address.focus_handle(cx).is_focused(window) {
            self.perform(Act::Connect, window, cx);
        } else if let Some(Dialog::Decline { reason, .. }) = &self.dialog
            && reason.focus_handle(cx).is_focused(window)
        {
            self.perform(Act::SendDecline, window, cx);
        }
    }

    /// Tab stays inside an open dialog.
    fn step(&mut self, back: bool, window: &mut Window, cx: &mut Context<Self>) {
        for _ in 0..200 {
            if back {
                window.focus_prev(cx);
            } else {
                window.focus_next(cx);
            }
            let trap = if self.dialog.is_some() { Some(&self.dialog_focus) } else { self.over.as_ref() };
            if trap.is_none_or(|trap| trap.contains_focused(window, cx)) {
                break;
            }
        }
    }

    /// Drawn by the window, because it holds the field.
    fn setup(&self, bad: bool, colours: Palette, on: &OnAct) -> Div {
        let back = self.changing.then(|| {
            let on = on.clone();
            button("back", "Cancel", Kind::Ghost, false, None, colours, move |_, window, cx| on(Act::Dismiss, window, cx))
        });
        let on = on.clone();
        div()
            .size_full()
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .gap(px(12.))
            .text_center()
            .child(icon(MARK, 40., colours.mark))
            .child(display("Connect your server", 28.))
            .child(today::muted("Enter the address you use to open your dashboard. The app remembers it.".into(), 14., colours))
            .child(div().w(px(320.)).text_left().child(self.address.clone()))
            .children(bad.then(|| {
                div()
                    .id("bad")
                    .role(Role::Alert)
                    .w(px(360.))
                    .text_color(rgb(colours.destructive))
                    .child("Enter the full address, starting with https://. Plain http only works for a server on this computer.")
            }))
            .child(button("connect", "Connect", Kind::Primary, true, None, colours, move |_, window, cx| on(Act::Connect, window, cx)))
            .children(back)
    }
}

/// Signed in with a day to show, so the other screens can be reached.
fn has_side(state: &State) -> bool {
    matches!(state, State::FirstDay { .. } | State::Ready(_))
}

fn entry(page: Page, here: bool, colours: Palette, on: &OnAct) -> impl IntoElement {
    let on = on.clone();
    div()
        .id(page.name())
        .role(Role::Link)
        .aria_label(page.name())
        .aria_selected(here)
        .tab_index(0)
        .flex()
        .items_center()
        .gap(px(12.))
        .h(px(36.))
        .px(px(12.))
        .rounded(px(6.))
        .border_1()
        .border_color(gpui::transparent_black())
        .cursor_pointer()
        .when(here, |this| this.bg(rgb(colours.accent)))
        .hover(move |this| this.bg(rgb(colours.accent)))
        .focus_visible(move |this| this.border_color(rgb(colours.foreground)))
        .on_click(move |_, window, cx| on(Act::Go(page), window, cx))
        .child(icon(page.icon(), 16., if here { colours.primary } else { colours.muted_foreground }))
        .child(page.name())
}

/// The title bar, the side list when there's something to list, and the page.
pub fn frame(state: &State, at: Page, page: AnyElement, colours: Palette, on: &OnAct) -> Div {
    let listed = has_side(state);
    let whole = matches!(state, State::Welcome { .. });

    let bar = div()
        .flex_shrink_0()
        .h(px(34.))
        .flex()
        .items_center()
        .justify_center()
        .border_b_1()
        .border_color(rgb(colours.border))
        .text_size(px(12.))
        .font_weight(FontWeight::SEMIBOLD)
        .child(NAME);

    // Only what works is listed: each screen joins as it's built.
    let side = div()
        .id("side")
        .role(Role::Navigation)
        .aria_label(NAME)
        .flex_shrink_0()
        .w(px(200.))
        .h_full()
        .flex()
        .flex_col()
        .gap(px(2.))
        .px(px(8.))
        .py(px(12.))
        .bg(rgb(colours.brand))
        .border_r_1()
        .border_color(rgb(colours.border))
        .child(
            div()
                .flex()
                .items_center()
                .gap(px(8.))
                .px(px(12.))
                .pt(px(4.))
                .pb(px(16.))
                .font_weight(FontWeight::MEDIUM)
                .child(icon(MARK, 20., colours.mark))
                .child(NAME),
        )
        .children(Page::ALL.into_iter().filter(|page| page.built()).map(|page| entry(page, page == at, colours, on)));

    div()
        .size_full()
        .flex()
        .flex_col()
        .bg(rgb(colours.background))
        .text_color(rgb(colours.foreground))
        .font_family(SANS)
        .text_size(px(14.))
        .line_height(px(20.))
        .child(bar)
        .child(
            div()
                .flex_1()
                .min_h_0()
                .flex()
                // Signed out and offline take the whole window, as drawn.
                .when(listed, |this| this.child(side))
                .child(
                    div()
                        // Each screen keeps its own place in the scroll.
                        .id(("page", at as usize))
                        .role(Role::Main)
                        .flex_1()
                        .min_w_0()
                        .h_full()
                        .overflow_y_scroll()
                        .when(!whole, |this| this.px(px(28.)).py(px(24.)))
                        .child(page),
                ),
        )
}

impl Render for Shell {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let colours = theme::palette(window);
        let entity = cx.entity();
        let on: OnAct = Rc::new(move |act, window, cx| {
            entity.update(cx, |this, cx| this.perform(act, window, cx));
        });
        // A button stays busy only until a list asked for after its answer arrives.
        let checked = self.shown.lock().unwrap_or_else(PoisonError::into_inner).checked;
        self.busy.retain(|_, done| done.is_none_or(|at| checked.is_none_or(|c| c < at)));
        let state = self.state();
        // A screen is the signed-in owner's: it goes when they do.
        if !has_side(&state) {
            (self.page, self.open, self.over) = (Page::Today, None, None);
        }
        let dialog = self.open.as_ref().and_then(|open| open.dialog(colours, cx));
        self.over = dialog.as_ref().map(|dialog| dialog.focus.clone());
        let page = match (&state, &self.open) {
            (State::Setup { bad }, _) => self.setup(*bad, colours, &on).into_any_element(),
            (_, Some(open)) => open.view().into_any_element(),
            _ => today::render(&state, colours, &on),
        };

        div()
            .id("calvio")
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::submit))
            .on_action(cx.listener(|this, _: &NextControl, window, cx| this.step(false, window, cx)))
            .on_action(cx.listener(|this, _: &PreviousControl, window, cx| this.step(true, window, cx)))
            .on_action(cx.listener(|this, _: &Dismiss, window, cx| {
                if let Some(open) = &this.open {
                    open.dismiss(cx);
                }
                this.close_dialog(window, cx);
            }))
            // With the window in front, Copy My Link says so, like the button.
            .on_action(cx.listener(|this, _: &menu::CopyMyLink, window, cx| {
                let link = this.shown.lock().unwrap_or_else(PoisonError::into_inner).link.clone();
                if let Some(link) = link {
                    this.perform(Act::CopyLink(link.into()), window, cx);
                }
            }))
            .on_action(|_: &CloseWindow, window, _| window.remove_window())
            .size_full()
            .relative()
            .child(frame(&state, self.page, page, colours, &on))
            // Only over a day: never over a screen that asks for something else.
            .children(self.dialog.as_ref().filter(|_| matches!(state, State::Ready(_) | State::FirstDay { .. })).map(|dialog| {
                div()
                    .id("dialog")
                    .role(Role::Dialog)
                    .aria_label(dialog.title())
                    .track_focus(&self.dialog_focus)
                    .absolute()
                    .inset_0()
                    .font_family(SANS)
                    .text_size(px(14.))
                    .line_height(px(20.))
                    .text_color(rgb(colours.foreground))
                    .child(dialogs::render(dialog, colours, &on).size_full())
            }))
            .children(dialog.map(|dialog| {
                div()
                    .id("screen-dialog")
                    .role(Role::Dialog)
                    .aria_label(dialog.title)
                    .track_focus(&dialog.focus)
                    .absolute()
                    .inset_0()
                    .occlude()
                    .font_family(SANS)
                    .text_size(px(14.))
                    .line_height(px(20.))
                    .text_color(rgb(colours.foreground))
                    .child(dialog.body)
            }))
            .children(self.message.clone().map(|words| {
                div()
                    .id("message")
                    .role(Role::Status)
                    .aria_label(words.clone())
                    .absolute()
                    .bottom(px(16.))
                    .right(px(16.))
                    .max_w(px(360.))
                    .px(px(16.))
                    .py(px(10.))
                    .rounded(px(8.))
                    .border_1()
                    .border_color(rgb(colours.border))
                    .bg(rgb(colours.card))
                    .font_family(SANS)
                    .text_size(px(13.))
                    .text_color(rgb(colours.foreground))
                    .child(words)
            }))
    }
}

// The window needs gpui's test support, which comes with the pictures feature.
#[cfg(all(test, feature = "pictures"))]
mod tests {
    use gpui::TestAppContext;

    use super::*;

    #[gpui::test]
    fn use_your_own_server_opens_an_empty_field_and_cancel_goes_back(cx: &mut TestAppContext) {
        let (ask, _inbox) = std::sync::mpsc::channel();
        let (events, _sent) = futures::channel::mpsc::unbounded();
        let folder = std::env::temp_dir().join("calvio-link-test");
        let (shell, cx) = cx.add_window_view(|_, cx| Shell::new(folder, Arc::default(), ask, events, cx));
        cx.update(|window, cx| {
            shell.update(cx, |shell, cx| {
                shell.perform(Act::OwnServer, window, cx);
                assert!(matches!(shell.state(), State::Setup { bad: false }));
                assert_eq!(shell.address.read(cx).text(), "");
                shell.perform(Act::Dismiss, window, cx);
                assert!(!shell.changing);
            });
        });
    }

    #[gpui::test]
    fn the_small_link_goes_each_way_and_a_late_sign_in_from_the_old_server_is_dropped(cx: &mut TestAppContext) {
        let (ask, inbox) = std::sync::mpsc::channel();
        let (events, _sent) = futures::channel::mpsc::unbounded();
        let folder = std::env::temp_dir().join(format!("calvio-back-{}", std::process::id()));
        let kept = folder.clone();
        let (shell, cx) = cx.add_window_view(|_, cx| Shell::new(kept, Arc::default(), ask, events, cx));
        let hosted = "https://hosted.example";
        cx.update(|_, cx| {
            shell.update(cx, |shell, cx| {
                assert!(shell.link().is_none(), "no link without a hosted address");
                shell.built_in = Some(hosted.into());
                assert!(matches!(shell.link(), Some(Act::OwnServer)));
                server::keep(&shell.folder, "https://own.example", Some(hosted)).unwrap();
                assert!(matches!(shell.link(), Some(Act::Hosted)));
                server::keep(&shell.folder, hosted, Some(hosted)).unwrap();
                assert!(matches!(shell.link(), Some(Act::OwnServer)));
                let token = "a".repeat(43);
                shell.signed_in(Ok(Session::new("https://own.example", &token).unwrap()), cx);
                assert!(inbox.try_recv().is_err(), "the old server's sign-in is not taken");
                shell.signed_in(Ok(Session::new(hosted, &token).unwrap()), cx);
                assert!(matches!(inbox.try_recv(), Ok(Ask::SignedIn(_))));
            });
        });
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[gpui::test]
    fn leaving_your_own_server_goes_back_and_starts_no_sign_in(cx: &mut TestAppContext) {
        let (ask, _inbox) = std::sync::mpsc::channel();
        let (events, _sent) = futures::channel::mpsc::unbounded();
        let folder = std::env::temp_dir().join(format!("calvio-left-{}", std::process::id()));
        let kept = folder.clone();
        let (shell, cx) = cx.add_window_view(|_, cx| Shell::new(kept, Arc::default(), ask, events, cx));
        let hosted = "https://hosted.example";
        cx.update(|_, cx| {
            shell.update(cx, |shell, cx| {
                shell.built_in = Some(hosted.into());
                server::keep(&shell.folder, "https://own.example", Some(hosted)).unwrap();
                assert!(!shell.left(hosted, false, cx), "the click opens no browser");
                assert!(!shell.folder.join("server").exists());
                assert!(matches!(shell.link(), Some(Act::OwnServer)));
                assert!(shell.left("https://own.example", true, cx), "Connect signs in there");
                // A file that can't be removed: the server stays, and nothing is opened for the other.
                std::fs::remove_file(shell.folder.join("server")).unwrap();
                std::fs::create_dir(shell.folder.join("server")).unwrap();
                assert!(!shell.left("https://other.example", true, cx));
            });
        });
        std::fs::remove_dir_all(folder).unwrap();
    }
}
