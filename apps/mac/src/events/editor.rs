//! Making or changing an event type, in place of the list.

mod guests;
pub(super) mod lines;

use std::collections::{BTreeSet, HashMap};

use gpui::{
    AnyElement, ClickEvent, Context, Div, Entity, Focusable, FontWeight, IntoElement, Render, Role, SharedString, WeakEntity, Window, div, prelude::*, px, rgb,
};
use serde_json::{Map, Value, json};

use super::{
    View,
    draft::{Draft, MOST, PLACES, minutes, slug_of},
};
use crate::{
    actions,
    screen::Host,
    server::{Fail, Session, call},
    today::muted,
    ui::{
        checkbox::chip,
        input::TextInput,
        parts::{Kind, PLUS, button, disabled_button, display},
        radio::radio,
        row::settings,
        theme::{self, Palette},
    },
};

/// What this account can meet with. All of it until the server answers, as on the web.
#[derive(Clone, Copy)]
struct Ready {
    meet: bool,
    zoom: bool,
    /// None: this server has no Microsoft app.
    teams: Option<bool>,
}

/// A line that opens in place of the page.
#[derive(Clone, Copy, PartialEq)]
pub enum Section {
    Link,
    Description,
    Limits,
    Late,
    Repeats,
    Waitlist,
    Hours,
    Questions,
    Confirm,
    After,
    Who,
    Calendar,
}

impl Section {
    fn name(self) -> &'static str {
        match self {
            Section::Link => "Link",
            Section::Description => "Description",
            Section::Limits => "Booking limits",
            Section::Late => "Late changes",
            Section::Repeats => "Repeat bookings",
            Section::Waitlist => "Waitlist",
            Section::Hours => "Hours",
            Section::Questions => "Booking questions",
            Section::Confirm => "Ask guests to confirm",
            Section::After => "After booking",
            Section::Who => "Who can book",
            Section::Calendar => "Add new bookings to",
        }
    }
}

pub struct Editor {
    host: Host,
    view: WeakEntity<View>,
    /// None: a new one.
    pub id: Option<String>,
    was: Draft,
    draft: Draft,
    ready: Ready,
    section: Option<Section>,
    title: Entity<TextInput>,
    slug: Entity<TextInput>,
    description: Entity<TextInput>,
    /// The fields of a place: its kind, the key it's kept under, and the field.
    details: Vec<(&'static str, &'static str, Entity<TextInput>)>,
    /// The fields of `lines::NUMBERS`, in its order.
    numbers: Vec<(&'static str, Entity<TextInput>)>,
    /// Minimum notice is typed in hours, not minutes.
    notice_hours: bool,
    /// What's wrong with a number that was typed.
    wrong: Option<String>,
    /// The open dropdown.
    picking: Option<&'static str>,
    questions: Vec<guests::Question>,
    after: Option<guests::After>,
    /// The connected calendar accounts, once the server said.
    accounts: Option<Vec<Value>>,
    /// Guests can bring others on this server.
    colleagues: bool,
    /// The server hears whether its emails arrived, so it can free a time.
    hears: bool,
    /// The owner agreed to what freeing a time means.
    warned: bool,
    /// The sets of hours: id and name.
    sets: Vec<(String, String)>,
    /// Places unticked, with what was typed in them.
    unticked: HashMap<&'static str, Value>,
    /// Every length to tick, also ones unticked since.
    offered: BTreeSet<i64>,
    other: Option<Entity<TextInput>>,
    saving: bool,
}

impl Editor {
    pub fn new(host: Host, view: WeakEntity<View>, row: Option<&Value>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let draft = row.map_or_else(Draft::new, Draft::of);
        let title = field("Title", "Intro call", &draft.title, false, cx);
        let slug = field("Link", "intro-call", &draft.slug, false, cx);
        let description = field("Description", "", &draft.description, true, cx);
        let details =
            [("phone", "number", "Your phone number"), ("in_person", "area", "Area"), ("in_person", "address", "Address"), ("link", "url", "Meeting link")]
                .map(|(kind, key, label)| {
                    let text = draft.place(kind).and_then(|p| p[key].as_str()).unwrap_or_default().to_string();
                    (kind, key, field(label, "", &text, false, cx))
                })
                .into();
        window.focus(&title.focus_handle(cx), cx);
        let mut editor = Self {
            host,
            view,
            id: row.and_then(|r| r["id"].as_str()).map(Into::into),
            was: draft.clone(),
            ready: Ready { meet: true, zoom: true, teams: Some(true) },
            section: None,
            title,
            slug,
            description,
            details,
            numbers: Vec::new(),
            notice_hours: draft.more["min_notice"].as_i64().is_some_and(|n| n != 0 && n % 60 == 0),
            wrong: None,
            picking: None,
            questions: Vec::new(),
            after: None,
            accounts: None,
            colleagues: false,
            hears: false,
            warned: false,
            sets: Vec::new(),
            unticked: HashMap::new(),
            offered: [15, 30, 45, 60].into_iter().chain(draft.lengths.iter().copied()).collect(),
            draft,
            other: None,
            saving: false,
        };
        editor.numbers = lines::NUMBERS.iter().map(|n| (n.key, field(n.name(), n.empty(), &editor.number_text(n.key), false, cx))).collect();
        editor.after = Some(guests::After::new(&editor.draft.more["after_booking"], cx));
        editor.load_questions(cx);
        editor.ask_ready(cx);
        editor
    }

    /// Google Meet, Zoom and Teams each need something connected. A new one starts with Google Meet when it can.
    fn ask_ready(&mut self, cx: &mut Context<Self>) {
        #[cfg(feature = "pictures")]
        if crate::pictures::taking() {
            (self.ready.zoom, self.ready.teams) = (false, Some(false));
            self.sets = [("first", "Working hours"), ("evenings", "Evenings")].map(|(id, name)| (id.into(), name.into())).into();
            (self.colleagues, self.hears) = (true, true);
            self.accounts = Some(vec![
                json!({ "connection_id": "a", "provider": "google", "account": "sam@example.com", "gets_new_bookings": true, "new_events_calendar": "1",
                "calendars": [{ "id": "1", "name": "Work", "can_edit": true }, { "id": "2", "name": "Clients", "can_edit": true }] }),
            ]);
            self.start_with_meet();
            return;
        }
        let Some(session) = self.host.session() else { return };
        let work = cx.background_executor().spawn(async move {
            let ask = |tool| call(&session, tool, &json!({})).ok().map(|mut reply| reply["result"].take());
            (ask("list_calendars"), ask("zoom_status"), ask("list_hours"), ask("get_profile"))
        });
        cx.spawn(async move |this, cx| {
            let (calendars, zoom, hours, me) = work.await;
            this.update(cx, |this, cx| {
                if let Some(me) = me {
                    (this.colleagues, this.hears) = (me["colleague_guests"] == "on", me["email_results"] == "on");
                }
                if let Some(c) = calendars {
                    this.accounts = c["calendars"].as_array().cloned();
                    this.ready.meet = c["meet_ready"] == true;
                    this.ready.teams = (c["can_connect"]["outlook"] == true).then_some(c["teams_ready"] == true);
                    this.start_with_meet();
                }
                if let Some(z) = zoom {
                    this.ready.zoom = z["connected"] == true && z["needs_reconnect"] != true;
                }
                if let Some(all) = hours.as_ref().and_then(Value::as_array) {
                    this.sets = all.iter().filter_map(|h| Some((h["id"].as_str()?.to_string(), crate::model::clean(h["name"].as_str()?)))).collect();
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    /// Only while nobody has touched the places, and it never counts as a change.
    fn start_with_meet(&mut self) {
        if self.id.is_none() && self.ready.meet && self.draft.places.is_empty() && self.unticked.is_empty() {
            self.draft.tick_place("google_meet", true, None);
            self.was.places = self.draft.places.clone();
        }
    }

    pub fn dirty(&self) -> bool {
        self.draft != self.was || self.wrong.is_some()
    }

    fn typed(&mut self, cx: &mut Context<Self>) {
        let title = self.title.read(cx).text().to_string();
        // A new one's link follows its title until the link is changed by hand.
        if title != self.draft.title && self.id.is_none() && self.slug.read(cx).text() == slug_of(&self.draft.title) {
            self.slug.update(cx, |slug, cx| slug.set_text(&slug_of(&title), cx));
        }
        self.draft.title = title;
        self.draft.slug = self.slug.read(cx).text().to_string();
        self.draft.description = self.description.read(cx).text().to_string();
        for (kind, key, field) in &self.details {
            let text = field.read(cx).text();
            // An empty field the server never had stays out.
            if !text.is_empty() || self.draft.place(kind).is_some_and(|p| p[*key].is_string()) {
                self.draft.set_in_place(kind, key, text);
            }
        }
        self.read_numbers(cx);
        self.read_guests(cx);
        cx.notify();
    }

    fn tick_place(&mut self, kind: &'static str, on: bool, cx: &mut Context<Self>) {
        if !on && let Some(place) = self.draft.place(kind) {
            self.unticked.insert(kind, place.clone());
        }
        let typed = self.unticked.get(kind).cloned();
        self.draft.tick_place(kind, on, typed);
        cx.notify();
    }

    fn add_length(&mut self, cx: &mut Context<Self>) {
        let Some(typed) = self.other.as_ref().map(|other| other.read(cx).text().to_string()) else { return };
        if let Some(n) = minutes(&typed) {
            self.offered.insert(n);
            if !self.draft.lengths.contains(&n) {
                self.draft.tick_length(n, true);
            }
        } else if !typed.trim().is_empty() {
            self.host.say("Choose a length from 5 to 480 minutes.", cx);
            return;
        }
        self.other = None;
        cx.notify();
    }

    fn save(&mut self, cx: &mut Context<Self>) {
        // A second press would make it twice.
        if self.saving {
            return;
        }
        if let Some(wrong) = self.wrong.clone() {
            return self.host.say(wrong, cx);
        }
        let args = match self.draft.args(self.id.as_ref().map(|_| &self.was)) {
            Ok(args) => args,
            Err(words) => return self.host.say(words, cx),
        };
        // Cancelling a guest's meeting by itself is asked about first, each time it's turned on.
        if let Some(hours) = self.draft.frees().filter(|_| !std::mem::take(&mut self.warned) && self.was.more["release_hours"].is_null()) {
            self.view.update(cx, |view, cx| view.warn(hours, cx)).ok();
            return;
        }
        let Some(session) = self.host.session() else { return self.host.say(actions::NOT_READ, cx) };
        self.saving = true;
        let id = self.id.clone();
        let work = cx.background_executor().spawn(async move { send(&session, id.as_deref(), args) });
        cx.spawn(async move |this, cx| {
            let done = work.await;
            this.update(cx, |this, cx| {
                this.saving = false;
                match done {
                    Ok(words) => {
                        this.host.say(words, cx);
                        this.host.changed();
                        this.view.update(cx, View::saved).ok();
                    }
                    // What was typed stays, to try again.
                    Err(fail) => this.host.say(actions::failed(&fail).to_string(), cx),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
        cx.notify();
    }

    #[cfg(feature = "pictures")]
    pub fn open(&mut self, section: Section, cx: &mut Context<Self>) {
        self.section = Some(section);
        cx.notify();
    }

    fn lengths(&self, colours: Palette, cx: &mut Context<Self>) -> Div {
        let full = self.draft.lengths.len() >= MOST || (self.group() && !self.draft.lengths.is_empty());
        let chips = self.offered.iter().map(|&n| {
            let on = self.draft.lengths.contains(&n);
            let tick = cx.listener(move |this, on: &bool, _, cx| {
                this.draft.tick_length(n, *on);
                cx.notify();
            });
            chip(SharedString::from(format!("length-{n}")), format!("{n} min"), on, on || !full, colours, move |on, window, cx| tick(&on, window, cx))
        });
        let another: AnyElement = if let Some(other) = &self.other {
            let add = cx.listener(|this, _: &ClickEvent, _, cx| this.add_length(cx));
            div()
                .flex()
                .items_center()
                .gap(px(8.))
                .child(div().w(px(120.)).child(other.clone()))
                .child(button("add-length", "Add", Kind::Outline, false, None, colours, add))
                .into_any_element()
        } else if full {
            disabled_button("another", "Another length", Kind::Ghost, false, Some(PLUS), colours).ml(px(-12.)).into_any_element()
        } else {
            let open = cx.listener(|this, _: &ClickEvent, window, cx| {
                let other = cx.new(|cx| TextInput::new("Length in minutes", "Minutes", cx));
                window.focus(&other.focus_handle(cx), cx);
                this.other = Some(other);
                cx.notify();
            });
            button("another", "Another length", Kind::Ghost, false, Some(PLUS), colours, open).ml(px(-12.)).into_any_element()
        };
        group("Length")
            .child(div().flex().flex_wrap().gap(px(8.)).children(chips))
            .child(div().flex().child(another))
            .child(muted("Tick every length you offer. Guests pick one when they book.".into(), 12., colours))
            .children(self.group().then(|| muted("This only works with one guest per time.".into(), 12., colours)))
    }

    fn places(&self, colours: Palette, cx: &mut Context<Self>) -> Div {
        let shut = self.group() && !self.draft.places.is_empty();
        let ready = |kind: &str| match kind {
            "google_meet" => self.ready.meet,
            "zoom" => self.ready.zoom,
            "teams" => self.ready.teams == Some(true),
            _ => true,
        };
        let shown = PLACES.iter().filter(|(kind, _)| *kind != "teams" || self.ready.teams.is_some() || self.draft.place(kind).is_some());
        let chips: Vec<_> = shown
            .clone()
            .map(|&(kind, name)| {
                let on = self.draft.place(kind).is_some();
                let tick = cx.listener(move |this, on: &bool, _, cx| this.tick_place(kind, *on, cx));
                chip(kind, name, on, on || (ready(kind) && !shut), colours, move |on, window, cx| tick(&on, window, cx))
            })
            .collect();
        let missing = shown.filter(|(kind, _)| !ready(kind)).map(|(kind, _)| {
            let words = match *kind {
                "google_meet" => "Google Meet needs Google Calendar. Connect it on the web.",
                "zoom" => "Zoom needs your Zoom account. Connect it on the web.",
                _ => "Microsoft Teams needs an Outlook work or school calendar.",
            };
            muted(words.into(), 12., colours)
        });
        let detail = |kind: &str, key: &str, hint: &'static str| {
            let field = self.details.iter().find(|(k, name, _)| *k == kind && *name == key).map(|(_, _, field)| field)?;
            self.draft.place(kind)?;
            let name = field.read(cx).label().clone();
            Some(group(name).child(field.clone()).children((!hint.is_empty()).then(|| muted(hint.into(), 12., colours))))
        };
        let guest_calls = self.draft.place("phone").is_some_and(|p| p["caller"] == "guest");
        let number = guest_calls.then(|| detail("phone", "number", "")).flatten();
        let area = detail("in_person", "area", "Guests see this before they book.");
        let address = detail("in_person", "address", "Only booked guests see this.");
        let url = detail("link", "url", "Guests get this link once they book.");
        let calls = self.draft.place("phone").map(|_| {
            let choose = cx.listener(|this, which: &usize, _, cx| {
                this.draft.set_in_place("phone", "caller", if *which == 1 { "guest" } else { "owner" });
                this.typed(cx);
            });
            let labels = ["I call the guest. They give their number when booking.".into(), "The guest calls me.".into()];
            radio("calls", "Who calls", &labels, usize::from(guest_calls), colours, move |which, window, cx| choose(&which, window, cx))
        });
        group("Where you meet")
            .child(div().flex().flex_wrap().gap(px(8.)).children(chips))
            .child(muted("Tick every place that works. Guests pick one when they book.".into(), 12., colours))
            .children(calls)
            .children([number, area, address, url].into_iter().flatten())
            .child(div().flex().flex_col().children(missing))
    }

    /// Several guests share a time.
    fn group(&self) -> bool {
        self.draft.group()
    }

    fn approves(&self) -> bool {
        self.draft.more["requires_approval"] == true
    }

    fn can_repeat(&self) -> bool {
        self.draft.can_repeat()
    }

    /// The owner read what freeing a time means, and said yes.
    pub(super) fn save_warned(&mut self, cx: &mut Context<Self>) {
        self.warned = true;
        self.save(cx);
    }
}

/// A field whose every change is read.
fn field(label: &'static str, placeholder: &'static str, text: &str, many: bool, cx: &mut Context<Editor>) -> Entity<TextInput> {
    let input = cx.new(|cx| {
        let mut input = if many { TextInput::area(label, placeholder, cx) } else { TextInput::new(label, placeholder, cx) };
        input.set_text(text, cx);
        input
    });
    cx.observe(&input, |this: &mut Editor, _, cx| this.typed(cx)).detach();
    input
}

/// Makes it or saves the changes, and only counts the server's yes.
fn send(session: &Session, id: Option<&str>, mut args: Map<String, Value>) -> Result<String, Fail> {
    if let Some(id) = id {
        if args.is_empty() {
            return Ok("Changes saved".into());
        }
        args.insert("id".into(), id.into());
    }
    let reply = call(session, if id.is_some() { "update_event_type" } else { "create_event_type" }, &args.into())?;
    let got = reply["result"]["id"].as_str().ok_or(Fail::Away)?;
    match id {
        Some(id) if id != got => Err(Fail::Away),
        Some(_) => Ok("Changes saved".into()),
        None => Ok("Event type created".into()),
    }
}

fn group(name: impl Into<SharedString>) -> Div {
    div().flex().flex_col().gap(px(8.)).child(div().font_weight(FontWeight::MEDIUM).child(name.into()))
}

impl Render for Editor {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let colours = theme::palette(window);
        let new = self.id.is_none();
        let name: SharedString = if new { "New event type".into() } else { crate::model::clean(&self.was.title).into() };
        let head = |buttons: Div| {
            div()
                .flex()
                .items_center()
                .justify_between()
                .gap(px(16.))
                .child(div().id("title").role(Role::Heading).aria_label(name.clone()).min_w_0().child(display(name.clone(), 28.).truncate()))
                .child(buttons.flex().flex_shrink_0().items_center().gap(px(8.)))
        };
        if let Some(section) = self.section {
            return div()
                .flex()
                .flex_col()
                .gap(px(20.))
                .child(head(div().child(Self::done(colours, cx))))
                .children((!matches!(section, Section::Link | Section::Description | Section::Hours | Section::Calendar)).then(|| {
                    div()
                        .id("section")
                        .role(Role::Heading)
                        .aria_label(section.name())
                        .text_size(px(16.))
                        .font_weight(FontWeight::SEMIBOLD)
                        .child(section.name())
                }))
                .child(self.opened(section, colours, cx));
        }
        let view = self.view.clone();
        let cancel = move |_: &ClickEvent, window: &mut Window, cx: &mut gpui::App| {
            view.update(cx, |view, cx| view.leave(window, cx)).ok();
        };
        let (view, id) = (self.view.clone(), self.id.clone());
        let delete = id.map(|id| {
            let ask = move |_: &ClickEvent, window: &mut Window, cx: &mut gpui::App| {
                view.update(cx, |view, cx| view.ask_delete(id.clone(), window, cx)).ok();
            };
            button("delete", "Delete", Kind::Ghost, false, None, colours, ask).text_color(rgb(colours.destructive))
        });
        let words = if new { "Create event type" } else { "Save changes" };
        let save = if self.saving || (!new && !self.dirty()) {
            disabled_button("save", words, Kind::Primary, false, None, colours)
        } else {
            button("save", words, Kind::Primary, false, None, colours, cx.listener(|this, _, _, cx| this.save(cx)))
        };
        let buttons = div().children(delete).child(button("cancel", "Cancel", Kind::Ghost, false, None, colours, cancel)).child(save);
        let left = div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w(px(340.))
            .gap(px(20.))
            .child(group("Title").child(self.title.clone()))
            .child(self.lengths(colours, cx))
            .child(self.places(colours, cx));
        // A narrow window puts the lines under the rest.
        let columns = div()
            .flex()
            .flex_wrap()
            .items_start()
            .gap(px(28.))
            .child(left)
            .child(div().flex_1().min_w(px(320.)).child(settings(colours, self.all_lines(colours, cx))));
        div().flex().flex_col().gap(px(20.)).child(head(buttons)).child(columns)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::server::{one_answer, one_asked};

    fn session(address: &str) -> Session {
        Session::new(address, &"a".repeat(64)).expect("a session")
    }

    #[test]
    fn a_save_counts_only_with_the_servers_own_answer() {
        let args = || json!({ "title": "Review" }).as_object().cloned().unwrap();
        let send_to = |body: &'static str, id| send(&session(&one_answer("200 OK", body)), id, args());
        assert_eq!(send_to(r#"{"result":{"id":"et"}}"#, Some("et")), Ok("Changes saved".to_string()));
        assert_eq!(send_to(r#"{"result":{"id":"et"}}"#, None), Ok("Event type created".to_string()));
        assert_eq!(send_to(r#"{"result":{"id":"other"}}"#, Some("et")), Err(Fail::Away));
        assert_eq!(send_to(r#"{"result":{"status":"ask the user"}}"#, None), Err(Fail::Away));
    }

    #[test]
    fn a_change_names_the_event_type_and_the_right_tool() {
        let (address, asked) = one_asked("200 OK", r#"{"result":{"id":"et"}}"#);
        send(&session(&address), Some("et"), json!({ "title": "Review" }).as_object().cloned().unwrap()).expect("saved");
        let asked = asked.recv().expect("a request");
        assert!(asked.contains("update_event_type") && asked.contains(r#""id":"et""#) && asked.contains(r#""title":"Review""#), "{asked}");
    }
}

// Built with the pictures' test support, as `settings/view.rs`'s test is.
#[cfg(all(test, feature = "pictures"))]
mod typing {
    use gpui::{TestAppContext, VisualTestContext};

    use super::*;

    fn host() -> Host {
        Host {
            folder: std::env::temp_dir().join("calvio-no-server"),
            shown: std::sync::Arc::default(),
            ask: std::sync::mpsc::channel().0,
            shell: WeakEntity::new_invalid(),
        }
    }

    #[gpui::test]
    fn reading_every_field_changes_nothing(cx: &mut TestAppContext) {
        let row = json!({ "id": "1", "title": "Review", "slug": "review", "minutes": 30, "min_notice": 120, "buffer_after": 10, "change_hours": 24, "seats": 1,
            "repeats": { "every": [1], "max": 4 }, "confirm_hours": 24, "release_hours": 4, "location": { "kind": "phone", "caller": "guest", "number": "+1 555 0100" },
            "questions": [{ "id": "q", "kind": "choice", "label": "Topic", "required": true, "options": ["A", "B"] }],
            "after_booking": { "kind": "redirect", "url": "https://example.com", "pass": ["start"], "sends_to": "https://example.com/?start=1" } });
        let (editor, cx) = cx.add_window_view(|window, cx| Editor::new(host(), WeakEntity::new_invalid(), Some(&row), window, cx));
        editor.update(cx, Editor::typed);
        editor.read_with(cx, |e, _| {
            assert_eq!(e.draft, e.was);
            assert!(!e.dirty());
        });
        editor.update(cx, |e, cx| {
            e.questions[0].label.update(cx, |field, cx| field.set_text("Subject", cx));
        });
        cx.run_until_parked();
        editor.read_with(cx, |e, _| assert_eq!((e.dirty(), e.draft.more["questions"][0]["label"].as_str()), (true, Some("Subject"))));
    }

    #[gpui::test]
    fn the_link_follows_the_title_until_it_is_typed_and_a_bad_number_is_named(cx: &mut TestAppContext) {
        let (editor, cx) = cx.add_window_view(|window, cx| Editor::new(host(), WeakEntity::new_invalid(), None, window, cx));
        let slug = |cx: &mut VisualTestContext| editor.read_with(cx, |e, _| e.draft.slug.clone());
        editor.read_with(cx, |e, _| assert!(!e.dirty(), "nothing typed yet"));
        cx.simulate_input("Team Sync");
        assert_eq!(slug(cx), "team-sync");
        editor.update(cx, |e, cx| e.slug.update(cx, |field, cx| field.set_text("sync", cx)));
        cx.run_until_parked();
        cx.simulate_input("s");
        editor.read_with(cx, |e, _| assert_eq!((e.draft.title.as_str(), e.draft.slug.as_str()), ("Team Syncs", "sync")));

        let day = editor.read_with(cx, |e, _| e.numbers.iter().find(|(key, _)| *key == "daily_cap").expect("the field").1.clone());
        day.update(cx, |field, cx| field.set_text("101", cx));
        cx.run_until_parked();
        editor.read_with(cx, |e, _| assert_eq!(e.wrong.as_deref(), Some("Bookings per day can be 0 to 100.")));
        day.update(cx, |field, cx| field.set_text("4", cx));
        cx.run_until_parked();
        editor.read_with(cx, |e, _| assert_eq!((e.wrong.clone(), e.draft.more["daily_cap"].clone()), (None, json!(4))));
    }
}
