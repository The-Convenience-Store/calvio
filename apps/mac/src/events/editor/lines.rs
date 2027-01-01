//! The lines of the editor that open in place of the page: when it can be booked, moved and repeated. Words from `EventForm` on the web.

use gpui::{ClickEvent, Context, Div, Entity, Focusable, Stateful, div, prelude::*, px};
use serde_json::{Map, Value, json};

use super::{Editor, Section, group};
use crate::{
    events::limits,
    today::muted,
    ui::{
        checkbox::checkbox,
        input::TextInput,
        parts::{Kind, button},
        row::setting,
        select::select,
        switch::switch,
        theme::Palette,
    },
};

/// A number that's typed: its key, name, hint, what an empty field shows, and the least and most it can be. Empty is 0, no limit.
pub struct Number {
    pub key: &'static str,
    name: &'static str,
    hint: &'static str,
    empty: &'static str,
    least: i64,
    most: i64,
}

impl Number {
    pub fn name(&self) -> &'static str {
        self.name
    }

    pub fn empty(&self) -> &'static str {
        self.empty
    }
}

const fn number(key: &'static str, name: &'static str, hint: &'static str, empty: &'static str, least: i64, most: i64) -> Number {
    Number { key, name, hint, empty, least, most }
}

pub const NUMBERS: [Number; 11] = [
    number("min_notice", "Minimum notice", "How soon before a meeting people can still book.", "0", 0, 43_200),
    number("buffer_before", "Free time before", "Minutes kept clear before each meeting.", "0", 0, 240),
    number("buffer_after", "Free time after", "Minutes kept clear after each meeting.", "0", 0, 240),
    number("max_days_ahead", "Days ahead", "How far ahead people can book. Leave empty for no limit.", "No limit", 0, 730),
    number("daily_cap", "Bookings per day", "Most of these meetings in one day. Leave empty for no limit.", "No limit", 0, 100),
    number("week_cap", "Bookings per week", "Weeks start on Monday. Leave empty for no limit.", "No limit", 0, 700),
    number("month_cap", "Bookings per month", "Calendar months. Leave empty for no limit.", "No limit", 0, 3100),
    number("change_hours", "Hours before", "After that, only you can.", "", 1, 720),
    number("max_moves", "Number of times", "", "", 1, 10),
    number("most", "Most meetings in one go", "From 2 to 26.", "", 2, 26),
    number("seats", "Guests per time", "For workshops and classes. Leave empty for one guest. Guests share one calendar event and meeting.", "1", 0, 100),
];

/// The settings these lines change, each as the server keeps it when nobody has set it.
pub fn plain() -> Map<String, Value> {
    let none = ["min_notice", "buffer_before", "buffer_after", "max_days_ahead", "daily_cap", "week_cap", "month_cap"].map(|key| (key, json!(0)));
    let any = ["start_every", "change_hours", "max_moves", "repeats", "confirm_hours", "release_hours", "after_booking", "write_calendar"]
        .map(|key| (key, Value::Null));
    let no = ["waitlist", "requires_approval", "hidden", "guests_off", "hide_guests"].map(|key| (key, json!(false)));
    none.into_iter()
        .chain(any)
        .chain(no)
        .chain([("hours_id", json!("first")), ("seats", json!(1)), ("questions", json!([]))])
        .map(|(key, value)| (key.to_string(), value))
        .collect()
}

/// The same settings of an event type the server sent.
pub fn kept(row: &Value) -> Map<String, Value> {
    let mut all = plain();
    for (key, value) in &mut all {
        let got = &row[key.as_str()];
        // An older server sends yes as 1, and leaves out what it doesn't know.
        *value = match (&*value, got) {
            (Value::Bool(_), got) => (got == true || got == 1).into(),
            (_, Value::Null) => continue,
            (Value::Null, got) if got == 0 => continue,
            (_, got) => got.clone(),
        };
    }
    // The server adds an example of where a guest goes, which isn't a setting.
    if let Some(after) = all["after_booking"].as_object_mut() {
        after.remove("sends_to");
    }
    all
}

/// What a field's text stands for, or None when it can't be used.
fn read(typed: &str, n: &Number) -> Option<i64> {
    let typed = typed.trim();
    if typed.is_empty() { (n.least == 0).then_some(0) } else { typed.parse().ok().filter(|v| (n.least..=n.most).contains(v)) }
}

const STARTS: [(&str, &str); 3] =
    [("Same as the meeting’s length", ""), ("Every 30 minutes", "10:00, 10:30, 11:00 and so on."), ("Every 15 minutes", "10:00, 10:15, 10:30 and so on.")];

fn start_value(i: usize) -> Value {
    [Value::Null, json!(30), json!(15)][i].clone()
}

impl Editor {
    /// What the fields of these lines start with.
    pub(super) fn number_text(&self, key: &str) -> String {
        let value = if key == "most" { &self.draft.more["repeats"]["max"] } else { &self.draft.more[key] };
        match value.as_i64() {
            None | Some(0) => String::new(),
            Some(1) if key == "seats" => String::new(),
            Some(n) if key == "min_notice" && self.notice_hours => (n / 60).to_string(),
            Some(n) => n.to_string(),
        }
    }

    /// Reads every number field. One that can't be used is named when saving, and nothing is sent.
    pub(super) fn read_numbers(&mut self, cx: &Context<Self>) {
        self.wrong = None;
        for (n, (_, field)) in NUMBERS.iter().zip(&self.numbers) {
            let asked = match n.key {
                "most" => !self.draft.more["repeats"].is_null(),
                "change_hours" | "max_moves" => !self.draft.more[n.key].is_null(),
                _ => true,
            };
            if !asked {
                continue;
            }
            let unit = if n.key == "min_notice" && self.notice_hours { 60 } else { 1 };
            let Some(value) = read(field.read(cx).text(), n).map(|v| v * unit).filter(|v| *v <= n.most) else {
                self.wrong = Some(format!("{} can be {} to {}.", n.name, n.least, n.most / unit));
                continue;
            };
            // Nobody set is one guest.
            let value = if n.key == "seats" { value.max(1) } else { value };
            if n.key == "most" {
                self.draft.more["repeats"]["max"] = value.into();
            } else {
                self.draft.more[n.key] = value.into();
            }
        }
    }

    fn field(&self, key: &str) -> &Entity<TextInput> {
        &self.numbers.iter().find(|(k, _)| *k == key).expect("a number field").1
    }

    fn set_number(&mut self, key: &'static str, text: &str, cx: &mut Context<Self>) {
        self.field(key).clone().update(cx, |field, cx| field.set_text(text, cx));
    }

    pub(super) fn number(&self, key: &str, colours: Palette) -> Div {
        let n = NUMBERS.iter().find(|n| n.key == key).expect("a number");
        group(n.name).child(self.field(key).clone()).children((!n.hint.is_empty()).then(|| muted(n.hint.into(), 12., colours)))
    }

    /// A dropdown. `done` carries out the choice.
    pub(super) fn pick(
        &self,
        id: &'static str,
        name: &'static str,
        labels: &[gpui::SharedString],
        chosen: usize,
        colours: Palette,
        cx: &mut Context<Self>,
        done: impl Fn(&mut Self, usize, &mut Context<Self>) + 'static,
    ) -> Div {
        let open = cx.listener(move |this, open: &bool, _, cx| {
            this.picking = open.then_some(id);
            cx.notify();
        });
        let choose = cx.listener(move |this, i: &usize, _, cx| {
            this.picking = None;
            done(this, *i, cx);
            this.typed(cx);
        });
        let open_now = self.picking == Some(id);
        select(id, name, labels, chosen, open_now, colours, move |on, window, cx| open(&on, window, cx), move |i, window, cx| choose(&i, window, cx))
    }

    fn limits(&self, colours: Palette, cx: &mut Context<Self>) -> Div {
        let now = (0..STARTS.len()).find(|i| start_value(*i) == self.draft.more["start_every"]).unwrap_or(0);
        let labels = STARTS.map(|(label, _)| label.into());
        let starts = self.pick("start-every", "Start times", &labels, now, colours, cx, |this, i, _| this.draft.more["start_every"] = start_value(i));
        let hint = STARTS[now].1;
        let starts = group("Start times").child(starts).children((!hint.is_empty()).then(|| muted(hint.into(), 12., colours)));
        let unit = self.pick("notice-unit", "Notice unit", &["minutes".into(), "hours".into()], usize::from(self.notice_hours), colours, cx, |this, i, _| {
            this.notice_hours = i == 1;
        });
        let notice = NUMBERS[0].hint;
        let notice = group(NUMBERS[0].name)
            .child(div().flex().items_center().gap(px(8.)).child(div().flex_1().child(self.field("min_notice").clone())).child(unit.w(px(110.))))
            .child(muted(notice.into(), 12., colours));
        let rest = ["buffer_before", "buffer_after", "max_days_ahead", "daily_cap", "week_cap", "month_cap"].map(|key| self.number(key, colours));
        div().flex().flex_wrap().gap(px(20.)).children([starts, notice].into_iter().chain(rest).map(|one| one.w(px(360.))))
    }

    fn late(&self, colours: Palette, cx: &mut Context<Self>) -> Div {
        let (hours, moves) = (!self.draft.more["change_hours"].is_null(), !self.draft.more["max_moves"].is_null());
        let until = ["Any time before".into(), "A number of hours before".into()];
        let until = self.pick("change", "Guests can cancel or move until", &until, usize::from(hours), colours, cx, |this, i, cx| {
            this.draft.more["change_hours"] = if i == 1 { json!(24) } else { Value::Null };
            this.set_number("change_hours", if i == 1 { "24" } else { "" }, cx);
        });
        let often = ["As often as they like".into(), "A number of times".into()];
        let often = self.pick("moves", "Guests can move a booking", &often, usize::from(moves), colours, cx, |this, i, cx| {
            this.draft.more["max_moves"] = if i == 1 { json!(2) } else { Value::Null };
            this.set_number("max_moves", if i == 1 { "2" } else { "" }, cx);
        });
        div()
            .flex()
            .flex_col()
            .w(px(360.))
            .gap(px(20.))
            .child(group("Guests can cancel or move until").child(until))
            .children(hours.then(|| self.number("change_hours", colours)))
            .children(self.can_repeat().then(|| group("Guests can move a booking").child(often)))
            .children((self.can_repeat() && moves).then(|| self.number("max_moves", colours)))
    }

    fn repeats(&self, colours: Palette, cx: &mut Context<Self>) -> Div {
        if !self.can_repeat() {
            return div().child(muted("Guests can't repeat a meeting you approve or one that several guests share.".into(), 14., colours));
        }
        let every = self.every();
        let ticks = [1, 2, 4].map(|n| {
            let tick = cx.listener(move |this, on: &bool, _, cx| {
                let mut every = this.every();
                every.retain(|w| *w != n);
                if *on {
                    every.push(n);
                    every.sort_unstable();
                }
                let was = this.draft.more["repeats"]["max"].as_i64().unwrap_or(8);
                this.draft.more["repeats"] = if every.is_empty() { Value::Null } else { json!({ "every": every, "max": was }) };
                if this.field("most").read(cx).text().is_empty() {
                    this.set_number("most", &was.to_string(), cx);
                }
                this.typed(cx);
            });
            let name = if n == 1 { "Every week".to_string() } else { format!("Every {n} weeks") };
            checkbox(("every", n.unsigned_abs()), name, every.contains(&n), colours, move |on, window, cx| tick(&on, window, cx))
        });
        let ahead = self.draft.more["max_days_ahead"].as_i64().filter(|n| *n > 0);
        let short = ahead.map(|n| muted(format!("Guests only book {n} days ahead, so a run can't go past that.").into(), 12., colours));
        div()
            .flex()
            .flex_col()
            .w(px(360.))
            .gap(px(20.))
            .child(group("Let guests book the same time").children(ticks))
            .children((!every.is_empty()).then(|| self.number("most", colours).children(short)))
    }

    fn every(&self) -> Vec<i64> {
        self.draft.more["repeats"]["every"].as_array().map(|all| all.iter().filter_map(Value::as_i64).collect()).unwrap_or_default()
    }

    fn waitlist(&self, colours: Palette, cx: &mut Context<Self>) -> Div {
        let on = self.draft.more["waitlist"] == true;
        let emails = self.host.me().is_some_and(|me| me.emails);
        let hint = if self.group() {
            "This only works with one guest per time."
        } else if emails {
            "Guests who find no time leave their email and the days that work. They're told one at a time, 30 minutes apart, and the time isn't held."
        } else {
            "Guests are told by email, and email isn't ready yet."
        };
        // It can always be turned off.
        let change = ((emails && !self.group()) || on).then(|| {
            let change = cx.listener(|this, on: &bool, _, cx| {
                this.draft.more["waitlist"] = (*on).into();
                cx.notify();
            });
            switch("waitlist-on", "Tell guests when a time opens up", on, colours, move |on, window, cx| change(&on, window, cx))
        });
        div().flex().flex_col().w(px(460.)).gap(px(8.)).children(change).child(muted(hint.into(), 12., colours))
    }

    fn hours(&self, colours: Palette, cx: &mut Context<Self>) -> Div {
        let labels: Vec<_> = self.sets.iter().map(|(_, name)| name.clone().into()).collect();
        let pick = self.pick("hours", "Hours", &labels, self.set_now(), colours, cx, |this, i, _| this.draft.more["hours_id"] = this.sets[i].0.clone().into());
        group("Hours").w(px(360.)).child(pick)
    }

    fn set_now(&self) -> usize {
        self.sets.iter().position(|(id, _)| self.draft.more["hours_id"] == id.as_str()).unwrap_or(0)
    }

    /// How a line is set, in a few words.
    fn summary(&self, section: Section) -> String {
        let more = &self.draft.more;
        match section {
            Section::Link => format!("/{}/{}", self.host.me().map(|me| me.handle).unwrap_or_default(), self.draft.slug),
            Section::Description => {
                let about = self.draft.description.split_whitespace().collect::<Vec<_>>().join(" ");
                if about.is_empty() { "Optional".into() } else { about }
            }
            Section::Limits => limits_line(more),
            Section::Late => match more["change_hours"].as_i64() {
                None => "Any time before".into(),
                Some(1) => "1 hour before".into(),
                Some(n) => format!("{n} hours before"),
            },
            Section::Repeats => match more["repeats"]["max"].as_i64().filter(|_| self.can_repeat()) {
                Some(n) => format!("Up to {n} meetings in one go"),
                None => "One meeting at a time".into(),
            },
            Section::Waitlist => if more["waitlist"] == true && !self.group() { "On" } else { "Off" }.into(),
            Section::Hours => self.sets[self.set_now()].1.clone(),
            Section::Questions => match self.questions.len() {
                0 => "Name and email only".into(),
                1 => "1 question".into(),
                n => format!("{n} questions"),
            },
            Section::Confirm => more["confirm_hours"].as_i64().map_or_else(|| "Not asked".into(), |n| format!("{n} hours before")),
            Section::After => match more["after_booking"]["kind"].as_str() {
                Some("message") => "Your own message",
                Some("redirect") => "Your own page",
                _ => "Usual confirmation",
            }
            .into(),
            Section::Who => self.who_line(),
            Section::Calendar => self.calendar_name(),
        }
    }

    pub(super) fn opened(&self, section: Section, colours: Palette, cx: &mut Context<Self>) -> Div {
        match section {
            Section::Link => self.link(colours),
            Section::Description => group("Description").child(div().w(px(520.)).child(self.description.clone())).child(muted(
                "Shown on the booking page. Optional.".into(),
                12.,
                colours,
            )),
            Section::Limits => self.limits(colours, cx),
            Section::Late => self.late(colours, cx),
            Section::Repeats => self.repeats(colours, cx),
            Section::Waitlist => self.waitlist(colours, cx),
            Section::Hours => self.hours(colours, cx),
            Section::Questions => self.questions(colours, cx),
            Section::Confirm => self.confirm(colours, cx),
            Section::After => self.after(colours, cx),
            Section::Who => self.who(colours, cx),
            Section::Calendar => self.calendar(colours, cx),
        }
    }

    fn link(&self, colours: Palette) -> Div {
        let link = self.host.shown.lock().unwrap_or_else(std::sync::PoisonError::into_inner).link.clone().unwrap_or_default();
        let bare = link.strip_prefix("https://").or_else(|| link.strip_prefix("http://")).unwrap_or(&link).to_string();
        group("Link")
            .child(
                div().flex().items_center().gap(px(4.)).child(muted(format!("{bare}/").into(), 14., colours)).child(div().w(px(280.)).child(self.slug.clone())),
            )
            .child(muted("Lowercase letters, digits and dashes.".into(), 12., colours))
    }

    /// Hours only matter with two sets or more.
    pub(super) fn all_lines(&self, colours: Palette, cx: &mut Context<Self>) -> Vec<Stateful<Div>> {
        let hours = (self.sets.len() > 1).then_some(Section::Hours);
        [
            Section::Link,
            Section::Description,
            Section::Questions,
            Section::Limits,
            Section::Late,
            Section::Repeats,
            Section::Waitlist,
            Section::Confirm,
            Section::After,
            Section::Who,
        ]
        .into_iter()
        .chain(hours)
        .chain(self.has_calendars().then_some(Section::Calendar))
        .map(|section| {
            let open = cx.listener(move |this, _: &ClickEvent, window, cx| {
                this.section = Some(section);
                match section {
                    Section::Link => window.focus(&this.slug.focus_handle(cx), cx),
                    Section::Description => window.focus(&this.description.focus_handle(cx), cx),
                    _ => {}
                }
                cx.notify();
            });
            setting(section.name(), section.name(), self.summary(section), colours, open)
        })
        .collect()
    }

    pub(super) fn done(colours: Palette, cx: &mut Context<Self>) -> Stateful<Div> {
        let done = cx.listener(|this, _: &ClickEvent, _, cx| {
            (this.section, this.picking) = (None, None);
            cx.notify();
        });
        button("done", "Done", Kind::Primary, false, None, colours, done)
    }
}

fn limits_line(more: &Map<String, Value>) -> String {
    let mut all = limits(&more.clone().into());
    if let Some(n) = more["start_every"].as_i64() {
        all.push(format!("starts every {n} min"));
    }
    if all.is_empty() { "None set".into() } else { all.join(", ") }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_are_read_as_the_server_keeps_them() {
        assert_eq!(kept(&json!({ "waitlist": null, "max_moves": 0 })), plain());
        let set = kept(&json!({ "waitlist": 1, "buffer_after": 10, "change_hours": 24, "repeats": { "every": [1], "max": 4 }, "hours_id": "b", "title": "x" }));
        assert_eq!((&set["waitlist"], &set["buffer_after"], &set["change_hours"], &set["hours_id"]), (&json!(true), &json!(10), &json!(24), &json!("b")));
        assert_eq!(set["repeats"]["max"], 4);
        assert!(!set.contains_key("title"));
        let page = json!({ "kind": "redirect", "url": "https://example.com", "pass": [], "sends_to": "https://example.com/?x=1" });
        assert_eq!(kept(&json!({ "after_booking": page }))["after_booking"], json!({ "kind": "redirect", "url": "https://example.com", "pass": [] }));
    }

    #[test]
    fn a_number_out_of_range_is_never_guessed() {
        let n = |key: &str| NUMBERS.iter().find(|n| n.key == key).unwrap();
        assert_eq!([read("", n("buffer_after")), read(" 15 ", n("buffer_after"))], [Some(0), Some(15)]);
        assert_eq!([read("241", n("buffer_after")), read("-1", n("buffer_after")), read("ten", n("buffer_after"))], [None, None, None]);
        assert_eq!([read("", n("change_hours")), read("0", n("max_moves")), read("27", n("most"))], [None, None, None]);
    }

    #[test]
    fn the_limits_line_says_what_is_set() {
        let mut more = plain();
        assert_eq!(limits_line(&more), "None set");
        more["min_notice"] = json!(240);
        more["start_every"] = json!(15);
        assert_eq!(limits_line(&more), "4 hours notice, starts every 15 min");
    }
}
