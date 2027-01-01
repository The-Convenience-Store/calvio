// The Event types screen, with the tools and words of apps/web/events/EventTypes.tsx.
// A team's own ones are edited on the web. Titles, team names and needs are other people's words.

mod draft;
mod editor;

use std::sync::PoisonError;

use crate::{
    actions, dialogs, model,
    screen::{Dialog, Host, Screen},
    server::{self, Fail, Session, call},
    today::{MARK, muted},
    ui::{
        badge::{Badge, badge},
        parts::{COPY, Kind, PLUS, button, display, notice},
        switch::switch,
        theme::{self, Palette},
    },
};
use editor::Editor;
#[cfg(feature = "pictures")]
pub use editor::Section;
use gpui::{
    AnyElement, ClickEvent, ClipboardItem, Context, Div, Entity, FocusHandle, IntoElement, Render, Role, SharedString, Stateful, Window, div, prelude::*, px,
    rgb, rgba,
};
use serde_json::{Value, json};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EventType {
    pub id: String,
    pub slug: String,
    pub title: String,
    pub length: String,
    pub facts: String,
    pub hidden: bool,
    pub paused: bool,
    pub team: Option<String>,
    pub needs: Vec<String>,
    /// As the server sent it, for the editor.
    pub row: Value,
}

impl EventType {
    pub fn url(&self, link: &str) -> Option<String> {
        if self.paused { None } else { Some(format!("{link}/{}", self.slug)) }
    }

    pub fn notes(&self) -> Vec<String> {
        let mut notes = Vec::new();
        if self.paused {
            notes.push(if self.team.is_some() {
                "Not taking new bookings while you're suspended from the team.".to_string()
            } else {
                "Not taking new bookings on your plan.".to_string()
            });
        }
        if let Some(team) = &self.team {
            notes.push(format!("Managed by {}", model::clean(team)));
        }
        if !self.needs.is_empty() {
            let needs: Vec<String> = self.needs.iter().map(|n| model::clean(n)).collect();
            notes.push(format!("To offer this, connect {}. Then edit it and turn off Hide from your page.", names(&needs, "and")));
        }
        notes
    }

    /// The row's line under the title.
    pub fn line(&self) -> String {
        let line = if self.facts.is_empty() { self.length.clone() } else { format!("{}, {}", self.length, self.facts) };
        // Hiding takes it off the page, not off the air.
        if self.hidden && !self.paused { format!("{line}. Its link still works") } else { line }
    }

    pub fn can_keep(&self) -> bool {
        self.paused && self.team.is_none()
    }

    pub fn can_delete(&self) -> bool {
        self.team.is_none()
    }

    pub fn delete_question(&self) -> (String, &'static str) {
        (format!("Delete {}?", model::clean(&self.title)), "People can no longer book it. Existing bookings stay.")
    }
}

pub fn read(session: &Session) -> Result<Vec<EventType>, Fail> {
    list(&call(session, "list_event_types", &json!({}))?)
}

fn list(reply: &Value) -> Result<Vec<EventType>, Fail> {
    let rows = reply.get("result").and_then(Value::as_array).ok_or(Fail::Away)?;
    Ok(rows.iter().filter_map(event_type).collect())
}

fn event_type(row: &Value) -> Option<EventType> {
    let id = row.get("id").and_then(Value::as_str).filter(|s| !s.is_empty())?.to_string();
    let slug = row.get("slug").and_then(Value::as_str).filter(|s| !s.is_empty())?.to_string();
    let title = model::clean(row.get("title").and_then(Value::as_str)?);
    if title.is_empty() {
        return None;
    }
    let (team, needs) = managed(row);
    Some(EventType {
        id,
        slug,
        title,
        length: length(row),
        facts: facts(row),
        hidden: flag(row, "hidden"),
        paused: flag(row, "paused"),
        team,
        needs,
        row: row.clone(),
    })
}

fn managed(row: &Value) -> (Option<String>, Vec<String>) {
    let Some(managed) = row.get("managed").filter(|m| m.is_object()) else { return (None, Vec::new()) };
    let team = model::clean(managed.get("team").and_then(Value::as_str).unwrap_or_default());
    let needs: Vec<String> =
        managed.get("needs").and_then(Value::as_array).map(|list| list.iter().filter_map(Value::as_str).map(model::clean).collect()).unwrap_or_default();
    (Some(team), needs)
}

fn length(row: &Value) -> String {
    match row.get("lengths").and_then(Value::as_array) {
        Some(list) => {
            let mut mins: Vec<i64> = list.iter().filter_map(|l| l.get("minutes").and_then(Value::as_i64)).collect();
            mins.sort_unstable();
            let words: Vec<String> = mins.iter().map(ToString::to_string).collect();
            format!("{} minutes", names(&words, "or"))
        }
        None => dur(int(row, "minutes")),
    }
}

fn facts(row: &Value) -> String {
    let mut parts = Vec::new();
    let places = names(&place_words(row), "or");
    if !places.is_empty() {
        parts.push(places);
    }
    let seats = int(row, "seats");
    if seats > 1 {
        parts.push(format!("up to {seats} guests"));
    }
    if flag(row, "requires_approval") {
        parts.push("needs approval".into());
    }
    let questions = row.get("questions").and_then(Value::as_array).map_or(0, Vec::len);
    if questions == 1 {
        parts.push("1 question".into());
    } else if questions > 1 {
        parts.push(format!("{questions} questions"));
    }
    parts.extend(limits(row));
    parts.join(", ")
}

fn place_words(row: &Value) -> Vec<String> {
    if let Some(Value::Array(list)) = row.get("places") {
        return list.iter().map(|p| place_word(p.get("kind").and_then(Value::as_str).unwrap_or("none")).to_string()).collect();
    }
    let kind = row.get("location").and_then(|l| l.get("kind")).and_then(Value::as_str).unwrap_or("none");
    vec![place_word(kind).to_string()]
}

fn place_word(kind: &str) -> &'static str {
    match kind {
        "google_meet" => "Google Meet",
        "zoom" => "Zoom",
        "teams" => "Microsoft Teams",
        "phone" => "Phone call",
        "in_person" => "In person",
        "link" => "Video link",
        _ => "Meeting place not set",
    }
}

fn limits(row: &Value) -> Vec<String> {
    let mut out = Vec::new();
    let before = int(row, "buffer_before");
    if before != 0 {
        out.push(format!("{} free before", dur(before)));
    }
    let after = int(row, "buffer_after");
    if after != 0 {
        out.push(format!("{} free after", dur(after)));
    }
    let notice = int(row, "min_notice");
    if notice != 0 {
        out.push(format!("{} notice", dur(notice)));
    }
    let ahead = int(row, "max_days_ahead");
    if ahead != 0 {
        out.push(format!("up to {ahead} days ahead"));
    }
    let daily = int(row, "daily_cap");
    if daily != 0 {
        out.push(format!("at most {daily} a day"));
    }
    let week = int(row, "week_cap");
    if week != 0 {
        out.push(format!("at most {week} a week"));
    }
    let month = int(row, "month_cap");
    if month != 0 {
        out.push(format!("at most {month} a month"));
    }
    out
}

fn dur(minutes: i64) -> String {
    if minutes % 60 != 0 {
        format!("{minutes} min")
    } else if minutes == 60 {
        "1 hour".into()
    } else {
        format!("{} hours", minutes / 60)
    }
}

fn int(row: &Value, key: &str) -> i64 {
    row.get(key).and_then(Value::as_i64).unwrap_or_default()
}

fn flag(row: &Value, key: &str) -> bool {
    let value = row.get(key);
    value.and_then(Value::as_bool) == Some(true) || value.and_then(Value::as_i64) == Some(1)
}

fn names(list: &[String], word: &str) -> String {
    match list {
        [] => String::new(),
        [only] => only.clone(),
        [head @ .., end] => format!("{} {word} {end}", head.join(", ")),
    }
}

pub fn keep_live(session: &Session, id: &str, title: &str) -> Result<(String, Option<String>), Fail> {
    let reply = call(session, "update_event_type", &json!({ "id": id, "keep_live": true }))?;
    let result = reply.get("result").ok_or(Fail::Away)?;
    if result.get("id").and_then(Value::as_str) != Some(id) {
        return Err(Fail::Away);
    }
    let paused = result.get("now_paused").and_then(Value::as_array).ok_or(Fail::Away)?;
    let titles: Vec<String> = paused.iter().filter_map(Value::as_str).map(model::clean).collect();
    let note = if titles.is_empty() {
        None
    } else {
        let verb = if titles.len() == 1 { "is" } else { "are" };
        Some(format!("{} {verb} paused instead.", titles.join(", ")))
    };
    Ok((format!("{} is live", model::clean(title)), note))
}

pub fn delete(session: &Session, id: &str) -> Result<String, Fail> {
    let reply = call(session, "delete_event_type", &json!({ "id": id }))?;
    let result = reply.get("result").ok_or(Fail::Away)?;
    let same = result.get("id").and_then(Value::as_str) == Some(id);
    if !same || result.get("deleted").and_then(Value::as_bool) != Some(true) {
        return Err(Fail::Away);
    }
    Ok("Event type deleted".into())
}

/// Off takes it off the owner's public page. Its own link keeps working.
pub fn set_hidden(session: &Session, id: &str, hidden: bool, title: &str) -> Result<String, Fail> {
    let reply = call(session, "update_event_type", &json!({ "id": id, "hidden": hidden }))?;
    let result = reply.get("result").ok_or(Fail::Away)?;
    if result.get("id").and_then(Value::as_str) != Some(id) {
        return Err(Fail::Away);
    }
    let words = if hidden { "is hidden from your page" } else { "is on your page" };
    Ok(format!("{} {words}", model::clean(title)))
}

pub const BUILT: bool = true;

/// The Event types screen.
pub struct View {
    host: Host,
    focus: FocusHandle,
    /// None: not answered yet. `Err`: the last read failed and there's nothing older to show.
    list: Option<Result<Vec<EventType>, ()>>,
    /// The id the delete dialog asks about.
    deleting: Option<String>,
    /// The event type being made or changed, in place of the list.
    editor: Option<Entity<Editor>>,
    /// Asking whether to lose what was changed.
    discarding: bool,
    /// Asking whether unconfirmed bookings really are cancelled this many hours before.
    freeing: Option<i64>,
    /// The look at the server the list was read after, so a change anywhere reads it again.
    seen: Option<i64>,
}

fn checked(host: &Host) -> Option<i64> {
    host.shown.lock().unwrap_or_else(PoisonError::into_inner).checked
}

impl Screen for View {
    fn new(host: Host, _: &mut Window, cx: &mut Context<Self>) -> Self {
        // The window is told of each look at the server.
        if let Some(shell) = host.shell.upgrade() {
            cx.observe(&shell, |this: &mut Self, _, cx| {
                let seen = checked(&this.host);
                if seen != this.seen {
                    this.seen = seen;
                    this.load(cx);
                }
            })
            .detach();
        }
        let mut view =
            Self { seen: checked(&host), host, focus: cx.focus_handle(), list: None, deleting: None, editor: None, discarding: false, freeing: None };
        view.load(cx);
        view
    }

    fn dialog(&mut self, colours: Palette, cx: &mut Context<Self>) -> Option<Dialog> {
        if self.discarding {
            let keep = button("keep-editing", "Keep editing", Kind::Ghost, false, None, colours, cx.listener(|this, _, _, cx| this.dismiss(cx)));
            let lose = button("discard", "Discard changes", Kind::Destructive, false, None, colours, cx.listener(|this, _, _, cx| this.close(cx)));
            return Some(self.ask("Discard changes?".into(), "You have changes that aren't saved. They will be lost.", [keep, lose], colours));
        }
        if let Some(hours) = self.freeing {
            let line = format!(
                "If a guest hasn't confirmed {hours} hours before, their meeting is cancelled and the time opens up. Someone who missed our emails could lose their meeting. This applies to new bookings only, and you can turn it off any time."
            );
            let back = button("go-back", "Go back", Kind::Ghost, false, None, colours, cx.listener(|this, _, _, cx| this.dismiss(cx)));
            let on = cx.listener(|this, _: &ClickEvent, _, cx| {
                this.dismiss(cx);
                if let Some(editor) = this.editor.clone() {
                    editor.update(cx, Editor::save_warned);
                }
            });
            let on = button("free-times", "Turn it on", Kind::Primary, false, None, colours, on);
            return Some(self.ask("Cancel meetings automatically?".into(), &line, [back, on], colours));
        }
        let id = self.deleting.as_ref()?;
        let Some(Ok(list)) = &self.list else { return None };
        // Gone if it was deleted elsewhere while the dialog was open.
        let (title, line) = list.iter().find(|e| &e.id == id)?.delete_question();
        let keep = button("keep", "Keep it", Kind::Ghost, false, None, colours, cx.listener(|this, _, _, cx| this.dismiss(cx)));
        let go = button("delete-go", "Delete event type", Kind::Destructive, false, None, colours, cx.listener(|this, _, _, cx| this.send_delete(cx)));
        Some(self.ask(title, line, [keep, go], colours))
    }

    fn dismiss(&mut self, cx: &mut Context<Self>) {
        if self.deleting.take().is_some() || std::mem::take(&mut self.discarding) || self.freeing.take().is_some() {
            cx.notify();
        }
    }
}

impl View {
    /// A question over the whole window, with its two answers.
    fn ask(&self, title: String, line: &str, answers: [Stateful<Div>; 2], colours: Palette) -> Dialog {
        let foot = div().flex().justify_end().gap(px(8.)).children(answers);
        let panel = dialogs::frame(title.clone(), line.to_string(), colours).child(foot);
        let body = div().size_full().occlude().flex().items_center().justify_center().bg(rgba(0x0000_0059)).child(panel);
        Dialog { title: title.into(), focus: self.focus.clone(), body: body.into_any_element() }
    }

    /// None: a new one.
    pub(crate) fn edit(&mut self, row: Option<&Value>, window: &mut Window, cx: &mut Context<Self>) {
        let (host, view) = (self.host.clone(), cx.weak_entity());
        self.editor = Some(cx.new(|cx| Editor::new(host, view, row, window, cx)));
        cx.notify();
    }

    fn close(&mut self, cx: &mut Context<Self>) {
        (self.editor, self.discarding) = (None, false);
        cx.notify();
    }

    fn saved(&mut self, cx: &mut Context<Self>) {
        self.close(cx);
        self.load(cx);
    }

    fn leave(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.editor.as_ref().is_some_and(|editor| editor.read(cx).dirty()) {
            self.discarding = true;
            window.focus(&self.focus, cx);
            cx.notify();
        } else {
            self.close(cx);
        }
    }

    fn warn(&mut self, hours: i64, cx: &mut Context<Self>) {
        self.freeing = Some(hours);
        cx.notify();
    }

    fn ask_delete(&mut self, id: String, window: &mut Window, cx: &mut Context<Self>) {
        self.deleting = Some(id);
        window.focus(&self.focus, cx);
        cx.notify();
    }

    #[cfg(feature = "pictures")]
    pub fn open_first(&mut self, section: Option<Section>, window: &mut Window, cx: &mut Context<Self>) {
        let row = json!({ "id": "1", "slug": "design-review", "title": "Design review", "minutes": 30, "lengths": [{ "minutes": 30 }, { "minutes": 60 }],
            "places": [{ "kind": "google_meet" }, { "kind": "phone", "caller": "owner" }], "buffer_after": 10, "min_notice": 240,
            "change_hours": 24, "repeats": { "every": [1, 2], "max": 8 }, "confirm_hours": 24, "release_hours": 4,
            "questions": [{ "id": "q_1", "kind": "short", "label": "What should we cover?", "required": true }, { "id": "q_2", "kind": "choice", "label": "Which topic?", "required": false, "options": ["Design", "Code"] }],
            "after_booking": { "kind": "message", "text": "Please fill in the short form before we meet.", "links": [{ "label": "Intake form", "url": "https://example.com/form" }] } });
        self.edit(Some(&row), window, cx);
        if let (Some(section), Some(editor)) = (section, &self.editor) {
            editor.update(cx, |editor, cx| editor.open(section, cx));
        }
    }

    fn load(&mut self, cx: &mut Context<Self>) {
        // A picture run draws made-up rows.
        #[cfg(feature = "pictures")]
        if crate::pictures::taking() {
            self.list = Some(sample().map_err(|_| ()));
            return;
        }
        let Some(session) = self.host.session() else {
            self.list.get_or_insert(Err(()));
            return;
        };
        let work = cx.background_executor().spawn(async move { read(&session) });
        cx.spawn(async move |this, cx| {
            let done = work.await;
            this.update(cx, |this, cx| {
                match done {
                    Ok(list) => this.list = Some(Ok(list)),
                    // What was read before stays.
                    Err(_) if matches!(this.list, Some(Ok(_))) => {}
                    Err(_) => this.list = Some(Err(())),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    /// Sends one change, says how it went and reads the list again.
    fn send(&mut self, job: impl FnOnce(&Session) -> Result<(String, Option<String>), Fail> + Send + 'static, cx: &mut Context<Self>) {
        let Some(session) = self.host.session() else {
            self.host.say(actions::NOT_READ, cx);
            return;
        };
        let work = cx.background_executor().spawn(async move { job(&session) });
        cx.spawn(async move |this, cx| {
            let done = work.await;
            this.update(cx, |this, cx| {
                match done {
                    Ok((words, None)) => this.host.say(words, cx),
                    Ok((words, Some(more))) => this.host.say(format!("{words}. {more}"), cx),
                    Err(fail) => this.host.say(actions::failed(&fail).to_string(), cx),
                }
                this.host.changed();
                this.load(cx);
            })
            .ok();
        })
        .detach();
    }

    fn send_delete(&mut self, cx: &mut Context<Self>) {
        let Some(id) = self.deleting.take() else { return };
        // shortcut: if the server refuses, what was typed is gone with the editor. Keep it open until the answer once that bothers someone.
        self.editor = None;
        self.send(move |session| delete(session, &id).map(|words| (words, None)), cx);
        cx.notify();
    }

    fn row(&self, i: usize, e: &EventType, link: Option<&str>, colours: Palette, cx: &mut Context<Self>) -> Div {
        let title = e.title.clone();
        let words = div()
            .flex_1()
            .min_w_0()
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .items_center()
                    .gap(px(6.))
                    .child(title.clone())
                    .when(e.hidden, |this| this.child(badge("Hidden", Badge::Dashed, colours)))
                    .when(e.paused, |this| this.child(badge("Paused", Badge::Dashed, colours))),
            )
            .child(muted(e.line().into(), 12., colours))
            .children(e.notes().into_iter().map(|note| muted(note.into(), 12., colours)));

        let mut buttons = div().flex().items_center().flex_shrink_0().gap(px(4.));
        if e.can_keep() {
            let (id, name) = (e.id.clone(), title.clone());
            let keep = cx.listener(move |this, _: &ClickEvent, _, cx| {
                let (id, name) = (id.clone(), name.clone());
                this.send(move |session| keep_live(session, &id, &name), cx);
            });
            buttons = buttons
                .child(button(("keep-live", i), "Keep this one live", Kind::Outline, false, None, colours, keep).aria_label(format!("Keep {title} live")));
        } else if let Some(url) = link.and_then(|link| e.url(link)) {
            let host = self.host.clone();
            let copy = move |_: &ClickEvent, _: &mut Window, cx: &mut gpui::App| {
                cx.write_to_clipboard(ClipboardItem::new_string(url.clone()));
                host.say("Link copied", cx);
            };
            buttons =
                buttons.child(button(("copy", i), "Copy link", Kind::Outline, false, Some(COPY), colours, copy).aria_label(format!("Copy link to {title}")));
        }
        buttons = buttons.child(if e.team.is_some() {
            button(("edit", i), "Edit", Kind::Ghost, false, None, colours, self.open_web()).aria_label(format!("Edit {title} on the web"))
        } else {
            let row = e.row.clone();
            let edit = cx.listener(move |this, _: &ClickEvent, window, cx| this.edit(Some(&row), window, cx));
            button(("edit", i), "Edit", Kind::Ghost, false, None, colours, edit).aria_label(format!("Edit {title}"))
        });
        if e.can_delete() {
            let id = e.id.clone();
            let ask = cx.listener(move |this, _: &ClickEvent, window, cx| {
                this.ask_delete(id.clone(), window, cx);
            });
            buttons = buttons.child(
                button(("delete", i), "Delete", Kind::Ghost, false, None, colours, ask)
                    .text_color(rgb(colours.destructive))
                    .aria_label(format!("Delete {title}")),
            );
        }
        let (id, name, entity) = (e.id.clone(), title.clone(), cx.entity());
        let change = move |on: bool, _: &mut Window, cx: &mut gpui::App| {
            let (id, name) = (id.clone(), name.clone());
            entity.update(cx, |this, cx| this.send(move |session| set_hidden(session, &id, !on, &name).map(|words| (words, None)), cx));
        };
        buttons = buttons.child(switch(("shown", i), "", !e.hidden, colours, change).aria_label(format!("Show {title} on your page")));

        div()
            .flex()
            .items_center()
            .gap(px(12.))
            .px(px(16.))
            .py(px(10.))
            .when(i > 0, |this| this.border_t_1().border_color(rgb(colours.border)))
            .child(words)
            .child(buttons)
    }

    fn open_web(&self) -> impl Fn(&ClickEvent, &mut Window, &mut gpui::App) + 'static {
        let folder = self.host.folder.clone();
        move |_, _, cx| {
            if let Some(server) = server::chosen(&folder) {
                cx.open_url(&format!("{server}/dashboard#events"));
            }
        }
    }
}

impl Render for View {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let colours = theme::palette(window);
        if let Some(editor) = &self.editor {
            return div().child(editor.clone());
        }
        let make = cx.listener(|this, _: &ClickEvent, window, cx| this.edit(None, window, cx));
        let some = matches!(&self.list, Some(Ok(list)) if !list.is_empty());
        let link = self.host.shown.lock().unwrap_or_else(PoisonError::into_inner).link.clone();
        let body: AnyElement = match &self.list {
            None => muted(SharedString::from("Loading"), 12., colours).into_any_element(),
            Some(Err(())) => {
                let again = button(
                    "again",
                    "Try again",
                    Kind::Primary,
                    true,
                    None,
                    colours,
                    cx.listener(|this, _, _, cx| {
                        this.list = None;
                        this.load(cx);
                        cx.notify();
                    }),
                );
                notice(MARK, "We can’t reach Calvio", "Your guests can still book you.", Some(again), colours).h(px(360.)).into_any_element()
            }
            Some(Ok(list)) if list.is_empty() => {
                let new = button("new", "New event type", Kind::Primary, true, None, colours, cx.listener(|this, _, window, cx| this.edit(None, window, cx)));
                let line = "An event type is a kind of meeting people can book, like a 30 minute intro call.";
                notice(MARK, "Create your first event type", line, Some(new), colours).h(px(360.)).into_any_element()
            }
            Some(Ok(list)) => div()
                .id("event-types")
                .role(Role::List)
                .aria_label("Event types")
                .flex()
                .flex_col()
                .rounded(px(10.))
                .border_1()
                .border_color(rgb(colours.border))
                .bg(rgb(colours.card))
                .children(list.iter().enumerate().map(|(i, e)| self.row(i, e, link.as_deref(), colours, cx)))
                .into_any_element(),
        };
        div()
            .flex()
            .flex_col()
            .gap(px(16.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(div().id("title").role(Role::Heading).aria_label("Event types").child(display("Event types", 28.)))
                    .children(some.then(|| button("new", "New event type", Kind::Primary, false, Some(PLUS), colours, make))),
            )
            .child(body)
    }
}

/// Five rows: plain, hidden, paused by the plan, a team's, and one that needs an app.
#[cfg(feature = "pictures")]
fn sample() -> Result<Vec<EventType>, Fail> {
    list(&json!({ "result": [
        { "id": "1", "slug": "intro", "title": "Intro call", "minutes": 15, "location": { "kind": "google_meet" } },
        { "id": "2", "slug": "office", "title": "Office hours", "minutes": 30, "location": { "kind": "google_meet" }, "hidden": true },
        { "id": "3", "slug": "working", "title": "Working session", "minutes": 60, "location": { "kind": "google_meet" }, "paused": true },
        { "id": "4", "slug": "studio", "title": "Studio intro", "minutes": 30, "location": { "kind": "google_meet" },
          "managed": { "team": "Sam’s studio", "needs": [] } },
        { "id": "5", "slug": "kickoff", "title": "Kickoff", "minutes": 45, "location": { "kind": "zoom" }, "hidden": true,
          "managed": { "team": "Sam’s studio", "needs": ["Zoom"] } }
    ] }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::server::one_answer;

    fn answers(status: &'static str, body: &'static str) -> Session {
        Session::new(&one_answer(status, body), &"a".repeat(43)).unwrap()
    }

    const LIST: &str = r#"{"result":[
        {
            "id":"plain","slug":"intro","title":" Intro\ncall ","minutes":30,"lengths":null,
            "location":{"kind":"google_meet"},"seats":1,"requires_approval":false,"hidden":false,
            "questions":[],"buffer_before":0,"buffer_after":null,"min_notice":0,"max_days_ahead":0,"daily_cap":0
        },
        {
            "id":"multi","slug":"consult","title":"Consult","minutes":30,
            "lengths":[{"minutes":45},{"minutes":15},{"minutes":30}],
            "location":{"kind":"google_meet"},"places":[{"kind":"zoom"},{"kind":"phone"}],
            "seats":4,"requires_approval":1,"hidden":0,
            "questions":[{"id":"q1"},{"id":"q2"},{"id":"q3"}],
            "buffer_before":15,"buffer_after":60,"min_notice":120,"max_days_ahead":30,"daily_cap":3,
            "week_cap":5,"month_cap":20,"paused":false
        },
        {
            "id":"hidden","slug":"secret","title":"Secret","minutes":60,"lengths":null,
            "location":null,"seats":1,"requires_approval":false,"hidden":true,
            "questions":[{"id":"q"}],"buffer_before":0,"buffer_after":0,"min_notice":0,"max_days_ahead":0,"daily_cap":0,
            "paused":false
        },
        {
            "id":"paused","slug":"paused","title":"Paused one","minutes":120,"lengths":null,
            "places":[{"kind":"in_person"},{"kind":"teams"},{"kind":"link"}],
            "seats":1,"requires_approval":false,"hidden":false,"questions":[],
            "buffer_before":0,"buffer_after":0,"min_notice":0,"max_days_ahead":0,"daily_cap":0,"paused":true
        },
        {
            "id":"managed","slug":"mentor","title":"Mentor\nsession","minutes":45,"lengths":null,
            "location":{"kind":"zoom"},"seats":1,"requires_approval":false,"hidden":false,"questions":[],
            "buffer_before":0,"buffer_after":0,"min_notice":0,"max_days_ahead":0,"daily_cap":0,"paused":true,
            "managed":{"team":" Design\nTeam ","needs":["Google\nCalendar"]}
        }
    ]}"#;

    #[test]
    fn the_list_reads_lines_facts_and_notes_word_for_word() {
        let list = read(&answers("200 OK", LIST)).unwrap();
        assert_eq!(list.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(), ["plain", "multi", "hidden", "paused", "managed"]);
        let [plain, multi, hidden, paused, managed] = &list[..] else { panic!("five event types") };

        assert_eq!(plain.title, "Intro call");
        assert_eq!(plain.length, "30 min");
        assert_eq!(plain.facts, "Google Meet");
        assert_eq!((plain.hidden, plain.paused), (false, false));
        assert!(plain.team.is_none() && plain.needs.is_empty());
        assert!(plain.notes().is_empty());

        assert_eq!(multi.title, "Consult");
        assert_eq!(multi.length, "15, 30 or 45 minutes");
        assert_eq!(
            multi.facts,
            concat!(
                "Zoom or Phone call, up to 4 guests, needs approval, 3 questions, 15 min free before, ",
                "1 hour free after, 2 hours notice, up to 30 days ahead, at most 3 a day, at most 5 a week, ",
                "at most 20 a month"
            )
        );
        assert_eq!((multi.hidden, multi.paused), (false, false));
        assert!(multi.team.is_none() && multi.needs.is_empty());
        assert!(multi.notes().is_empty());

        assert_eq!(hidden.title, "Secret");
        assert_eq!(hidden.length, "1 hour");
        assert_eq!(hidden.facts, "Meeting place not set, 1 question");
        assert_eq!((hidden.hidden, hidden.paused), (true, false));
        assert!(hidden.notes().is_empty());

        assert_eq!(paused.title, "Paused one");
        assert_eq!(paused.length, "2 hours");
        assert_eq!(paused.facts, "In person, Microsoft Teams or Video link");
        assert_eq!((paused.hidden, paused.paused), (false, true));
        assert_eq!(paused.notes(), vec!["Not taking new bookings on your plan.".to_string()]);

        assert_eq!(managed.title, "Mentor session");
        assert_eq!(managed.length, "45 min");
        assert_eq!(managed.facts, "Zoom");
        assert_eq!((managed.hidden, managed.paused), (false, true));
        assert_eq!(managed.team.as_deref(), Some("Design Team"));
        assert_eq!(managed.needs, vec!["Google Calendar".to_string()]);
        assert_eq!(
            managed.notes(),
            vec![
                "Not taking new bookings while you're suspended from the team.".to_string(),
                "Managed by Design Team".to_string(),
                "To offer this, connect Google Calendar. Then edit it and turn off Hide from your page.".to_string(),
            ]
        );
    }

    #[test]
    fn urls_and_controls_follow_the_rows() {
        let list = read(&answers("200 OK", LIST)).unwrap();
        let link = "https://book.example/sam";
        assert_eq!(list[0].url(link).as_deref(), Some("https://book.example/sam/intro"));
        assert_eq!(list[1].url(link).as_deref(), Some("https://book.example/sam/consult"));
        assert_eq!(list[2].url(link).as_deref(), Some("https://book.example/sam/secret"));
        assert!(list[3].url(link).is_none());
        assert!(list[4].url(link).is_none());
        let flags: Vec<_> = list.iter().map(|e| (e.can_keep(), e.can_delete())).collect();
        assert_eq!(flags, [(false, true), (false, true), (false, true), (true, true), (false, false)]);
        let (title, words) = list[0].delete_question();
        assert_eq!(title, "Delete Intro call?");
        assert_eq!(words, "People can no longer book it. Existing bookings stay.");
        let (title, words) = list[4].delete_question();
        assert_eq!(title, "Delete Mentor session?");
        assert_eq!(words, "People can no longer book it. Existing bookings stay.");
    }

    #[test]
    fn no_list_is_an_error_and_rows_missing_identity_are_left_out() {
        assert_eq!(read(&answers("200 OK", "{}")), Err(Fail::Away));
        assert_eq!(read(&answers("200 OK", r#"{"result":null}"#)), Err(Fail::Away));
        let body = r#"{"result":[
            {"id":"ok","slug":"ok","title":"Okay","minutes":30,"lengths":null,"location":null,"seats":1,
             "requires_approval":false,"hidden":false,"questions":[],"buffer_before":0,"buffer_after":0,
             "min_notice":0,"max_days_ahead":0,"daily_cap":0},
            {"id":"no-slug","title":"No slug","minutes":30},
            {"id":"no-title","slug":"no-title","minutes":30},
            {"slug":"no-id","title":"No id","minutes":30}
        ]}"#;
        let list = read(&answers("200 OK", body)).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, "ok");
        assert_eq!(read(&answers("200 OK", r#"{"result":[]}"#)).unwrap(), Vec::<EventType>::new());
    }

    #[test]
    fn names_join_with_the_given_word() {
        assert_eq!(names(&[], "and"), "");
        assert_eq!(names(&["A".to_string()], "and"), "A");
        assert_eq!(names(&["A".to_string(), "B".to_string()], "and"), "A and B");
        assert_eq!(names(&["A".to_string(), "B".to_string(), "C".to_string()], "and"), "A, B and C");
        assert_eq!(names(&["15".to_string(), "30".to_string(), "45".to_string()], "or"), "15, 30 or 45");
    }

    #[test]
    fn keep_live_sends_once_and_says_what_changed() {
        let done = answers("200 OK", r#"{"result":{"id":"et","now_paused":[]}}"#);
        assert_eq!(keep_live(&done, "et", " Intro\nCall "), Ok(("Intro Call is live".to_string(), None)));
        let one = answers("200 OK", r#"{"result":{"id":"et","now_paused":["Call\nOne"]}}"#);
        assert_eq!(keep_live(&one, "et", "Intro"), Ok(("Intro is live".to_string(), Some("Call One is paused instead.".to_string()))));
        let two = answers("200 OK", r#"{"result":{"id":"et","now_paused":["Call One","Call Two"]}}"#);
        assert_eq!(keep_live(&two, "et", "Intro"), Ok(("Intro is live".to_string(), Some("Call One, Call Two are paused instead.".to_string()))));
        let refused = answers("400 Bad Request", r#"{"error":"Only the owner can keep it live"}"#);
        assert_eq!(keep_live(&refused, "et", "Intro"), Err(Fail::Said("Only the owner can keep it live".to_string())));
        let wrong = answers("200 OK", r#"{"result":{"id":"other","now_paused":[]}}"#);
        assert_eq!(keep_live(&wrong, "et", "Intro"), Err(Fail::Away));
        let missing = answers("200 OK", r#"{"result":{"id":"et"}}"#);
        assert_eq!(keep_live(&missing, "et", "Intro"), Err(Fail::Away));
        let bad_list = answers("200 OK", r#"{"result":{"id":"et","now_paused":null}}"#);
        assert_eq!(keep_live(&bad_list, "et", "Intro"), Err(Fail::Away));
        assert_eq!(keep_live(&answers("200 OK", "{}"), "et", "Intro"), Err(Fail::Away));
    }

    #[test]
    fn the_switch_only_counts_the_servers_yes_and_says_which_way() {
        let done = r#"{"result":{"id":"et"}}"#;
        assert_eq!(set_hidden(&answers("200 OK", done), "et", true, " Intro\nCall "), Ok("Intro Call is hidden from your page".to_string()));
        assert_eq!(set_hidden(&answers("200 OK", done), "et", false, "Intro"), Ok("Intro is on your page".to_string()));
        let refused = answers("400 Bad Request", r#"{"error":"Connect Zoom first"}"#);
        assert_eq!(set_hidden(&refused, "et", false, "Intro"), Err(Fail::Said("Connect Zoom first".to_string())));
        assert_eq!(set_hidden(&answers("200 OK", r#"{"result":{"id":"other"}}"#), "et", true, "Intro"), Err(Fail::Away));
        assert_eq!(set_hidden(&answers("200 OK", "{}"), "et", true, "Intro"), Err(Fail::Away));
    }

    #[test]
    fn a_hidden_row_says_its_link_still_works_unless_paused() {
        let list = read(&answers("200 OK", LIST)).unwrap();
        assert_eq!(list[0].line(), "30 min, Google Meet");
        assert_eq!(list[2].line(), "1 hour, Meeting place not set, 1 question. Its link still works");
        let paused = EventType { hidden: true, ..list[3].clone() };
        assert_eq!(paused.line(), "2 hours, In person, Microsoft Teams or Video link");
    }

    #[test]
    fn delete_sends_once_and_only_counts_the_servers_yes() {
        let done = answers("200 OK", r#"{"result":{"id":"et","deleted":true}}"#);
        assert_eq!(delete(&done, "et"), Ok("Event type deleted".to_string()));
        let refused = answers("400 Bad Request", r#"{"error":"A team owns this event type"}"#);
        assert_eq!(delete(&refused, "et"), Err(Fail::Said("A team owns this event type".to_string())));
        let wrong = answers("200 OK", r#"{"result":{"id":"other","deleted":true}}"#);
        assert_eq!(delete(&wrong, "et"), Err(Fail::Away));
        let not = answers("200 OK", r#"{"result":{"id":"et","deleted":false}}"#);
        assert_eq!(delete(&not, "et"), Err(Fail::Away));
        let string = answers("200 OK", r#"{"result":{"id":"et","deleted":"true"}}"#);
        assert_eq!(delete(&string, "et"), Err(Fail::Away));
        assert_eq!(delete(&answers("200 OK", "{}"), "et"), Err(Fail::Away));
    }
}
