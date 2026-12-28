//! The side bar's screens: what each one is and what the window gives it. A screen's own file sets
//! its `BUILT` and fills its `View`; nothing here or in `shell.rs` needs a line for it.

use std::{
    path::PathBuf,
    sync::{Arc, Mutex, PoisonError, mpsc::Sender},
};

use gpui::{AnyElement, AnyView, App, AppContext, Context, Entity, FocusHandle, Render, SharedString, WeakEntity, Window};

use crate::{
    bookings, events, hours,
    menu_bar::{Ask, Shown},
    model::Profile,
    server::{self, Session},
    settings,
    shell::{self, Shell},
    today::Act,
    ui::{
        parts::{CALENDAR, CLOCK, HOME, LINK, SLIDERS},
        theme::Palette,
    },
};

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Page {
    #[default]
    Today,
    Bookings,
    Hours,
    Events,
    Settings,
}

impl Page {
    pub const ALL: [Page; 5] = [Page::Today, Page::Bookings, Page::Events, Page::Hours, Page::Settings];

    /// As the side bar and `VoiceOver` say it.
    pub fn name(self) -> &'static str {
        match self {
            Page::Today => "Today",
            Page::Bookings => "Bookings",
            Page::Hours => "Hours",
            Page::Events => "Event types",
            Page::Settings => "Settings",
        }
    }

    pub fn icon(self) -> &'static str {
        match self {
            Page::Today => HOME,
            Page::Bookings => CALENDAR,
            Page::Hours => CLOCK,
            Page::Events => LINK,
            Page::Settings => SLIDERS,
        }
    }

    pub fn built(self) -> bool {
        match self {
            Page::Today => true,
            Page::Bookings => bookings::BUILT,
            Page::Hours => hours::BUILT,
            Page::Events => events::BUILT,
            Page::Settings => settings::BUILT,
        }
    }

    /// Today is the window's own, so it opens nothing.
    pub fn open(self, host: Host, window: &mut Window, cx: &mut App) -> Option<Box<dyn Open>> {
        #[allow(clippy::unnecessary_wraps)] // every arm below but Today is Some
        fn make<T: Screen>(host: Host, window: &mut Window, cx: &mut App) -> Option<Box<dyn Open>> {
            Some(Box::new(cx.new(|cx| T::new(host, window, cx))))
        }
        match self {
            Page::Today => None,
            Page::Bookings => make::<bookings::View>(host, window, cx),
            Page::Hours => make::<hours::View>(host, window, cx),
            Page::Events => make::<events::View>(host, window, cx),
            Page::Settings => make::<settings::View>(host, window, cx),
        }
    }
}

/// What a screen may ask of the window.
#[derive(Clone)]
pub struct Host {
    pub folder: PathBuf,
    pub shown: Arc<Mutex<Shown>>,
    pub ask: Sender<Ask>,
    pub shell: WeakEntity<Shell>,
}

#[allow(dead_code)] // until a screen calls them
impl Host {
    /// Read from the keychain each time, so keep it no longer than one request. None in a picture
    /// run, where a screen draws made-up data.
    pub fn session(&self) -> Option<Session> {
        shell::session(&server::chosen(&self.folder)?)
    }

    /// The owner, for their timezone and clock.
    pub fn me(&self) -> Option<Profile> {
        self.shown.lock().unwrap_or_else(PoisonError::into_inner).profile.clone()
    }

    /// The line in the window's corner.
    pub fn say(&self, words: impl Into<SharedString>, cx: &mut App) {
        let (shell, words) = (self.shell.clone(), words.into());
        // Later, as a screen may be made while the window is being changed.
        cx.defer(move |cx| {
            shell.update(cx, |shell, cx| shell.say(words, cx)).ok();
        });
    }

    /// Join, approve, move and decline, done by the window as Today does them.
    pub fn act(&self, what: Act, window: &mut Window, cx: &mut App) {
        self.shell.update(cx, |shell, cx| shell.perform(what, window, cx)).ok();
    }

    /// When the server was last looked at.
    pub fn checked(&self) -> Option<i64> {
        self.shown.lock().unwrap_or_else(PoisonError::into_inner).checked
    }

    /// Something was saved: Today and the menu bar ask the server again.
    pub fn changed(&self) {
        let _ = self.ask.send(Ask::Again);
    }
}

/// A screen's own dialog, drawn over the whole window. Focus `focus` when opening it: Tab then
/// stays inside, and Escape calls `dismiss`.
#[allow(dead_code)] // until a screen has one
pub struct Dialog {
    pub title: SharedString,
    pub focus: FocusHandle,
    /// `dialogs::frame` gives the panel the others use.
    pub body: AnyElement,
}

pub trait Screen: Render + Sized {
    fn new(host: Host, window: &mut Window, cx: &mut Context<Self>) -> Self;

    fn dialog(&mut self, _colours: Palette, _cx: &mut Context<Self>) -> Option<Dialog> {
        None
    }

    fn dismiss(&mut self, _cx: &mut Context<Self>) {}
}

/// An open screen, whichever it is.
pub trait Open {
    fn view(&self) -> AnyView;
    fn dialog(&self, colours: Palette, cx: &mut App) -> Option<Dialog>;
    fn dismiss(&self, cx: &mut App);
    /// Draws the window again when the screen changes, for the dialog it draws over it.
    fn watch(&self, cx: &mut Context<Shell>);
}

impl<T: Screen> Open for Entity<T> {
    fn view(&self) -> AnyView {
        self.clone().into()
    }

    fn dialog(&self, colours: Palette, cx: &mut App) -> Option<Dialog> {
        self.update(cx, |screen, cx| screen.dialog(colours, cx))
    }

    fn dismiss(&self, cx: &mut App) {
        self.update(cx, Screen::dismiss);
    }

    fn watch(&self, cx: &mut Context<Shell>) {
        cx.observe(self, |_, _, cx| cx.notify()).detach();
    }
}
