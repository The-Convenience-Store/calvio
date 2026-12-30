// What Today shows, read from the server's replies. No window, network or clock here. The choices are those of
// apps/web/bookings/Home.tsx; the words are the screen's. Names and titles are other people's text.

use crate::version::web_link;
use chrono::{DateTime, Local, TimeZone, Utc};
use chrono_tz::Tz;
use serde_json::Value;
use std::collections::HashSet;

/// Rows under "Later".
const LATER: usize = 6;

#[derive(Debug, Clone, PartialEq)]
pub struct Profile {
    pub name: String,
    pub handle: String,
    /// The owner's timezone. None: this Mac's.
    pub zone: Option<Tz>,
    pub hour12: bool,
    /// The server writes to guests itself.
    pub emails: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Status {
    Confirmed,
    Pending,
    /// Cancelled, declined or one this version doesn't know. Today leaves it out.
    Other,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Booking {
    pub id: String,
    pub start: i64,
    pub end: i64,
    pub status: Status,
    pub guest: String,
    pub title: String,
    pub slug: String,
    /// The first thing the guest wrote when booking.
    pub answer: Option<String>,
    /// Where it happens, in the server's words.
    pub place: Option<String>,
    /// The meeting's own web link, never any other kind of address.
    pub join: Option<String>,
    /// How many share the time, for a group session or a poll.
    pub group: Option<u64>,
    /// False for a teammate's booking, which is theirs to answer.
    pub mine: bool,
    /// Whether the guest said they're coming. None when not asked, for a group, or when `untold`.
    pub coming: Option<bool>,
    /// The email telling the guest this time didn't arrive. False for a group.
    pub untold: bool,
    /// It's in a calendar that sends the guest its own notice.
    pub calendar: bool,
}

impl Booking {
    /// Whether the guest hears about a change, by the web's rule.
    pub fn told(&self, me: &Profile) -> bool {
        me.emails || self.calendar
    }
    /// The guest, or None for a group of several: the screen then says how many.
    pub fn one_guest(&self) -> Option<&str> {
        match self.group {
            Some(n) if n > 1 => None,
            _ => Some(&self.guest),
        }
    }
    pub fn waits_for_me(&self) -> bool {
        self.status == Status::Pending && self.mine
    }
}

/// The answer to `get_profile`.
pub fn profile(reply: &Value) -> Result<Profile, &'static str> {
    let p = reply["result"].as_object().ok_or("no profile in the reply")?;
    let text = |key: &str| clean(p.get(key).and_then(Value::as_str).unwrap_or_default());
    Ok(Profile {
        name: text("name"),
        handle: text("handle"),
        zone: p.get("timezone").and_then(Value::as_str).and_then(|z| z.parse().ok()),
        hour12: p.get("time_format").and_then(Value::as_str) != Some("24h"),
        emails: p.get("emails").and_then(Value::as_str) == Some("on"),
    })
}

/// The answer to `list_bookings`. No list is an error, so a failed call never looks like an empty calendar.
/// A row without an id or its times can't be shown and is left out.
pub fn bookings(reply: &Value) -> Result<Vec<Booking>, &'static str> {
    Ok(reply["result"].as_array().ok_or("no list in the reply")?.iter().filter_map(booking).collect())
}

pub(crate) fn booking(b: &Value) -> Option<Booking> {
    let text = |key: &str| clean(b[key].as_str().unwrap_or_default());
    let group = b["group"].as_object().map(|g| g.get("guests").and_then(Value::as_u64).unwrap_or(1));
    let untold = group.is_none() && email_failed(b);
    Some(Booking {
        id: b["id"].as_str()?.to_string(),
        start: b["start_utc"].as_i64()?,
        end: b["end_utc"].as_i64()?,
        status: match b["status"].as_str() {
            Some("confirmed") => Status::Confirmed,
            Some("pending") => Status::Pending,
            _ => Status::Other,
        },
        guest: text("guest_name"),
        title: text("event_title"),
        slug: text("event_slug"),
        answer: b["answers"].as_array().and_then(|all| all.iter().map(|a| clean(a["answer"].as_str().unwrap_or_default())).find(|a| !a.is_empty())),
        place: Some(text("where")).filter(|s| !s.is_empty()),
        join: b["meet_url"].as_str().filter(|u| web_link(u)).map(str::to_string),
        group,
        mine: b["host"]["you"] != false,
        coming: b["attendance"].as_str().filter(|_| group.is_none() && !untold).map(|a| a == "coming"),
        untold,
        calendar: b["calendar_event_id"].as_str().is_some_and(|id| !id.is_empty() && !id.starts_with("caldav:")),
    })
}

/// The email telling the guest this time didn't arrive, and they haven't said they're coming.
pub(crate) fn email_failed(b: &Value) -> bool {
    b["attendance"] != "coming" && matches!(b["email_delivery"].as_str(), Some("bounced" | "blocked" | "failed"))
}

/// One line, with nothing in it that turns the text around. The screen wraps or cuts it.
pub(crate) fn clean(text: &str) -> String {
    cut(text, 300)
}

/// `clean` for text that keeps its lines: answers, reasons and notes.
pub(crate) fn clean_lines(text: &str) -> String {
    text.lines().take(1_000).map(|line| cut(line, 20_000)).collect::<Vec<_>>().join("\n").trim().to_string()
}

fn cut(text: &str, most: usize) -> String {
    text.chars()
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .filter(|c| !c.is_control() && !matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        .take(most)
        .collect::<String>()
        .trim()
        .to_string()
}

#[derive(Debug, Default)]
pub struct Today<'a> {
    /// The next confirmed meeting, or the one going on.
    pub next: Option<&'a Booking>,
    /// Every request waiting for the owner. The screen shows three and counts the rest.
    pub waiting: Vec<&'a Booking>,
    pub later: Vec<&'a Booking>,
}

impl Today<'_> {
    /// Nothing coming up and nothing to answer: "Your link is live."
    pub fn quiet(&self) -> bool {
        self.next.is_none() && self.waiting.is_empty() && self.later.is_empty()
    }
}

/// `list` is in start order, as the server sends it.
pub fn today(list: &[Booking], now: i64) -> Today<'_> {
    let mut seen = HashSet::new(); // a group session is one row, however many guests share it
    let ahead: Vec<&Booking> =
        list.iter().filter(|b| b.end > now && b.status != Status::Other && (b.group.is_none() || seen.insert((b.slug.as_str(), b.start)))).collect();
    let next = ahead.iter().copied().find(|b| b.status == Status::Confirmed);
    Today {
        next,
        waiting: list.iter().filter(|b| b.waits_for_me()).collect(),
        later: ahead.into_iter().filter(|b| next.is_none_or(|n| !std::ptr::eq(n, *b))).take(LATER).collect(),
    }
}

/// The line above the next meeting.
#[derive(Debug, PartialEq)]
pub enum When {
    Now,
    /// Minutes, 1 to 59.
    In(i64),
    Today,
    /// Another day, written out.
    On(String),
}

pub fn when(b: &Booking, now: i64, me: &Profile) -> When {
    let mins = (b.start - now + 59_999).div_euclid(60_000);
    match mins {
        ..=0 => When::Now,
        1..60 => When::In(mins),
        _ if day(now, me) == day(b.start, me) && b.start - now < 48 * 3_600_000 => When::Today,
        _ => When::On(day(b.start, me)),
    }
}

/// Such as "3:05 PM", or "15:05".
pub fn time(ms: i64, me: &Profile) -> String {
    written(ms, me.zone, if me.hour12 { "%-I:%M %p" } else { "%H:%M" })
}

/// Such as "Monday 28 December", as drawn.
// shortcut: English dates, whatever the Mac's region says. Change with the app's languages.
pub fn day(ms: i64, me: &Profile) -> String {
    written(ms, me.zone, "%A %-d %B")
}

pub(crate) fn written(ms: i64, zone: Option<Tz>, format: &str) -> String {
    let Some(at) = DateTime::<Utc>::from_timestamp_millis(ms) else { return String::new() };
    let at = at.naive_utc();
    match zone {
        Some(z) => z.from_utc_datetime(&at).format(format).to_string(),
        None => Local.from_utc_datetime(&at).format(format).to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const MIN: i64 = 60_000;

    fn at(text: &str) -> i64 {
        DateTime::parse_from_rfc3339(text).unwrap().timestamp_millis()
    }
    fn me(zone: &str) -> Profile {
        profile(&json!({ "result": { "name": "Ava", "handle": "ava", "timezone": zone, "time_format": "24h" } })).unwrap()
    }
    fn row(id: &str, start: i64, status: &str) -> Value {
        json!({ "id": id, "start_utc": start, "end_utc": start + 30 * MIN, "status": status, "guest_name": "Sam",
            "event_title": "Intro", "event_slug": "intro" })
    }
    fn list(rows: Vec<Value>) -> Vec<Booking> {
        bookings(&json!({ "result": rows })).unwrap()
    }
    fn ids(rows: &[&Booking]) -> Vec<String> {
        rows.iter().map(|b| b.id.clone()).collect()
    }

    #[test]
    fn the_first_answer_with_words_in_it_is_kept() {
        let b = booking(&serde_json::json!({
            "id": "a", "start_utc": 1, "end_utc": 2,
            "answers": [{"question": "Phone", "answer": " "}, {"question": "Why", "answer": "A\nchat"}],
        }));
        assert_eq!(b.and_then(|b| b.answer).as_deref(), Some("A chat"));
    }

    #[test]
    fn a_guest_is_told_by_email_or_by_their_calendar() {
        let emails = |on: &str| profile(&json!({ "result": { "emails": on } })).unwrap();
        let held = |id: &str| {
            let mut b = row("a", 0, "pending");
            b["calendar_event_id"] = id.into();
            list(vec![b]).remove(0)
        };
        assert!(held("").told(&emails("on")));
        assert!(held("abc123").told(&emails("off")));
        for id in ["", "caldav:abc"] {
            assert!(!held(id).told(&emails("off")), "{id}");
        }
    }

    #[test]
    fn a_failed_reply_is_not_an_empty_calendar_and_odd_rows_dont_stop_it() {
        assert!(bookings(&json!({ "error": "Sign in again" })).is_err());
        assert!(profile(&Value::Null).is_err());
        let odd = list(vec![json!(7), json!({ "id": "no times" }), json!({ "id": "bare", "start_utc": 1, "end_utc": 2 })]);
        assert_eq!(odd.len(), 1);
        assert_eq!((odd[0].status, odd[0].guest.as_str(), odd[0].mine, odd[0].coming), (Status::Other, "", true, None));
        assert_eq!(profile(&json!({ "result": { "timezone": "Nowhere/Here" } })).unwrap().zone, None);
    }

    #[test]
    fn names_are_one_line_and_links_are_web_links() {
        let mut b = row("a", 0, "confirmed");
        b["guest_name"] = " Sam\nLee\u{202e} ".into();
        b["meet_url"] = "file:///etc/passwd".into();
        let b = &list(vec![b])[0];
        assert_eq!((b.guest.as_str(), b.join.as_deref()), ("Sam Lee", None));
    }

    #[test]
    fn nothing_coming_is_quiet_and_an_ended_one_is_gone() {
        let now = at("2027-01-04T12:00:00Z");
        assert!(today(&[], now).quiet());
        assert!(today(&list(vec![row("over", now - 30 * MIN, "confirmed"), row("no", now + MIN, "cancelled")]), now).quiet());
    }

    #[test]
    fn one_running_now_is_next_until_it_ends() {
        let now = at("2027-01-04T12:00:00Z");
        let l = list(vec![row("on", now - 29 * MIN, "confirmed"), row("after", now + 60 * MIN, "confirmed")]);
        let t = today(&l, now);
        assert_eq!(t.next.unwrap().id, "on");
        assert_eq!(ids(&t.later), ["after"]);
        assert_eq!(when(t.next.unwrap(), now, &me("UTC")), When::Now);
    }

    #[test]
    fn midnight_in_the_owners_zone() {
        // 23:50 in Kolkata.
        let now = at("2027-01-04T18:20:00Z");
        let m = me("Asia/Kolkata");
        let one = |start| when(&list(vec![row("a", start, "confirmed")])[0], now, &m);
        assert_eq!(one(now + 20 * MIN), When::In(20));
        assert_eq!(one(now + 20 * MIN - 1), When::In(20), "a part of a minute rounds up");
        assert_eq!(one(now + 70 * MIN), When::On("Tuesday 5 January".into()));
        assert_eq!(one(now - 12 * 60 * MIN), When::Now);
        assert_eq!(when(&list(vec![row("a", now, "confirmed")])[0], now - 3 * 60 * MIN, &m), When::Today);
    }

    #[test]
    fn a_clock_change_moves_the_written_time() {
        // Britain springs forward at 01:00 UTC on 28 March 2027.
        let m = me("Europe/London");
        assert_eq!(time(at("2027-03-28T00:59:00Z"), &m), "00:59");
        assert_eq!(time(at("2027-03-28T01:00:00Z"), &m), "02:00");
        let twelve = Profile { hour12: true, ..m };
        assert_eq!(time(at("2027-03-28T14:05:00Z"), &twelve), "3:05 PM");
    }

    #[test]
    fn empty_days_between_are_skipped_and_later_stops_at_six() {
        let now = at("2027-01-04T12:00:00Z");
        let l = list((1..=9).map(|d| row(&d.to_string(), now + d * 72 * 60 * MIN, "confirmed")).collect());
        let t = today(&l, now);
        assert_eq!(t.next.unwrap().id, "1");
        assert_eq!(ids(&t.later), ["2", "3", "4", "5", "6", "7"]);
        assert_eq!(when(t.next.unwrap(), now, &me("UTC")), When::On("Thursday 7 January".into()));
    }

    #[test]
    fn a_request_is_never_next_and_a_teammates_is_not_mine_to_answer() {
        let now = at("2027-01-04T12:00:00Z");
        let mut theirs = row("theirs", now + 20 * MIN, "pending");
        theirs["host"] = json!({ "name": "Bo", "you": false });
        let l = list(vec![row("asks", now + 10 * MIN, "pending"), theirs, row("yes", now + 30 * MIN, "confirmed")]);
        let t = today(&l, now);
        assert_eq!(t.next.unwrap().id, "yes");
        assert_eq!(ids(&t.waiting), ["asks"]);
        assert_eq!(ids(&t.later), ["asks", "theirs"]);
        let alone = list(vec![row("asks", now + MIN, "pending")]);
        assert!(!today(&alone, now).quiet() && today(&alone, now).next.is_none());
    }

    #[test]
    fn a_group_session_is_one_row() {
        let now = at("2027-01-04T12:00:00Z");
        let shared = |id: &str| {
            let mut b = row(id, now + MIN, "confirmed");
            b["group"] = json!({ "places": 5, "guests": 2 });
            b["attendance"] = "waiting".into();
            b["email_delivery"] = "bounced".into();
            b
        };
        let l = list(vec![shared("a"), shared("b")]);
        let t = today(&l, now);
        assert!(t.later.is_empty());
        let next = t.next.unwrap();
        assert_eq!((next.group, next.one_guest(), next.coming, next.untold), (Some(2), None, None, false));
    }

    #[test]
    fn says_coming_or_not_unless_the_email_never_arrived() {
        let read = |attendance: &str, delivery: &str| {
            let mut b = row("a", 0, "confirmed");
            b["attendance"] = attendance.into();
            b["email_delivery"] = delivery.into();
            let b = list(vec![b]).remove(0);
            (b.coming, b.untold)
        };
        assert_eq!(read("coming", "bounced"), (Some(true), false));
        assert_eq!(read("waiting", "delivered"), (Some(false), false));
        assert_eq!(read("waiting", "failed"), (None, true));
    }
}
