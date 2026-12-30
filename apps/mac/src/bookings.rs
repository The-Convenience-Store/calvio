// What the Bookings screen shows, with the tool and the choices of apps/web/bookings/Bookings.tsx. `view` draws it.
// The reads block, so the screen calls them off the main thread. Names, answers and reasons are guests' own words.

use crate::model::{self, Booking, Profile, Status, clean, clean_lines};
use crate::server::{Fail, Session, call};
use serde_json::{Value, json};

mod view;
pub use view::{BUILT, View};

/// The server's page size for past bookings.
const PAGE: usize = 50;

/// One booking, with what this screen shows beyond Today.
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    /// `coming` and `untold` in here follow Today's rules. This screen uses `attendance` and `email_failed`.
    pub booking: Booking,
    /// None for a guest who gave only a phone number.
    pub email: Option<String>,
    /// Some(true): said they're coming. Some(false): asked, not answered. None: not asked.
    pub attendance: Option<bool>,
    pub email_failed: bool,
    /// How the guest's email and text fared, in the web's words.
    pub email_note: Option<&'static str>,
    pub text_note: Option<&'static str>,
    /// When it's cancelled unless the guest confirms.
    pub release_at: Option<i64>,
    pub no_show: bool,
    /// Question and answer.
    pub answers: Vec<(String, String)>,
    pub form: Option<String>,
    /// The repeat it belongs to, and its place in it, "2 of 5".
    pub series: Option<(String, u64, u64)>,
    /// The places of a group session. None for one booked from a poll.
    pub places: Option<u64>,
    /// Who holds a team's booking, such as "Design, hosted by you and Bo".
    pub hosted_by: Option<String>,
    /// False for a team's booking the owner may only look at.
    pub can_change: bool,
    /// For a cancelled or declined one, how it ended.
    pub ended: Option<String>,
    pub reason: Option<String>,
}

impl Entry {
    /// The web offers no Join until the request is approved.
    pub fn join(&self) -> Option<&str> {
        self.booking.join.as_deref().filter(|_| self.booking.status != Status::Pending)
    }
}

/// The Upcoming and Cancelled tabs, each in start order as the server sends them.
#[derive(Debug, Default)]
pub struct Lists {
    pub upcoming: Vec<Entry>,
    pub cancelled: Vec<Entry>,
}

impl Lists {
    /// The number beside Bookings in the sidebar.
    #[allow(dead_code, reason = "not on the screen yet")]
    pub fn waiting_for_me(&self) -> usize {
        self.upcoming.iter().filter(|e| e.booking.waits_for_me()).count()
    }

    /// "Only show the N guests yet to confirm".
    #[allow(dead_code, reason = "not on the screen yet")]
    pub fn unconfirmed(&self) -> Vec<&Entry> {
        self.upcoming.iter().filter(|e| e.attendance == Some(false)).collect()
    }

    /// How many of the same repeat come after this one, for the cancel dialog.
    pub fn after_in_series(&self, of: &Entry) -> usize {
        let Some((id, ..)) = &of.series else { return 0 };
        self.upcoming.iter().filter(|e| e.booking.start > of.booking.start && e.series.as_ref().is_some_and(|s| &s.0 == id)).count()
    }
}

/// Past meetings, newest first, as far as they've been asked for.
#[derive(Debug, Default, Clone)]
pub struct Past {
    pub list: Vec<Entry>,
    /// "Show older".
    pub more: bool,
    /// Rows the server has sent, which is where the next page starts.
    sent: usize,
}

impl Past {
    fn add(&mut self, reply: &Value) -> Result<(), Fail> {
        let rows = reply["result"].as_array().ok_or(Fail::Away)?.len();
        self.list.extend(entries(reply)?);
        self.sent += rows;
        self.more = rows == PAGE;
        Ok(())
    }

    /// The first page, or the one after what's here. A failed read changes nothing.
    pub fn read_more(&mut self, session: &Session) -> Result<(), Fail> {
        self.add(&call(session, "list_bookings", &json!({ "past": true, "offset": self.sent }))?)
    }
}

/// Upcoming and cancelled.
// shortcut: the owner's own list only. Add `team_id` when the screen gets the web's "Whose bookings" picker.
pub fn read(session: &Session) -> Result<Lists, Fail> {
    lists(&call(session, "list_bookings", &json!({ "include_cancelled": true }))?)
}

fn lists(reply: &Value) -> Result<Lists, Fail> {
    let (cancelled, upcoming) = entries(reply)?.into_iter().partition(|e| e.booking.status == Status::Other);
    Ok(Lists { upcoming, cancelled })
}

/// No list is an error, so a failed call never looks like an empty calendar.
fn entries(reply: &Value) -> Result<Vec<Entry>, Fail> {
    Ok(reply["result"].as_array().ok_or(Fail::Away)?.iter().filter_map(entry).collect())
}

fn entry(b: &Value) -> Option<Entry> {
    let booking = model::booking(b)?;
    let some = |v: &Value| v.as_str().map(clean).filter(|s| !s.is_empty());
    let team = some(&b["team"]);
    let hosted_by = team.as_ref().map(|team| {
        let mut who = vec![if booking.mine { "you".into() } else { some(&b["host"]["name"]).unwrap_or_default() }];
        who.extend(b["also_hosting"].as_array().into_iter().flatten().filter_map(some));
        format!("{team}, hosted by {}", names(&who))
    });
    let ended = match (b["status"].as_str(), b["cancelled_by"].as_str()) {
        (Some("declined"), _) => Some("Declined".into()),
        (Some("cancelled"), Some("unconfirmed")) => Some(format!("Cancelled because {} didn't confirm", booking.guest)),
        (Some("cancelled"), Some("guest")) => Some(format!("Cancelled by {}", booking.guest)),
        (Some("cancelled"), _) if team.is_some() => Some("Cancelled by your team".into()),
        (Some("cancelled"), _) => Some("Cancelled by you".into()),
        _ => None,
    };
    let answers = b["answers"].as_array().into_iter().flatten();
    Some(Entry {
        email: some(&b["guest_email"]),
        attendance: match b["attendance"].as_str() {
            Some("coming") => Some(true),
            Some("waiting") => Some(false),
            _ => None,
        },
        email_failed: model::email_failed(b),
        email_note: match b["email_delivery"].as_str() {
            Some("delivered") => Some("Email delivered"),
            Some("delayed") => Some("Email delayed"),
            Some("complained") => Some("Email marked as spam"),
            _ => None,
        },
        text_note: match b["text_reminder"].as_str() {
            Some("sent") => Some("Text sent"),
            Some("delivered") => Some("Text delivered"),
            Some("failed") => Some("Text not delivered"),
            _ => None,
        },
        release_at: b["release_at"].as_i64(),
        no_show: b["no_show_at"].as_i64().is_some(),
        answers: answers.map(|a| (some(&a["question"]).unwrap_or_default(), clean_lines(a["answer"].as_str().unwrap_or_default()))).collect(),
        form: some(&b["form"]),
        series: b["series"]["id"].as_str().map(|id| (id.to_string(), b["series"]["number"].as_u64().unwrap_or(1), b["series"]["of"].as_u64().unwrap_or(1))),
        places: b["group"]["places"].as_u64(),
        hosted_by,
        can_change: b["host"].is_null() || b["can_change"] == true,
        ended,
        reason: b["cancel_reason"].as_str().map(clean_lines).filter(|s| !s.is_empty()),
        booking,
    })
}

/// "you", "you and Bo", "you, Bo and Cy".
fn names(who: &[String]) -> String {
    match who {
        [rest @ .., last] if !rest.is_empty() => format!("{} and {last}", rest.join(", ")),
        _ => who.concat(),
    }
}

/// Neighbours on the same day of the owner's timezone, each with its heading. The list is already in time order.
pub fn by_day<'a>(list: impl IntoIterator<Item = &'a Entry>, me: &Profile) -> Vec<(String, Vec<&'a Entry>)> {
    let mut days: Vec<(String, String, Vec<&Entry>)> = Vec::new();
    for e in list {
        let date = model::written(e.booking.start, me.zone, "%Y-%m-%d");
        match days.last_mut() {
            Some(day) if day.0 == date => day.2.push(e),
            _ => days.push((date, model::day(e.booking.start, me), vec![e])),
        }
    }
    days.into_iter().map(|(_, heading, list)| (heading, list)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: i64 = 86_400_000;

    fn row(id: &str, start: i64, status: &str, more: Value) -> Value {
        let mut row = json!({ "id": id, "start_utc": start, "end_utc": start + 1, "status": status, "guest_name": "Ada", "guest_email": "ada@example.com", "event_title": "Intro", "event_slug": "intro" });
        let Value::Object(more) = more else { panic!("an object") };
        row.as_object_mut().unwrap().extend(more);
        row
    }

    fn made_up() -> Lists {
        lists(&json!({ "result": [
            row("group", 0, "confirmed", json!({ "group": { "places": 5, "guests": 2 }, "email_delivery": "bounced", "attendance": "waiting" })),
            row("repeat", 1, "confirmed", json!({ "series": { "id": "s", "number": 1, "of": 2 } })),
            row("team", DAY, "pending", json!({ "team": "Design", "host": { "name": "Bo", "you": false }, "also_hosting": ["Cy"], "can_change": false })),
            row("phone", DAY + 1, "confirmed", json!({ "guest_email": "", "meet_url": "https://meet.example.com/x", "answers": [{ "question": "Why?", "answer": "One\nTwo" }] })),
            row("next", 2 * DAY, "confirmed", json!({ "series": { "id": "s", "number": 2, "of": 2 } })),
            row("gone", 3 * DAY, "cancelled", json!({ "cancelled_by": "guest", "cancel_reason": "Ill" })),
            row("no", 3 * DAY, "declined", json!({})),
        ] }))
        .unwrap()
    }

    #[test]
    fn each_kind_of_booking_reads_as_the_web_shows_it() {
        let all = made_up();
        let [group, repeat, team, phone, _] = &all.upcoming[..] else { panic!("five upcoming") };
        assert_eq!((group.places, group.booking.group, group.email_failed, group.attendance), (Some(5), Some(2), true, Some(false)));
        assert_eq!(all.unconfirmed(), [group]);
        assert_eq!((all.after_in_series(repeat), all.after_in_series(group)), (1, 0));
        assert_eq!(team.hosted_by.as_deref(), Some("Design, hosted by Bo and Cy"));
        assert_eq!((team.can_change, all.waiting_for_me()), (false, 0));
        assert_eq!((phone.email.as_deref(), phone.can_change), (None, true));
        assert_eq!((phone.join(), phone.answers[0].1.as_str()), (Some("https://meet.example.com/x"), "One\nTwo"));
        let ended: Vec<_> = all.cancelled.iter().map(|e| (e.ended.as_deref(), e.reason.as_deref())).collect();
        assert_eq!(ended, [(Some("Cancelled by Ada"), Some("Ill")), (Some("Declined"), None)]);
    }

    #[test]
    fn days_are_the_owners() {
        let all = made_up();
        let me = Profile { name: String::new(), handle: String::new(), zone: Some(chrono_tz::UTC), hour12: false, emails: true };
        let days: Vec<_> = by_day(&all.upcoming, &me).into_iter().map(|(heading, list)| (heading, list.len())).collect();
        assert_eq!(days, [("Thursday 1 January".into(), 2), ("Friday 2 January".into(), 2), ("Saturday 3 January".into(), 1)]);
    }

    #[test]
    fn past_pages_start_where_the_last_one_ended() {
        let page = |n: usize| json!({ "result": (0..n).map(|i| row(&i.to_string(), 0, "confirmed", json!({}))).collect::<Vec<_>>() });
        let mut past = Past::default();
        past.add(&page(PAGE)).unwrap();
        assert_eq!((past.sent, past.more), (PAGE, true));
        past.add(&page(2)).unwrap();
        assert_eq!((past.list.len(), past.sent, past.more), (PAGE + 2, PAGE + 2, false));
        assert_eq!(past.add(&json!({})), Err(Fail::Away));
        assert_eq!(past.sent, PAGE + 2);
    }
}
