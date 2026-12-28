// What the menu bar and notifications know about the owner's bookings. No window, network or clock here, so it can be
// tested on its own. Titles and names are other people's text: they are shown, never run or used as a path.

use crate::version::web_link;
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Mutex, PoisonError},
};

pub const MINUTE: i64 = 60_000;
/// How old the list may be before it's asked for again.
pub const EVERY: i64 = 5 * MINUTE;
/// Beyond this many at once (a computer back from a week away), one notification stands for them all.
const APART: usize = 3;

#[derive(Debug, Clone, PartialEq)]
pub struct Meeting {
    pub id: String,
    pub start: i64,
    pub end: i64,
    pub title: String,
    pub guest: String,
    /// Who it's with, in the menu bar: the guest, or how many for a group.
    pub who: String,
    /// Such as "on Google Meet", to follow the title.
    pub place: Option<String>,
    pub status: Status,
    /// The meeting's own web link, never any other kind of address.
    pub join: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Status {
    Confirmed,
    /// Waiting for the owner's yes.
    Asked,
    /// Cancelled by the guest, or by the server when the guest never confirmed.
    Cancelled,
    /// Cancelled or turned down by the owner, who needs no telling.
    ByOwner,
}

/// The bookings already known: id and start time. This is all that is kept on disk, so no names or titles are.
pub type Seen = BTreeMap<String, i64>;

#[derive(Debug, PartialEq)]
pub enum Change {
    New(Meeting),
    Moved(Meeting),
    Cancelled(Meeting),
}

impl Change {
    pub fn meeting(&self) -> &Meeting {
        let (Change::New(m) | Change::Moved(m) | Change::Cancelled(m)) = self;
        m
    }
}

/// The server's answer to `list_bookings`. Anything unexpected is an error and not an empty list, which would forget
/// every booking and announce them all again next time.
pub fn read(reply: &Value) -> Result<Vec<Meeting>, &'static str> {
    reply["result"].as_array().ok_or("no list in the reply")?.iter().map(|b| meeting(b).ok_or("a booking the app can't read")).collect()
}

fn meeting(b: &Value) -> Option<Meeting> {
    let status = match (b["status"].as_str()?, b["cancelled_by"].as_str()) {
        ("confirmed", _) => Status::Confirmed,
        ("pending", _) => Status::Asked,
        ("declined", _) | ("cancelled", Some("owner")) => Status::ByOwner,
        ("cancelled", _) => Status::Cancelled,
        _ => return None,
    };
    let guest = plain(b["guest_name"].as_str()?);
    Some(Meeting {
        id: b["id"].as_str()?.to_string(),
        start: b["start_utc"].as_i64()?,
        end: b["end_utc"].as_i64()?,
        title: plain(b["event_title"].as_str()?),
        who: b["group"]["guests"].as_u64().filter(|n| *n > 1).map_or_else(|| guest.clone(), |n| format!("{n} guests")),
        guest,
        place: place(&b["location"]),
        status,
        join: b["meet_url"].as_str().filter(|u| web_link(u)).map(str::to_string),
    })
}

/// Where it happens, never with a link or a phone number in it.
fn place(location: &Value) -> Option<String> {
    Some(match location["kind"].as_str()? {
        "google_meet" => "on Google Meet".into(),
        "zoom" => "on Zoom".into(),
        "teams" => "on Microsoft Teams".into(),
        "phone" => "by phone".into(),
        "link" => "on a video call".into(),
        "in_person" => format!("at {}", plain(location["address"].as_str()?)),
        _ => return None,
    })
}

/// The owner's booking page, on their own address when it's live, as the dashboard copies it.
pub fn link(server: &str, profile: &Value, own: &Value) -> Option<String> {
    let handle = profile["handle"].as_str().filter(|h| !h.is_empty())?;
    let site = own["url"].as_str().filter(|_| own["status"] == "live").unwrap_or(server);
    Some(format!("{site}/{handle}"))
}

/// One short line: no line breaks, no characters that turn the text around, at most 60 letters.
fn plain(text: &str) -> String {
    let clean: String = text
        .chars()
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .filter(|c| !c.is_control() && !matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        .collect();
    let clean = clean.trim();
    if clean.chars().count() <= 60 { clean.to_string() } else { clean.chars().take(59).chain(['…']).collect() }
}

/// The meeting for the menu bar: the one going on, until the one after it is ten minutes away.
pub fn next(list: &[Meeting], now: i64) -> Option<&Meeting> {
    let open = || list.iter().filter(|m| m.status == Status::Confirmed && m.end > now);
    open().filter(|m| m.start <= now + 10 * MINUTE).max_by_key(|m| m.start).or_else(|| open().min_by_key(|m| m.start))
}

/// Moves this app sent, as booking and new start, so it doesn't announce its own. Noted before sending, because a
/// look can run before the answer arrives. Approve and Decline are never announced anyway.
pub static OWN_MOVES: Mutex<BTreeSet<(String, i64)>> = Mutex::new(BTreeSet::new());

/// Drops the moves made here, each once.
pub fn not_own(changes: Vec<Change>) -> Vec<Change> {
    let mut own = OWN_MOVES.lock().unwrap_or_else(PoisonError::into_inner);
    changes.into_iter().filter(|c| !matches!(c, Change::Moved(m) if own.remove(&(m.id.clone(), m.start)))).collect()
}

/// What to tell the owner, and what is known from now on. The first list after signing in is only remembered.
pub fn changes(seen: Option<&Seen>, list: &[Meeting]) -> (Vec<Change>, Seen) {
    let mut out = Vec::new();
    let mut now_seen = Seen::new();
    for m in list {
        let live = matches!(m.status, Status::Confirmed | Status::Asked);
        if live {
            now_seen.insert(m.id.clone(), m.start);
        }
        let Some(seen) = seen else { continue };
        match seen.get(&m.id) {
            None if live => out.push(Change::New(m.clone())),
            Some(start) if live && *start != m.start => out.push(Change::Moved(m.clone())),
            Some(_) if m.status == Status::Cancelled => out.push(Change::Cancelled(m.clone())),
            _ => {}
        }
    }
    (out, now_seen)
}

/// The notifications for these changes, as title and text. `times` are their start times, written out; without them the guest is enough.
pub fn notices(changes: &[Change], times: &[String]) -> Vec<(String, String)> {
    if changes.len() > APART {
        return vec![(format!("{} bookings changed", changes.len()), "Open your bookings to see them.".into())];
    }
    changes
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let (what, m) = match c {
                Change::New(m) if m.status == Status::Asked => ("New request", m),
                Change::New(m) => ("New booking", m),
                Change::Moved(m) => ("Booking moved", m),
                Change::Cancelled(m) => ("Booking cancelled", m),
            };
            (format!("{what}, {}", m.title), times.get(i).map_or_else(|| m.guest.clone(), |t| format!("{}, {t}", m.guest)))
        })
        .collect()
}

/// Whether to ask again. By the wall clock, so a Mac that slept asks as soon as it wakes, and one whose
/// clock was set back doesn't wait for the old time to come round.
pub fn due(last: Option<i64>, now: i64, every: i64) -> bool {
    last.is_none_or(|t| !(t..t + every).contains(&now))
}

/// The known bookings from disk, if they are this server's. A damaged file reads as none, so nothing is announced twice.
pub fn load(file: &str, server: &str) -> Option<Seen> {
    let v: Value = serde_json::from_str(file).ok()?;
    if v["server"] != server {
        return None;
    }
    v["seen"].as_object()?.iter().map(|(id, start)| Some((id.clone(), start.as_i64()?))).collect()
}

pub fn save(server: &str, seen: &Seen) -> String {
    serde_json::json!({ "server": server, "seen": seen }).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const NOW: i64 = 1_800_000_000_000;

    fn row(id: &str, minutes: i64, status: &str) -> Value {
        json!({ "id": id, "start_utc": NOW + minutes * MINUTE, "end_utc": NOW + (minutes + 30) * MINUTE, "event_title": "Intro",
            "guest_name": "Sam", "status": status, "cancelled_by": null, "meet_url": "https://meet.example/a" })
    }
    fn list(rows: Vec<Value>) -> Vec<Meeting> {
        read(&json!({ "result": Value::Array(rows) })).unwrap()
    }
    fn told(seen: &Seen, rows: Vec<Value>) -> Vec<String> {
        notices(&changes(Some(seen), &list(rows)).0, &[]).into_iter().map(|(t, _)| t).collect()
    }

    #[test]
    fn a_reply_it_cannot_read_is_an_error_and_not_an_empty_list() {
        assert!(read(&json!({ "error": "Something went wrong" })).is_err());
        assert!(read(&json!({ "result": [row("a", 5, "confirmed"), { "id": "b" }] })).is_err());
        assert!(read(&json!({ "result": [row("a", 5, "something new")] })).is_err());
        assert_eq!(read(&json!({ "result": [] })), Ok(vec![]));
    }

    #[test]
    fn join_links_are_web_links_only() {
        for (url, ok) in [
            ("https://zoom.us/j/1?pwd=a", true),
            ("http://room.example", false),
            ("file:///etc/passwd", false),
            ("javascript:alert(1)", false),
            ("zoommtg://x", false),
        ] {
            let mut b = row("a", 5, "confirmed");
            b["meet_url"] = url.into();
            assert_eq!(list(vec![b])[0].join.is_some(), ok, "{url}");
        }
    }

    #[test]
    fn says_who_and_where_without_links_or_numbers() {
        let at = |location: Value, guests: u64| {
            let mut b = row("a", 5, "confirmed");
            b["location"] = location;
            b["group"] = json!({ "guests": guests });
            let m = list(vec![b]).remove(0);
            (m.who, m.place.unwrap_or_default())
        };
        assert_eq!(at(json!({ "kind": "zoom", "join_url": "https://zoom.us/j/1" }), 1), ("Sam".into(), "on Zoom".into()));
        assert_eq!(at(json!({ "kind": "in_person", "address": "Sam's studio" }), 3), ("3 guests".into(), "at Sam's studio".into()));
        assert_eq!(at(json!({ "kind": "phone", "caller": "owner", "guest_phone": "+44 1" }), 0).1, "by phone");
        assert_eq!(at(Value::Null, 0).1, "");
    }

    #[test]
    fn the_link_uses_the_owners_own_address_only_while_it_is_live() {
        let me = json!({ "handle": "ada" });
        let own = |status: &str| json!({ "status": status, "url": "https://meet.ada.example" });
        assert_eq!(link("https://book.example", &me, &own("live")).as_deref(), Some("https://meet.ada.example/ada"));
        assert_eq!(link("https://book.example", &me, &own("waiting")).as_deref(), Some("https://book.example/ada"));
        assert_eq!(link("https://book.example", &me, &Value::Null).as_deref(), Some("https://book.example/ada"));
        assert_eq!(link("https://book.example", &Value::Null, &Value::Null), None);
    }

    #[test]
    fn names_are_one_short_line() {
        let mut b = row("a", 5, "confirmed");
        b["guest_name"] = "  Sam\nLee\u{202e}\u{7} ".into();
        b["event_title"] = "é".repeat(80).into();
        let m = &list(vec![b])[0];
        assert_eq!(m.guest, "Sam Lee");
        assert_eq!(m.title.chars().count(), 60);
        assert!(m.title.ends_with('…'));
    }

    #[test]
    fn next_is_the_one_going_on_until_the_one_after_is_near() {
        let id = |rows: Vec<Value>| next(&list(rows), NOW).map(|m| m.id.clone());
        assert_eq!(id(vec![]), None);
        assert_eq!(id(vec![row("later", 90, "confirmed"), row("soon", 40, "confirmed")]).as_deref(), Some("soon"));
        assert_eq!(id(vec![row("on", -20, "confirmed"), row("after", 11, "confirmed")]).as_deref(), Some("on"));
        assert_eq!(id(vec![row("on", -20, "confirmed"), row("after", 10, "confirmed")]).as_deref(), Some("after"));
        assert_eq!(id(vec![row("over", -30, "confirmed")]), None, "ended this moment");
        assert_eq!(id(vec![row("asked", 5, "pending"), row("gone", 5, "cancelled")]), None);
    }

    #[test]
    fn the_first_list_after_signing_in_is_only_remembered() {
        let (out, seen) = changes(None, &list(vec![row("a", 5, "confirmed"), row("gone", 5, "cancelled")]));
        assert_eq!(out, vec![]);
        assert_eq!(seen, Seen::from([("a".into(), NOW + 5 * MINUTE)]));
        assert_eq!(told(&Seen::new(), vec![row("a", 5, "confirmed")]), ["New booking, Intro"], "an empty calendar's first booking is told");
    }

    #[test]
    fn tells_of_new_moved_and_cancelled_once() {
        let (_, seen) = changes(None, &list(vec![row("moves", 60, "confirmed"), row("goes", 70, "confirmed"), row("stays", 80, "pending")]));
        let after = vec![row("moves", 65, "confirmed"), row("goes", 70, "cancelled"), row("stays", 80, "confirmed"), row("asks", 90, "pending")];
        assert_eq!(told(&seen, after.clone()), ["Booking moved, Intro", "Booking cancelled, Intro", "New request, Intro"]);
        let (_, seen) = changes(Some(&seen), &list(after.clone()));
        assert_eq!(told(&seen, after), Vec::<String>::new());
    }

    #[test]
    fn stays_quiet_about_what_the_owner_did_and_what_is_over() {
        let (_, seen) = changes(None, &list(vec![row("a", 60, "confirmed"), row("b", 60, "pending"), row("over", -40, "confirmed")]));
        let mut mine = row("a", 60, "cancelled");
        mine["cancelled_by"] = "owner".into();
        // "over" has left the list because it ended, and "never" was made and cancelled between two looks.
        assert_eq!(told(&seen, vec![mine, row("b", 60, "declined"), row("never", 60, "cancelled")]), Vec::<String>::new());
    }

    #[test]
    fn many_changes_make_one_notification() {
        let rows = |n: i64| (0..n).map(|i| row(&i.to_string(), 60 + i, "confirmed")).collect();
        assert_eq!(told(&Seen::new(), rows(3)).len(), 3);
        assert_eq!(told(&Seen::new(), rows(4)), ["4 bookings changed"]);
        let one = notices(&changes(Some(&Seen::new()), &list(rows(1))).0, &["Friday at 10:00".into()]);
        assert_eq!(one, [("New booking, Intro".to_string(), "Sam, Friday at 10:00".to_string())]);
    }

    #[test]
    fn asks_again_every_five_minutes_and_after_sleep() {
        assert!(due(None, NOW, EVERY));
        assert!(!due(Some(NOW), NOW + EVERY - 1, EVERY));
        assert!(due(Some(NOW), NOW + EVERY, EVERY));
        assert!(due(Some(NOW), NOW - 1, EVERY), "the clock was set back");
    }

    #[test]
    fn keeps_only_ids_and_times_for_one_server() {
        let (_, seen) = changes(None, &list(vec![row("a", 5, "confirmed")]));
        let file = save("https://book.example", &seen);
        assert!(!file.contains("Sam") && !file.contains("Intro"));
        assert_eq!(load(&file, "https://book.example"), Some(seen));
        assert_eq!(load(&file, "https://other.example"), None);
        for bad in ["", "{", "{}", r#"{"server":"https://book.example","seen":{"a":"x"}}"#] {
            assert_eq!(load(bad, "https://book.example"), None, "{bad}");
        }
    }
}
