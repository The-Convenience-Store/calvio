//! The lines about the guests: what they're asked, whether they confirm, what they see after booking, who can book, and the calendar it goes to.
//! Words from `EventForm`, `Questions.tsx` and `AfterBooking.tsx` on the web.

use gpui::{ClickEvent, Context, Div, Entity, SharedString, div, prelude::*, px, rgb};
use serde_json::{Value, json};

use super::{Editor, field, group};
use crate::{
    model::clean,
    today::muted,
    ui::{
        checkbox::checkbox,
        input::TextInput,
        parts::{Kind, PLUS, button},
        radio::radio,
        switch::switch,
        theme::Palette,
    },
};

/// The answers an event type's question can take.
const KINDS: [(&str, &str); 5] =
    [("short", "Short answer"), ("long", "Long answer"), ("phone", "Phone number"), ("choice", "Single choice"), ("many", "Pick several")];
/// Dropdowns need a name that lives as long as the app, and there are never more than 10 questions.
const ANSWERS: [&str; 10] = ["answer-0", "answer-1", "answer-2", "answer-3", "answer-4", "answer-5", "answer-6", "answer-7", "answer-8", "answer-9"];
/// What a guest's own page can be told.
const EXTRAS: [(&str, &str); 3] = [("event", "Which event type"), ("start", "Start time"), ("minutes", "Length")];
const LINKS: usize = 3;

pub struct Question {
    /// As the server sent it. Its id keeps it the same question.
    row: Value,
    kind: usize,
    required: bool,
    pub label: Entity<TextInput>,
    choices: Entity<TextInput>,
}

impl Question {
    fn new(row: Value, cx: &mut Context<Editor>) -> Self {
        let choices: Vec<_> = row["options"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        Self {
            kind: KINDS.iter().position(|(kind, _)| row["kind"] == *kind).unwrap_or(0),
            required: row["required"] == true,
            label: field("Question", "What should we cover?", row["label"].as_str().unwrap_or_default(), false, cx),
            choices: field("Choices", "", &choices.join("\n"), true, cx),
            row,
        }
    }

    fn picks(&self) -> bool {
        matches!(KINDS[self.kind].0, "choice" | "many")
    }
}

/// A question as the server keeps it. What wasn't touched stays as it came.
fn question(row: &Value, kind: &str, required: bool, label: &str, choices: &str) -> Value {
    let mut all = row.clone();
    all["kind"] = kind.into();
    all["label"] = label.trim().into();
    if row["required"].as_bool().unwrap_or_default() != required || row["required"].is_null() {
        all["required"] = required.into();
    }
    if matches!(kind, "choice" | "many") {
        all["options"] = choices.lines().map(str::trim).filter(|line| !line.is_empty()).collect();
    } else if row["kind"] != kind
        && let Some(all) = all.as_object_mut()
    {
        all.remove("options");
    }
    all
}

/// What guests see once they've booked, with everything typed so far, so switching loses nothing.
pub struct After {
    /// 0 the usual, 1 a message, 2 the owner's page.
    kind: usize,
    text: Entity<TextInput>,
    links: Vec<(Entity<TextInput>, Entity<TextInput>)>,
    url: Entity<TextInput>,
    pass: Vec<Value>,
}

impl After {
    pub fn new(row: &Value, cx: &mut Context<Editor>) -> Self {
        let text = |value: &Value| value.as_str().unwrap_or_default().to_string();
        Self {
            kind: if row["kind"] == "message" { 1 } else { usize::from(row["kind"] == "redirect") * 2 },
            text: field("Message", "Please fill in the short form before we meet.", &text(&row["text"]), true, cx),
            links: row["links"].as_array().into_iter().flatten().map(|l| link(&text(&l["label"]), &text(&l["url"]), cx)).collect(),
            url: field("Page address", "https://", &text(&row["url"]), false, cx),
            pass: row["pass"].as_array().cloned().unwrap_or_default(),
        }
    }

    fn value(&self, cx: &Context<Editor>) -> Value {
        let text = |field: &Entity<TextInput>| field.read(cx).text().to_string();
        match self.kind {
            1 => {
                let links: Vec<_> = self.links.iter().map(|(label, url)| json!({ "label": text(label), "url": text(url) })).collect();
                json!({ "kind": "message", "text": text(&self.text), "links": links })
            }
            2 => json!({ "kind": "redirect", "url": text(&self.url), "pass": self.pass }),
            _ => Value::Null,
        }
    }
}

fn link(label: &str, url: &str, cx: &mut Context<Editor>) -> (Entity<TextInput>, Entity<TextInput>) {
    (field("Name of the link", "Intake form", label, false, cx), field("Address of the link", "https://", url, false, cx))
}

/// Hours before the start a booking can be freed: two hours or more after the guest was asked.
pub fn releases(confirm: i64, now: Option<i64>) -> Vec<i64> {
    let mut all: Vec<_> = [2, 4, 12, 24].into_iter().chain(now).filter(|h| *h <= confirm - 2).collect();
    all.sort_unstable();
    all.dedup();
    all
}

/// The account a booking is written to, as the server picks it: the event type's own, else the one new bookings go to.
/// Google Meet and Teams go to the first of those that can make the meeting.
fn writes_to<'a>(accounts: &'a [Value], own: Option<&str>, place: &str) -> Option<&'a Value> {
    let mut rest: Vec<_> = accounts.iter().filter(|a| !a["new_events_calendar"].is_null() || a.get("new_events_calendar").is_none()).collect();
    rest.sort_by_key(|a| a["gets_new_bookings"] != true);
    let all: Vec<_> = accounts.iter().filter(|a| own.is_some() && a["connection_id"].as_str() == own).chain(rest).collect();
    let can = |a: &&&Value| match place {
        "google_meet" => a["provider"] == "google",
        "teams" => a["provider"] == "outlook" && a["teams_ready"] == true,
        _ => true,
    };
    all.iter().find(can).or(all.first()).copied()
}

/// An account's calendars: id, name, and whether it can be written to. One that lists none has the calendar new bookings go to.
fn calendars_of(account: &Value) -> Vec<(&str, &str, bool)> {
    if let Some(all) = account["calendars"].as_array() {
        let id = |c: &Value| if c["id"].is_null() { "url" } else { "id" };
        let can = |c: &Value| if c["can_edit"].is_null() { c["writable"] == true } else { c["can_edit"] == true };
        return all.iter().filter_map(|c| Some((c[id(c)].as_str().filter(|id| !id.is_empty())?, c["name"].as_str()?, can(c)))).collect();
    }
    let Some(id) = account["new_events_calendar"].as_str() else { return Vec::new() };
    vec![(id, if id == "primary" { account["account"].as_str().unwrap_or("Google Calendar") } else { id }, true)]
}

/// Every calendar new bookings can go to, after the default: what's sent, and its name.
pub fn calendars(accounts: &[Value], now: &Value) -> Vec<(Value, String)> {
    let mut all = Vec::new();
    for account in accounts {
        for (id, name, _) in calendars_of(account).into_iter().filter(|(.., can)| *can) {
            let owner = account["account"].as_str().filter(|owner| accounts.len() > 1 && !owner.is_empty() && *owner != name);
            let name = owner.map_or_else(|| clean(name), |owner| format!("{} ({})", clean(name), clean(owner)));
            all.push((json!({ "connection_id": account["connection_id"], "calendar_id": id }), name));
        }
    }
    if !now.is_null() && !accounts.is_empty() && !all.iter().any(|(value, _)| value == now) {
        all.push((now.clone(), clean(now["calendar_id"].as_str().unwrap_or_default())));
    }
    all
}

impl Editor {
    pub(super) fn load_questions(&mut self, cx: &mut Context<Self>) {
        let rows = self.draft.more["questions"].as_array().cloned().unwrap_or_default();
        self.questions = rows.into_iter().map(|row| Question::new(row, cx)).collect();
    }

    /// Questions and what comes after booking, from their fields.
    pub(super) fn read_guests(&mut self, cx: &Context<Self>) {
        let all = self.questions.iter().map(|q| question(&q.row, KINDS[q.kind].0, q.required, q.label.read(cx).text(), q.choices.read(cx).text()));
        self.draft.more["questions"] = all.collect();
        if let Some(after) = &self.after {
            self.draft.more["after_booking"] = after.value(cx);
        }
    }

    pub(super) fn questions(&self, colours: Palette, cx: &mut Context<Self>) -> Div {
        let count = self.questions.len();
        let kinds = KINDS.map(|(_, label)| label.into());
        let all: Vec<_> = (0..count)
            .map(|i| {
                let q = &self.questions[i];
                let kind = self.pick(ANSWERS[i.min(9)], "Answer type", &kinds, q.kind, colours, cx, move |this, kind, _| this.questions[i].kind = kind);
                let choices = group("Choices").child(q.choices.clone()).child(muted("One per line, at least two.".into(), 12., colours));
                let require = cx.listener(move |this, on: &bool, _, cx| {
                    this.questions[i].required = *on;
                    this.typed(cx);
                });
                let change = |id: &'static str, label: &'static str, act: fn(&mut Vec<Question>, usize)| {
                    let act = cx.listener(move |this, _: &ClickEvent, _, cx| {
                        act(&mut this.questions, i);
                        this.picking = None;
                        this.typed(cx);
                    });
                    button((id, i), label, Kind::Ghost, false, None, colours, act).aria_label(format!("{label}, question {}", i + 1))
                };
                let up = (i > 0).then(|| change("up", "Move up", |all, i| all.swap(i, i - 1)));
                let down = (i + 1 < count).then(|| change("down", "Move down", |all, i| all.swap(i, i + 1)));
                let remove = change("remove", "Remove", |all, i| drop(all.remove(i))).text_color(rgb(colours.destructive));
                let required = checkbox(("required", i), "Required", q.required, colours, move |on, window, cx| require(&on, window, cx));
                div()
                    .flex()
                    .flex_col()
                    .gap(px(10.))
                    .p(px(12.))
                    .rounded(px(8.))
                    .border_1()
                    .border_color(rgb(colours.border))
                    .bg(rgb(colours.card))
                    .child(div().flex().items_center().gap(px(8.)).child(div().flex_1().child(q.label.clone())).child(kind.w(px(160.))))
                    .children(q.picks().then_some(choices))
                    .child(div().flex().items_center().child(required).child(div().flex_1()).children(up).children(down).child(remove))
            })
            .collect();
        let add = (count < ANSWERS.len()).then(|| {
            let add = cx.listener(|this, _: &ClickEvent, window, cx| {
                let new = Question::new(json!({ "kind": "short", "label": "", "required": false }), cx);
                window.focus(&gpui::Focusable::focus_handle(&new.label, cx), cx);
                this.questions.push(new);
                this.typed(cx);
            });
            div().flex().child(button("add-question", "Add a question", Kind::Outline, false, Some(PLUS), colours, add))
        });
        div()
            .flex()
            .flex_col()
            .w(px(560.))
            .gap(px(12.))
            .child(muted("Guests always give their name and email. Add up to 10 more questions.".into(), 14., colours))
            .children(all)
            .children(add)
    }

    /// A switch with its explanation. Not `can`: the words alone. `flip`: on means the setting is off.
    fn toggle(key: &'static str, label: &'static str, on: bool, hint: &'static str, can: bool, flip: bool, colours: Palette, cx: &mut Context<Self>) -> Div {
        let change = cx.listener(move |this, on: &bool, _, cx| {
            this.draft.more[key] = (*on != flip).into();
            this.typed(cx);
        });
        let control = if can {
            switch(key, label, on, colours, move |on, window, cx| change(&on, window, cx)).into_any_element()
        } else {
            div().child(label).into_any_element()
        };
        div().flex().flex_col().gap(px(4.)).child(control).child(muted(hint.into(), 12., colours))
    }

    pub(super) fn who(&self, colours: Palette, cx: &mut Context<Self>) -> Div {
        let more = &self.draft.more;
        let several = self.draft.lengths.len() > 1 || self.draft.places.len() > 1;
        let seats = if several && !self.group() {
            group("Guests per time").child(muted("Offer one length and one place to have several guests.".into(), 12., colours))
        } else {
            self.number("seats", colours).w(px(360.))
        };
        let place = self.draft.places.first().and_then(|p| p["kind"].as_str()).unwrap_or_default();
        let invites = self.accounts.as_deref().filter(|_| self.group()).map(|accounts| {
            let to = writes_to(accounts, more["write_calendar"]["connection_id"].as_str(), place);
            to.is_some_and(|a| a["provider"] == "google" || a["provider"] == "outlook")
        });
        let hide = more["hide_guests"] == true;
        let seen = invites.map(|lists| {
            if lists {
                let hint = if hide {
                    "Each guest only sees themselves on the invite. In the meeting, they can still see who's there."
                } else {
                    "The invite shows their names and emails."
                };
                Self::toggle("hide_guests", "Guests can see each other", !hide, hint, true, true, colours, cx)
            } else {
                div().child(muted("Guests can't see each other's names or emails.".into(), 12., colours))
            }
        });
        let phone = self.draft.places.len() == 1 && place == "phone";
        let others = self.colleagues.then(|| {
            let hint = if phone { "Not on phone calls. The calendar note holds the guest's number." } else { "Up to 10 emails. One booking." };
            Self::toggle("guests_off", "Guests can add others", !phone && more["guests_off"] != true, hint, !phone, true, colours, cx)
        });
        let hidden = "It won't show on your public page. Its link and single-use links still work.";
        let approve = "Guests send a request. The time is held until you approve or decline it.";
        let hidden = Self::toggle("hidden", "Hide from your page", more["hidden"] == true, hidden, true, false, colours, cx);
        let approve = Self::toggle("requires_approval", "Approve each booking", self.approves(), approve, true, false, colours, cx);
        div().flex().flex_col().w(px(460.)).gap(px(20.)).child(seats).children(seen).children(others).child(hidden).child(approve)
    }

    pub(super) fn confirm(&self, colours: Palette, cx: &mut Context<Self>) -> Div {
        let more = &self.draft.more;
        let emails = self.host.me().is_some_and(|me| me.emails);
        let now = more["confirm_hours"].as_i64();
        let hint = if emails {
            "Guests get an email with a button to say they're coming, and you see who has. People who already booked are asked too."
        } else {
            "Guests are asked by email, and email isn't ready yet."
        };
        let times = ask_times(now);
        let labels: Vec<SharedString> = std::iter::once("Don't ask".into()).chain(times.iter().map(|h| format!("{h} hours before").into())).collect();
        let chosen = now.and_then(|n| times.iter().position(|h| *h == n)).map_or(0, |i| i + 1);
        let when = if emails {
            self.pick("confirm", "When to ask", &labels, chosen, colours, cx, |this, i, _| {
                let times = ask_times(this.draft.more["confirm_hours"].as_i64());
                this.draft.more["confirm_hours"] = i.checked_sub(1).map_or(Value::Null, |i| times[i].into());
            })
        } else {
            div().child(labels[chosen].clone())
        };
        let release = now.map(|n| {
            let (all, frees) = (releases(n, more["release_hours"].as_i64()), self.draft.frees());
            let hint = if !self.hears {
                "Freeing times isn't ready yet."
            } else if n < 4 {
                "Ask at least 4 hours before to free the time."
            } else {
                "You and your guest are both warned first. If we can't be sure our emails reached them, the meeting stays."
            };
            let labels: Vec<SharedString> =
                std::iter::once("Keep the meeting".into()).chain(all.iter().map(|h| format!("Cancel it {h} hours before").into())).collect();
            let chosen = frees.and_then(|f| all.iter().position(|h| *h == f)).map_or(0, |i| i + 1);
            let control = if self.hears && !all.is_empty() {
                self.pick("release", "If they don't answer", &labels, chosen, colours, cx, |this, i, _| {
                    let more = &this.draft.more;
                    let all = releases(more["confirm_hours"].as_i64().unwrap_or(0), more["release_hours"].as_i64());
                    this.draft.more["release_hours"] = i.checked_sub(1).map_or(Value::Null, |i| all[i].into());
                })
            } else {
                div().child(labels[chosen].clone())
            };
            group("If they don't answer").child(control).child(muted(hint.into(), 12., colours))
        });
        let when = group("When to ask").child(when).child(muted(hint.into(), 12., colours));
        div().flex().flex_col().w(px(400.)).gap(px(20.)).child(when).children(release)
    }

    pub(super) fn after(&self, colours: Palette, cx: &mut Context<Self>) -> Div {
        let Some(after) = &self.after else { return div() };
        let choose = cx.listener(|this, kind: &usize, _, cx| {
            if let Some(after) = &mut this.after {
                after.kind = *kind;
            }
            this.typed(cx);
        });
        let labels = ["Show the usual confirmation".into(), "Show my own message".into(), "Send guests to my page".into()];
        let kinds = radio("after-kind", "After booking", &labels, after.kind, colours, move |kind, window, cx| choose(&kind, window, cx));
        let wait = |usual: &str, approved: &str| if self.approves() { format!("{usual} {approved}") } else { usual.to_string() };
        let message = (after.kind == 1).then(|| {
            let hint = wait("It shows on the confirmation and on the guest's booking page.", "Guests who need approval see this once you approve.");
            let links: Vec<_> = after
                .links
                .iter()
                .enumerate()
                .map(|(i, (label, url))| {
                    let remove = cx.listener(move |this, _: &ClickEvent, _, cx| {
                        if let Some(after) = &mut this.after {
                            after.links.remove(i);
                        }
                        this.typed(cx);
                    });
                    let remove = button(("remove-link", i), "Remove", Kind::Ghost, false, None, colours, remove).aria_label(format!("Remove link {}", i + 1));
                    let fields = div().flex_1().flex().gap(px(8.)).child(div().w(px(180.)).child(label.clone())).child(div().flex_1().child(url.clone()));
                    div().flex().items_center().gap(px(8.)).child(fields).child(remove.text_color(rgb(colours.destructive)))
                })
                .collect();
            let add = (links.len() < LINKS).then(|| {
                let add = cx.listener(|this, _: &ClickEvent, _, cx| {
                    let new = link("", "", cx);
                    if let Some(after) = &mut this.after {
                        after.links.push(new);
                    }
                    this.typed(cx);
                });
                div().flex().child(button("add-link", "Add a link", Kind::Outline, false, Some(PLUS), colours, add))
            });
            let text = group("Message").child(after.text.clone()).child(muted(hint.into(), 12., colours));
            div().flex().flex_col().gap(px(12.)).child(text).children(links).children(add)
        });
        let page = (after.kind == 2).then(|| {
            let hint = wait("Guests go there once they've booked.", "Guests who need approval stay on your booking page.");
            let ticks = EXTRAS.map(|(key, label)| {
                let tick = cx.listener(move |this, on: &bool, _, cx| {
                    if let Some(after) = &mut this.after {
                        after.pass.retain(|p| p != key);
                        if *on {
                            after.pass.push(key.into());
                        }
                    }
                    this.typed(cx);
                });
                checkbox(key, label, after.pass.iter().any(|p| p == key), colours, move |on, window, cx| tick(&on, window, cx))
            });
            let address = group("Page address").child(after.url.clone()).child(muted(hint.into(), 12., colours));
            let extras = group("Add to the address").children(ticks).child(muted("Nothing about the guest is ever added.".into(), 12., colours));
            div().flex().flex_col().gap(px(20.)).child(address).child(extras)
        });
        div().flex().flex_col().w(px(560.)).gap(px(20.)).child(kinds).children(message).children(page)
    }

    /// The default first, then every calendar that can be written to.
    fn goes(&self) -> Vec<(Value, String)> {
        let accounts = self.accounts.as_deref().unwrap_or_default();
        let name = accounts.iter().find(|a| a["gets_new_bookings"] == true).and_then(|a| {
            let calendar = calendars_of(a).into_iter().find(|(id, ..)| a["new_events_calendar"] == *id);
            calendar.map(|(_, name, _)| name).or(a["account"].as_str())
        });
        let usual = name.map_or_else(|| "Default".to_string(), |name| format!("Default ({})", clean(name)));
        std::iter::once((Value::Null, usual)).chain(calendars(accounts, &self.was.more["write_calendar"])).collect()
    }

    /// Only worth a line with two calendars or more.
    pub(super) fn has_calendars(&self) -> bool {
        self.goes().len() > 2
    }

    pub(super) fn calendar_name(&self) -> String {
        self.goes().into_iter().find(|(value, _)| *value == self.draft.more["write_calendar"]).map_or_else(|| "Default".into(), |(_, name)| name)
    }

    pub(super) fn calendar(&self, colours: Palette, cx: &mut Context<Self>) -> Div {
        let all = self.goes();
        let now = &self.draft.more["write_calendar"];
        let labels: Vec<SharedString> = all.iter().map(|(_, name)| name.clone().into()).collect();
        let chosen = all.iter().position(|(value, _)| value == now).unwrap_or(0);
        let pick =
            self.pick("goes", "Add new bookings to", &labels, chosen, colours, cx, |this, i, _| this.draft.more["write_calendar"] = this.goes()[i].0.clone());
        let provider = self.accounts.iter().flatten().find(|a| !now.is_null() && a["connection_id"] == now["connection_id"]).map(|a| &a["provider"]);
        let needs = [
            ("google_meet", "google", "Google Meet links only come from Google, so these bookings go on your Google calendar."),
            ("teams", "outlook", "Teams links only come from Outlook, so these bookings go on your Outlook calendar."),
        ];
        let needs = needs.into_iter().filter(|(place, from, _)| self.draft.place(place).is_some() && provider.is_some_and(|p| p != from));
        group("Add new bookings to").w(px(400.)).child(pick).children(needs.map(|(_, _, words)| muted(words.into(), 12., colours)))
    }

    pub(super) fn who_line(&self) -> String {
        let more = &self.draft.more;
        let seats = more["seats"].as_i64().filter(|n| *n > 1).map(|n| format!("Up to {n} guests"));
        let hidden = (more["hidden"] == true).then(|| "Hidden".to_string());
        let all: Vec<_> = [seats, hidden, self.approves().then(|| "you approve each booking".into())].into_iter().flatten().collect();
        if all.is_empty() { "Anyone with the link".into() } else { all.join(", ") }
    }
}

fn ask_times(now: Option<i64>) -> Vec<i64> {
    let mut all: Vec<_> = [4, 24, 48, 72].into_iter().chain(now).collect();
    all.sort_unstable();
    all.dedup();
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_question_nobody_touched_goes_back_as_it_came() {
        let row = json!({ "id": "q_1", "kind": "choice", "label": "Topic", "required": true, "options": ["A", "B"] });
        assert_eq!(question(&row, "choice", true, "Topic", "A\nB"), row);
        assert_eq!(question(&row, "short", false, " Topic ", "A\nB"), json!({ "id": "q_1", "kind": "short", "label": "Topic", "required": false }));
        assert_eq!(question(&row, "many", true, "Topic", " A \n\nC")["options"], json!(["A", "C"]));
    }

    #[test]
    fn a_time_is_freed_two_hours_or_more_after_asking() {
        assert_eq!((releases(4, None), releases(24, None), releases(3, None)), (vec![2], vec![2, 4, 12], vec![]));
        assert_eq!(releases(24, Some(6)), vec![2, 4, 6, 12]);
    }

    #[test]
    fn the_calendar_is_the_one_the_server_would_pick() {
        let all = [
            json!({ "connection_id": "a", "provider": "caldav", "gets_new_bookings": false }),
            json!({ "connection_id": "b", "provider": "google", "gets_new_bookings": true }),
            json!({ "connection_id": "c", "provider": "outlook", "new_events_calendar": null }),
        ];
        let id = |own, place| writes_to(&all, own, place).map(|a| a["connection_id"].as_str().unwrap());
        assert_eq!(
            [id(None, "phone"), id(Some("a"), "phone"), id(Some("a"), "google_meet"), id(Some("c"), "zoom")],
            [Some("b"), Some("a"), Some("b"), Some("c")]
        );
        assert_eq!(writes_to(&[], None, "phone"), None);
    }

    #[test]
    fn only_calendars_that_can_be_written_to_are_offered() {
        let all = [
            json!({ "connection_id": "a", "account": "sam@example.com", "calendars": [{ "id": "1", "name": "Work", "can_edit": true }, { "id": "2", "name": "Holidays", "can_edit": false }] }),
            json!({ "connection_id": "b", "account": "Home", "calendars": [{ "url": "3", "name": "Home", "writable": true }] }),
        ];
        let names = |now: &Value| calendars(&all, now).into_iter().map(|(_, name)| name).collect::<Vec<_>>();
        assert_eq!(names(&Value::Null), ["Work (sam@example.com)", "Home"]);
        assert_eq!(names(&json!({ "connection_id": "a", "calendar_id": "gone" })), ["Work (sam@example.com)", "Home", "gone"]);
    }
}
