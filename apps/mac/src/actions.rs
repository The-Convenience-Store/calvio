// What the buttons on Today and Bookings do, with the tools and success words of apps/web/bookings/Bookings.tsx. It all blocks, so the
// screen calls it off the main thread. Each function sends its request once and never again by itself.

use crate::meetings::OWN_MOVES;
use crate::model::{clean, clean_lines};
use crate::server::{Fail, Session, call};
use chrono::{DateTime, SecondsFormat, Utc};
use serde_json::{Value, json};
use std::sync::PoisonError;

const DAY: i64 = 86_400_000;
/// The most days `find_slots` answers for at once.
const MOST_DAYS: i64 = 62;

/// Under the times when they couldn't be read, as the web says it.
pub const NOT_READ: &str = "That didn't work. Try again.";

/// What to show when a button fails. After `Away` the server may have done it and only the answer got lost, so this
/// claims neither. Pressing again is safe, as the server then says it's already done, except for adding a note, which
/// would be kept twice: check the list first.
pub fn failed(fail: &Fail) -> &str {
    match fail {
        Fail::SignedOut => "Signed out",
        Fail::Away => "No answer from the server, so this may not have happened. Check the list before you try again.",
        Fail::Said(words) => words,
    }
}

pub fn approve(session: &Session, id: &str) -> Result<String, Fail> {
    change(session, "approve_booking", json!({ "id": id }), "confirmed")?;
    Ok("Booking approved".into())
}

/// The guest sees the reason, when one is given.
pub fn decline(session: &Session, id: &str, reason: &str) -> Result<String, Fail> {
    let mut args = json!({ "id": id });
    if !reason.trim().is_empty() {
        args["reason"] = reason.trim().into();
    }
    change(session, "decline_booking", args, "declined")?;
    Ok("Request declined".into())
}

/// `start` is one of `free_times`.
pub fn move_to(session: &Session, id: &str, start: i64) -> Result<String, Fail> {
    let at = DateTime::<Utc>::from_timestamp_millis(start).ok_or(Fail::Away)?.to_rfc3339_opts(SecondsFormat::Millis, true);
    let own = (id.to_string(), start);
    OWN_MOVES.lock().unwrap_or_else(PoisonError::into_inner).insert(own.clone());
    // Away may still have moved it, so only a refusal takes the note back.
    let done = change(session, "reschedule_booking", json!({ "id": id, "start": at }), "confirmed").inspect_err(|e| {
        if *e != Fail::Away {
            OWN_MOVES.lock().unwrap_or_else(PoisonError::into_inner).remove(&own);
        }
    })?;
    Ok(match done["host"].as_str() {
        Some(host) => format!("Booking moved, and {host} hosts it now"),
        None => "Booking moved".into(),
    })
}

/// The times booking `id` can move to between `from` and `until`, in milliseconds. `now_at` is when it is now,
/// which is open to it but isn't a move.
pub fn free_times(session: &Session, id: &str, slug: &str, now_at: i64, from: i64, until: i64) -> Result<Vec<i64>, Fail> {
    let days = ((until - from + DAY - 1) / DAY).clamp(1, MOST_DAYS);
    let from = DateTime::<Utc>::from_timestamp_millis(from).ok_or(Fail::Away)?.to_rfc3339_opts(SecondsFormat::Millis, true);
    let reply = call(session, "find_slots", &json!({ "slug": slug, "from": from, "days": days, "exclude_booking": id }))?;
    // A group event type's times come with their places left.
    let times = reply["result"].as_array().ok_or(Fail::Away)?.iter().filter_map(|t| t.as_str().or_else(|| t["start"].as_str()));
    Ok(times.filter_map(|t| DateTime::parse_from_rfc3339(t).ok()).map(|t| t.timestamp_millis()).filter(|t| *t != now_at).collect())
}

#[allow(dead_code)] // until the Bookings screen
pub fn cancel(session: &Session, id: &str) -> Result<String, Fail> {
    change(session, "cancel_booking", json!({ "id": id }), "cancelled")?;
    Ok("Booking cancelled".into())
}

/// This one, `id`, and the ones of the repeat `series` after it.
#[allow(dead_code)]
pub fn cancel_rest(session: &Session, series: &str, id: &str) -> Result<String, Fail> {
    let done = ask(session, "cancel_series", json!({ "id": series, "from": id }))?;
    match done["cancelled"].as_u64() {
        Some(1) => Ok("Booking cancelled".into()),
        Some(n) if n > 1 => Ok(format!("{n} bookings cancelled")),
        _ => Err(Fail::Away),
    }
}

#[allow(dead_code)]
pub fn mark_coming(session: &Session, id: &str, guest: &str) -> Result<String, Fail> {
    let done = ask(session, "mark_coming", json!({ "id": id }))?;
    if done["attendance"] != "coming" {
        return Err(Fail::Away);
    }
    Ok(format!("{guest} is marked as coming"))
}

/// Keeps a meeting that would be cancelled because its guest hasn't confirmed.
#[allow(dead_code)]
pub fn keep(session: &Session, id: &str, guest: &str) -> Result<String, Fail> {
    if ask(session, "keep_booking", json!({ "id": id }))?["kept"] != true {
        return Err(Fail::Away);
    }
    Ok(format!("Your meeting with {guest} stays"))
}

/// The owner's private note on a booking, also written by their AI.
#[derive(Debug, PartialEq)]
#[allow(dead_code)]
pub struct Note {
    pub id: String,
    /// None: the server's key changed since it was saved, so it can't be read.
    pub text: Option<String>,
    /// The name of what wrote it, when not the owner.
    pub source: Option<String>,
    pub created: i64,
}

/// Oldest first. Read when the booking's notes are opened.
#[allow(dead_code)]
pub fn notes(session: &Session, booking: &str) -> Result<Vec<Note>, Fail> {
    let done = ask(session, "list_meeting_notes", json!({ "booking_id": booking }))?;
    let note = |n: &Value| {
        Some(Note {
            id: n["id"].as_str()?.to_string(),
            text: n["text"].as_str().map(clean_lines),
            source: n["source"].as_str().map(clean),
            created: n["created_at"].as_i64().unwrap_or_default(),
        })
    };
    Ok(done.as_array().ok_or(Fail::Away)?.iter().filter_map(note).collect())
}

/// The web shows no message for this: the note appears in the list.
#[allow(dead_code)]
pub fn add_note(session: &Session, booking: &str, text: &str) -> Result<(), Fail> {
    let done = ask(session, "add_meeting_note", json!({ "booking_id": booking, "text": text.trim() }))?;
    done["id"].as_str().map(|_| ()).ok_or(Fail::Away)
}

/// For good. The screen asks twice, "Delete note" then "Delete for good", before calling it.
#[allow(dead_code)]
pub fn delete_note(session: &Session, note: &str) -> Result<String, Fail> {
    if ask(session, "delete_meeting_note", json!({ "id": note }))?["deleted"] != true {
        return Err(Fail::Away);
    }
    Ok("Note deleted".into())
}

/// Sends once and gives back the server's result.
#[allow(clippy::needless_pass_by_value)] // every caller hands it a fresh `json!`
fn ask(session: &Session, tool: &str, args: Value) -> Result<Value, Fail> {
    Ok(call(session, tool, &args)?["result"].take())
}

/// Done only when the server says the booking now stands as asked.
fn change(session: &Session, tool: &str, args: Value, becomes: &str) -> Result<Value, Fail> {
    let done = ask(session, tool, args)?;
    if done["status"] == becomes { Ok(done) } else { Err(Fail::Away) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::server::one_answer;

    fn answers(status: &'static str, body: &'static str) -> Session {
        Session::new(&one_answer(status, body), &"a".repeat(43)).unwrap()
    }

    #[test]
    fn each_button_says_what_the_web_says() {
        let ok = |body| answers("200 OK", body);
        assert_eq!(approve(&ok(r#"{"result":{"id":"b","status":"confirmed"}}"#), "b"), Ok("Booking approved".into()));
        assert_eq!(decline(&ok(r#"{"result":{"id":"b","status":"declined"}}"#), "b", " Away "), Ok("Request declined".into()));
        assert_eq!(move_to(&ok(r#"{"result":{"id":"b","status":"confirmed"}}"#), "b", 0), Ok("Booking moved".into()));
        assert_eq!(move_to(&ok(r#"{"result":{"status":"confirmed","host":"Bo"}}"#), "b", 0), Ok("Booking moved, and Bo hosts it now".into()));
    }

    #[test]
    fn nothing_counts_as_done_unless_the_server_says_so() {
        for (status, body) in
            [("200 OK", r#"{"result":{"status":"Not done yet."}}"#), ("200 OK", "{}"), ("200 OK", "<html>"), ("500 Internal Server Error", "{}")]
        {
            assert_eq!(approve(&answers(status, body), "b"), Err(Fail::Away), "{status} {body}");
        }
        // Nothing listens here, as when the Mac is offline.
        let offline = Session::new("http://127.0.0.1:1", &"a".repeat(43)).unwrap();
        assert_eq!(decline(&offline, "b", ""), Err(Fail::Away));
        assert!(failed(&Fail::Away).contains("may not have happened"));
    }

    #[test]
    fn the_servers_refusal_is_shown_as_it_is() {
        let taken = move_to(&answers("400 Bad Request", r#"{"error":"That time is no longer open"}"#), "b", 0).unwrap_err();
        assert_eq!(failed(&taken), "That time is no longer open");
        let answered = approve(&answers("400 Bad Request", r#"{"error":"No waiting request with that id"}"#), "b").unwrap_err();
        assert_eq!(failed(&answered), "No waiting request with that id");
        assert_eq!(approve(&answers("401 Unauthorized", "{}"), "b"), Err(Fail::SignedOut));
    }

    #[test]
    fn the_bookings_buttons_say_what_the_web_says() {
        let ok = |body| answers("200 OK", body);
        assert_eq!(cancel(&ok(r#"{"result":{"id":"b","status":"cancelled"}}"#), "b"), Ok("Booking cancelled".into()));
        assert_eq!(cancel_rest(&ok(r#"{"result":{"cancelled":3,"ids":[]}}"#), "s", "b"), Ok("3 bookings cancelled".into()));
        assert_eq!(mark_coming(&ok(r#"{"result":{"id":"b","attendance":"coming"}}"#), "b", "Ada"), Ok("Ada is marked as coming".into()));
        assert_eq!(keep(&ok(r#"{"result":{"id":"b","kept":true}}"#), "b", "Ada"), Ok("Your meeting with Ada stays".into()));
        assert_eq!(add_note(&ok(r#"{"result":{"id":"n"}}"#), "b", " Bring the plan "), Ok(()));
        assert_eq!(delete_note(&ok(r#"{"result":{"deleted":true}}"#), "n"), Ok("Note deleted".into()));
        let read = notes(
            &ok(r#"{"result":[{"id":"n","text":"One\nTwo","source":"Helper","created_at":5},{"id":"m","text":null,"source":null,"created_at":6}]}"#),
            "b",
        )
        .unwrap();
        assert_eq!(read[0], Note { id: "n".into(), text: Some("One\nTwo".into()), source: Some("Helper".into()), created: 5 });
        assert_eq!(read[1].text, None);
        // A reply that doesn't say it was done isn't taken as done.
        for body in ["{}", r#"{"result":{"status":"Not done yet."}}"#] {
            assert_eq!(cancel(&ok(body), "b"), Err(Fail::Away));
            assert_eq!(keep(&ok(body), "b", "Ada"), Err(Fail::Away));
        }
    }

    #[test]
    fn a_move_made_here_is_not_announced_but_one_made_on_the_web_is() {
        use crate::meetings::{Change, not_own, read};
        let moved = |id: &str, start: i64| {
            let b = json!({ "id": id, "status": "confirmed", "start_utc": start, "end_utc": start + 1, "guest_name": "Sam", "event_title": "Intro", "location": {} });
            Change::Moved(read(&json!({ "result": [b] })).unwrap().remove(0))
        };
        let _ = move_to(&answers("200 OK", "{}"), "lost", DAY); // no usable answer: it may have happened
        let _ = move_to(&answers("400 Bad Request", r#"{"error":"Taken"}"#), "refused", DAY);
        assert_eq!(not_own(vec![moved("lost", DAY), moved("refused", DAY)]), vec![moved("refused", DAY)]);
        assert_eq!(not_own(vec![moved("lost", DAY)]), vec![moved("lost", DAY)], "once");
    }

    #[test]
    fn free_times_leave_out_the_time_it_has_now() {
        let body = r#"{"result":["1970-01-02T00:00:00.000Z",{"start":"1970-01-03T00:00:00.000Z","places_left":2},"soon"]}"#;
        assert_eq!(free_times(&answers("200 OK", body), "b", "intro", DAY, 0, 3 * DAY), Ok(vec![2 * DAY]));
        assert_eq!(free_times(&answers("200 OK", r#"{"result":{}}"#), "b", "intro", 0, 0, DAY), Err(Fail::Away));
    }
}
