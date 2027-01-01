//! Today. `state` words what `model.rs` picks, `render` draws it, and whoever owns
//! the window carries out what the buttons ask for.

use std::{collections::HashSet, rc::Rc};

use gpui::{AnyElement, App, Div, FontWeight, Role, SharedString, Stateful, Window, div, prelude::*, px, rgb};

use crate::{
    first::{self, First},
    front,
    model::{self, Booking, Profile, When},
    screen::Page,
    signin,
    ui::{
        parts::{COPY, Kind, VIDEO, WARNING, button, display, icon, notice},
        theme::Palette,
    },
};

/// The mark: a C and the guest.
pub const MARK: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><g transform="translate(2 0)"><path d="M44.05 16.39A21 21 0 1 0 44.05 47.61" fill="none" stroke="#000" stroke-width="9.5" stroke-linecap="round"/><circle cx="51" cy="32" r="6.6" fill="#000"/></g></svg>"##;

/// Puts a new version in, here and in the menu bar.
pub const RESTART: &str = "Restart to update";

/// What the window has to show.
#[derive(Clone, Debug)]
pub enum State {
    /// Asking the server for the first time.
    Loading,
    /// Nobody has signed in on this Mac. `failed`: the last try didn't finish.
    Welcome {
        failed: bool,
        /// The small link under the button, for a build with its own server: `OwnServer` or `Hosted`.
        link: Option<Act>,
    },
    /// The build was given no server and none was typed yet. `bad`: what was typed isn't one.
    Setup {
        bad: bool,
    },
    /// The server turned the saved session down.
    SignedOut {
        failed: bool,
    },
    /// The server no longer signs this version in. The page to update from, or empty. `ready`: the new version is here.
    TooOld {
        page: SharedString,
        ready: bool,
    },
    Offline,
    /// The first setup: the link was just made.
    First {
        first: First,
        link: Option<SharedString>,
    },
    /// Signed in, and nothing is coming up.
    FirstDay {
        link: Option<SharedString>,
    },
    Ready(Box<Day>),
}

#[derive(Clone, Debug)]
pub struct Day {
    /// "Wednesday 13 January"
    pub date: SharedString,
    /// Set while the server can't be reached, so what's here is old.
    pub old: Option<SharedString>,
    pub link: Option<SharedString>,
    pub next: Option<Next>,
    pub needs: Vec<Need>,
    /// "See all 5 requests", when not all of them are listed.
    pub more: Option<SharedString>,
    pub later: Vec<Later>,
}

#[derive(Clone, Debug)]
pub struct Next {
    pub id: SharedString,
    /// "In 25 minutes"
    pub when: SharedString,
    /// "Robin Guest, 10:00"
    pub headline: SharedString,
    /// "Design review, Google Meet. Until 10:30."
    pub about: SharedString,
    /// What the guest wrote when booking.
    pub answer: Option<SharedString>,
    /// Whether they're coming, or that their email didn't arrive.
    pub note: Option<SharedString>,
    /// The meeting's own web link.
    pub join: Option<SharedString>,
    /// A group session has no Move.
    pub movable: bool,
    pub busy: bool,
}

#[derive(Clone, Debug)]
pub struct Need {
    pub id: SharedString,
    pub title: SharedString,
    pub line: SharedString,
    pub kind: NeedKind,
    pub guest: SharedString,
    /// A button was pressed and the server hasn't been heard from yet.
    pub busy: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum NeedKind {
    /// A booking waiting for the owner's answer.
    Approve,
    /// A guest whose email didn't arrive. No button: the server can't send it again.
    Untold,
}

#[derive(Clone, Debug)]
pub struct Later {
    pub time: SharedString,
    pub name: SharedString,
    pub line: SharedString,
    /// Not confirmed yet, drawn with a dashed edge.
    pub waiting: bool,
}

/// What a button asks for. Each carries the booking's id, or the address it needs.
#[derive(Clone, Debug, PartialEq)]
pub enum Act {
    CopyLink(SharedString),
    Join(SharedString),
    Move(SharedString),
    Approve(SharedString),
    Decline(SharedString),
    SeeAll,
    /// The first screen's small link: the address screen, with a way back.
    OwnServer,
    /// The same link while a typed server is in use: straight back to the build's own.
    Hosted,
    SignIn,
    TryAgain,
    Connect,
    Download(SharedString),
    /// Puts the new version in and starts it.
    Update,
    /// A side bar entry.
    Go(Page),
    /// Close the open dialog, changing nothing.
    Dismiss,
    SendDecline,
    /// A free time in the Move dialog.
    Pick(i64),
    SendMove,
    /// Opens Google's page in the browser.
    ConnectCalendar,
    /// Leaves the first setup for a screen.
    EndSetup(Page),
}

pub type OnAct = Rc<dyn Fn(Act, &mut Window, &mut App)>;

/// How many requests Today lists, as the web does.
const ASKS: usize = 3;

/// The words for what's coming, those of `apps/web/bookings/Home.tsx`. `busy` holds the ids of pressed buttons.
pub fn state(bookings: &[Booking], me: &Profile, link: Option<&str>, old: Option<SharedString>, busy: &HashSet<String>, now: i64) -> State {
    let link: Option<SharedString> = link.map(|link| link.to_string().into());
    let today = model::today(bookings, now);
    // Today lists a guest who wasn't told beside the requests, however far off.
    let untold = bookings.iter().filter(|b| b.untold && b.end > now && b.status != model::Status::Other);
    if today.quiet() {
        return State::FirstDay { link };
    }
    let time = |ms| model::time(ms, me);
    let day = |ms| model::day(ms, me);
    let who = |b: &Booking| match b.one_guest() {
        Some(name) => name.to_string(),
        None => format!("{} guests", b.group.unwrap_or_default()),
    };

    let next = today.next.map(|b| {
        let when = match model::when(b, now, me) {
            When::Now => "Now".to_string(),
            When::In(1) => "In 1 minute".to_string(),
            When::In(minutes) => format!("In {minutes} minutes"),
            When::Today => "Today".to_string(),
            When::On(date) => date,
        };
        let place = b.place.as_ref().map(|p| format!(", {p}")).unwrap_or_default();
        let note = match (b.coming, b.untold) {
            (_, true) => Some("Their booking email didn’t arrive."),
            (Some(true), _) => Some("They’ve said they’re coming."),
            (Some(false), _) => Some("They haven’t confirmed yet."),
            (None, _) => None,
        };
        Next {
            id: b.id.clone().into(),
            when: when.into(),
            headline: format!("{}, {}", who(b), time(b.start)).into(),
            about: format!("{}{place}. Until {}.", b.title, time(b.end)).into(),
            // A group's answer would be one guest's words for all.
            answer: b.answer.clone().filter(|_| b.group.is_none()).map(Into::into),
            note: note.map(Into::into),
            join: b.join.clone().map(Into::into),
            movable: b.group.is_none(),
            busy: busy.contains(&b.id),
        }
    });

    let asks = today.waiting.iter().take(ASKS).map(|b| Need {
        id: b.id.clone().into(),
        title: format!("{} wants {}", b.guest, b.title).into(),
        line: format!("{} at {}", day(b.start), time(b.start)).into(),
        kind: NeedKind::Approve,
        guest: b.guest.clone().into(),
        busy: busy.contains(&b.id),
    });
    let missed = untold.map(|b| Need {
        id: b.id.clone().into(),
        title: format!("{} didn’t get the email", b.guest).into(),
        line: format!("{}, {}", b.title, day(b.start)).into(),
        kind: NeedKind::Untold,
        guest: b.guest.clone().into(),
        busy: false,
    });

    let later = today
        .later
        .iter()
        .map(|b| {
            let when = if day(b.start) == day(now) { "today".into() } else { day(b.start) };
            // A request's title is under Needs you, and both here would not fit the column.
            let line = if b.waits_for_me() {
                format!("{when}, waiting for you")
            } else if when == "today" {
                format!("{}, today", b.title)
            } else {
                format!("{when}, {}", b.title)
            };
            Later { time: time(b.start).into(), name: who(b).into(), line: line.into(), waiting: b.status == model::Status::Pending }
        })
        .collect();

    State::Ready(Box::new(Day {
        date: day(now).into(),
        old,
        link,
        next,
        needs: asks.chain(missed).collect(),
        more: (today.waiting.len() > ASKS).then(|| format!("See all {} requests", today.waiting.len()).into()),
        later,
    }))
}

fn act(on: &OnAct, what: Act) -> impl Fn(&gpui::ClickEvent, &mut Window, &mut App) + 'static {
    let on = on.clone();
    move |_, window, cx| on(what.clone(), window, cx)
}

fn copy_button(link: &SharedString, kind: Kind, large: bool, colours: Palette, on: &OnAct) -> Stateful<Div> {
    button("copy-link", "Copy my link", kind, large, Some(COPY), colours, act(on, Act::CopyLink(link.clone())))
}

pub fn render(state: &State, colours: Palette, on: &OnAct) -> AnyElement {
    let sign_in = || button("sign-in", "Sign in", Kind::Primary, true, None, colours, act(on, Act::SignIn));
    match state {
        // Not drawn: the mark alone, so no words are made up.
        State::Loading => div()
            .id("loading")
            .role(Role::Status)
            .aria_label("Loading")
            .size_full()
            .flex()
            .items_center()
            .justify_center()
            .child(icon(MARK, 40., colours.mark))
            .into_any_element(),
        State::Welcome { failed, link } => {
            let own = link.clone().map(|what| {
                let words = if what == Act::Hosted { "Back to the hosted account" } else { "Use your own server" };
                front::own_server(words, act(on, what), colours)
            });
            front::welcome(*failed, sign_in(), own, colours).into_any_element()
        }
        // The window draws this one itself: it holds the field.
        State::Setup { .. } => div().into_any_element(),
        State::SignedOut { failed } => {
            notice(MARK, "You’re signed out", if signin::waiting() { front::WAITING } else { "Sign in again to see your bookings." }, Some(sign_in()), colours)
                .children(failed.then(|| front::failed(colours)))
                .into_any_element()
        }
        State::TooOld { page, ready } => notice(
            MARK,
            "Update Calvio to keep using it",
            "This version is too old to sign in safely.",
            if *ready {
                Some(button("update", RESTART, Kind::Primary, true, None, colours, act(on, Act::Update)))
            } else {
                (!page.is_empty())
                    .then(|| button("download", "Download the new version", Kind::Primary, true, None, colours, act(on, Act::Download(page.clone()))))
            },
            colours,
        )
        .into_any_element(),
        State::Offline => notice(
            MARK,
            "You’re offline",
            "Your guests can still book you. Your bookings show here when you’re back.",
            Some(button("try-again", "Try again", Kind::Primary, true, None, colours, act(on, Act::TryAgain))),
            colours,
        )
        .into_any_element(),
        State::First { first, link } => first::render(first, link.as_ref(), colours, on),
        State::FirstDay { link } => notice(
            MARK,
            "Your link is live.",
            "Send it to one person. Their meeting shows up here.",
            link.as_ref().map(|link| copy_button(link, Kind::Primary, true, colours, on)),
            colours,
        )
        .into_any_element(),
        State::Ready(day) => ready(day, colours, on).into_any_element(),
    }
}

fn ready(day: &Day, colours: Palette, on: &OnAct) -> Div {
    let head = div()
        .flex()
        .justify_between()
        .items_center()
        .gap(px(16.))
        .mb(px(20.))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .child(muted(day.date.clone(), 12., colours))
                .children(day.old.clone().map(|old| div().id("old").role(Role::Status).aria_label(old.clone()).child(muted(old, 12., colours)))),
        )
        .children(day.link.as_ref().map(|link| copy_button(link, Kind::Outline, false, colours, on)));

    let next = day.next.as_ref().map(|next| {
        div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .p(px(24.))
            .rounded(px(10.))
            .border_1()
            .border_color(rgb(colours.border))
            .bg(rgb(colours.card))
            .child(muted(next.when.clone(), 12., colours))
            .child(
                div()
                    .id("next")
                    .role(Role::Heading)
                    .aria_label(format!("{}, {}. {} {}", next.when, next.headline, next.about, next.answer.as_deref().unwrap_or_default()))
                    .child(display(next.headline.clone(), 36.)),
            )
            .child(muted(next.about.clone(), 14., colours))
            .children(next.answer.clone().map(|a| muted(a, 14., colours).line_clamp(2)))
            .children(next.note.clone().map(|note| div().child(note)))
            .child(
                div()
                    .flex()
                    .gap(px(8.))
                    .mt(px(8.))
                    .children(next.join.clone().map(|url| button("join", "Join meeting", Kind::Primary, true, Some(VIDEO), colours, act(on, Act::Join(url)))))
                    .children(next.movable.then(|| {
                        button("move", "Move", Kind::Ghost, true, None, colours, act(on, Act::Move(next.id.clone()))).when(next.busy, |this| this.opacity(0.5))
                    })),
            )
    });

    let needs = (!day.needs.is_empty()).then(|| {
        section("Needs you")
            .child(
                div()
                    .id("needs")
                    .role(Role::List)
                    .aria_label("Needs you")
                    .rounded(px(8.))
                    .border_1()
                    .border_color(rgb(colours.border))
                    .bg(rgb(colours.card))
                    .px(px(16.))
                    .children(day.needs.iter().enumerate().map(|(at, need)| {
                        let id = need.id.clone();
                        let buttons = match need.kind {
                            NeedKind::Approve => vec![
                                button(("approve", at), "Approve", Kind::Primary, false, None, colours, act(on, Act::Approve(id.clone())))
                                    .aria_label(format!("Approve {}", need.guest)),
                                button(("decline", at), "Decline", Kind::Ghost, false, None, colours, act(on, Act::Decline(id)))
                                    .aria_label(format!("Decline the request from {}", need.guest)),
                            ],
                            NeedKind::Untold => Vec::new(),
                        };
                        div()
                            .id(("need", at))
                            .role(Role::ListItem)
                            .aria_label(format!("{}. {}", need.title, need.line))
                            .flex()
                            .items_center()
                            .gap(px(12.))
                            .py(px(10.))
                            .when(at > 0, |this| this.border_t_1().border_color(rgb(colours.border)))
                            .when(need.kind == NeedKind::Untold, |this| this.child(icon(WARNING, 14., colours.muted_foreground)))
                            .child(div().flex_1().min_w_0().child(need.title.clone()).child(muted(need.line.clone(), 12., colours)))
                            .children(buttons.into_iter().map(|b| b.when(need.busy, |this| this.opacity(0.5))))
                    })),
            )
            .children(day.more.clone().map(|more| div().flex().child(button("see-all", more, Kind::Ghost, false, None, colours, act(on, Act::SeeAll)))))
    });

    let later = (!day.later.is_empty()).then(|| {
        section("Later").w(px(240.)).flex_shrink_0().child(div().id("later").role(Role::List).aria_label("Later").children(day.later.iter().enumerate().map(
            |(at, row)| {
                div()
                    .id(("later", at))
                    .role(Role::ListItem)
                    .aria_label(format!("{}, {}, {}", row.time, row.name, row.line))
                    .flex()
                    .gap(px(12.))
                    .py(px(12.))
                    .border_t_1()
                    .border_color(rgb(colours.border))
                    .child(div().w(px(56.)).flex_shrink_0().child(muted(row.time.clone(), 12., colours)))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .when(row.waiting, |this| this.pl(px(8.)).border_l_2().border_dashed().border_color(rgb(colours.primary)))
                            .child(div().font_weight(FontWeight::MEDIUM).child(row.name.clone()))
                            .child(muted(row.line.clone(), 12., colours)),
                    )
            },
        )))
    });

    div().w_full().max_w(px(860.)).mx_auto().child(head).child(
        div().flex().items_start().gap(px(40.)).child(div().flex_1().min_w_0().flex().flex_col().gap(px(28.)).children(next).children(needs)).children(later),
    )
}

pub fn muted(text: SharedString, size: f32, colours: Palette) -> Div {
    div().text_size(px(size)).text_color(rgb(colours.muted_foreground)).child(text)
}

fn section(title: &'static str) -> Div {
    div().flex().flex_col().gap(px(8.)).child(div().text_size(px(16.)).font_weight(FontWeight::SEMIBOLD).child(title))
}

/// 9:35 on Wednesday 13 January 2027, the made-up morning.
#[cfg(any(test, feature = "pictures"))]
pub const NOW: i64 = 1_799_832_900_000;

/// The made-up day, as the server would send it.
#[cfg(any(test, feature = "pictures"))]
pub fn sample_reply() -> serde_json::Value {
    let at = |day: i64, hour: i64, minute: i64| NOW + (day - 13) * 86_400_000 + ((hour - 9) * 60 + minute - 35) * 60_000;
    let booking = |id: &str, start: i64, guest: &str, title: &str, status: &str| {
        serde_json::json!({
            "id": id, "start_utc": start, "end_utc": start + 1_800_000, "status": status,
            "guest_name": guest, "event_title": title, "event_slug": title,
            "where": "Google Meet", "location": { "kind": "google_meet" }, "meet_url": "https://meet.example.com/made-up",
        })
    };
    let mut lee = booking("e", at(18, 9, 30), "Lee Demo", "Intro call", "confirmed");
    lee["email_delivery"] = "bounced".into();
    let mut robin = booking("a", at(13, 10, 0), "Robin Guest", "Design review", "confirmed");
    robin["answers"] = serde_json::json!([{ "question": "About", "answer": "Wants to look at the new checkout." }]);
    serde_json::json!({ "result": [
        robin,
        booking("b", at(13, 15, 30), "Kai Sample", "Intro call", "confirmed"),
        booking("c", at(14, 14, 0), "Noor Example", "Working session", "pending"),
        booking("d", at(15, 12, 0), "Ari Test", "Design review", "confirmed"),
        lee,
    ]})
}

#[cfg(any(test, feature = "pictures"))]
pub fn sample_owner() -> Profile {
    Profile { name: "Sam Host".into(), handle: "sam".into(), zone: Some(chrono_tz::UTC), hour12: false, emails: true }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ui::theme::{LIGHT, NIGHT};

    fn sample() -> State {
        state(&model::bookings(&sample_reply()).expect("a list"), &sample_owner(), Some("https://book.example.com/sam"), None, &HashSet::new(), NOW)
    }

    #[test]
    fn words_the_day_as_drawn() {
        let State::Ready(day) = sample() else { panic!("a day with bookings") };
        assert_eq!(day.date, "Wednesday 13 January");
        let next = day.next.expect("a next meeting");
        assert_eq!(next.when, "In 25 minutes");
        assert_eq!(next.headline, "Robin Guest, 10:00");
        assert_eq!(next.about, "Design review, Google Meet. Until 10:30.");
        assert_eq!(next.answer.as_deref(), Some("Wants to look at the new checkout."));
        let needs: Vec<_> = day.needs.iter().map(|n| (n.title.as_ref(), n.kind)).collect();
        assert_eq!(needs, [("Noor Example wants Working session", NeedKind::Approve), ("Lee Demo didn’t get the email", NeedKind::Untold),]);
        assert_eq!(day.later[0].line, "Intro call, today");
        assert!(day.later[1].waiting);
        assert_eq!(day.later[1].line, "Thursday 14 January, waiting for you");
    }

    #[test]
    fn colours_come_from_the_web_file() {
        assert_eq!(LIGHT.primary, 0x0003_6e74);
        assert_eq!(NIGHT.primary, 0x003f_b8bf);
        assert_eq!(LIGHT.mark, NIGHT.mark);
        // 13% of the accent on a card.
        assert_eq!(LIGHT.accent, 0x00db_e6e2);
    }
}
