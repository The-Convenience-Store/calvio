// The numbers and words of the "Booking page" tab in Insights. Nothing is drawn here.
// The server applies the 5-visit tag rule and caps each step at the one before, so neither is repeated here.

use crate::model::clean;
use crate::server::{Fail, Session, call};
use chrono::{Days, NaiveDate};
use serde_json::{Value, json};

pub const PERIODS: [(u64, &str); 3] = [(7, "7 days"), (30, "30 days"), (90, "90 days")];
/// Under this many visits there's no percentage and no advice.
const ENOUGH: u64 = 50;

pub const HOW_LABEL: &str = "How visits are counted";
pub const HOW: &str = "Counted by the day of the visit, from your booking page only. Your own visits aren't counted in a browser where you're signed in.";
pub const EMPTY_TITLE: &str = "No visits yet";
pub const EMPTY_LINE: &str = "Share your link and visits show up here.";
pub const EMPTY_BUTTON: &str = "Copy link";
pub const HINT_LINE: &str = "Open more hours.";
pub const HINT_BUTTON: &str = "Go to Hours";
pub const SOURCES_TITLE: &str = "Where they came from";
pub const STEPS: [&str; 3] = ["Visits", "Picked a time", "Booked"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Month {
    /// One bar for each of `STEPS`.
    pub steps: [u64; 3],
    pub share: String,
    /// What stopped between one bar and the next.
    pub stopped: [String; 2],
    pub sources: Vec<(String, u64)>,
    /// "38 visits saw no free time in the next 7 days.", with `HINT_LINE` and `HINT_BUTTON`.
    pub hint: Option<String>,
    pub foot: Option<&'static str>,
    /// Shown in the open, not behind `HOW_LABEL`. With `steps[0]` 0 it's all there is to show.
    pub paused: Option<String>,
}

/// What to ask for one link: the last `days` days, today included, by the owner's calendar.
pub fn ask(event_type_id: &str, days: u64, today: NaiveDate) -> Value {
    let from = today.checked_sub_days(Days::new(days.saturating_sub(1))).unwrap_or(today);
    json!({ "event_type_id": event_type_id, "from": from.to_string(), "to": today.to_string() })
}

/// `None` is a link nobody has visited in the period: the screen shows the `EMPTY_` words.
pub fn read(session: &Session, event_type_id: &str, days: u64, today: NaiveDate) -> Result<Option<Month>, Fail> {
    let reply = call(session, "get_insights", &ask(event_type_id, days, today))?;
    month(reply.pointer("/result/visits").ok_or(Fail::Away)?)
}

fn count(v: &Value, key: &str) -> Result<u64, Fail> {
    v.get(key).and_then(Value::as_u64).ok_or(Fail::Away)
}

fn visits(n: u64) -> String {
    format!("{n} {}", if n == 1 { "visit" } else { "visits" })
}

/// The server stops counting on a day it gets too many visits, to keep room for bookings.
fn paused(days: &[Value]) -> Result<Option<String>, Fail> {
    // Oldest first, and only the newest is named.
    let Some(newest) = days.last() else {
        return Ok(None);
    };
    let day = newest.as_str().and_then(|d| d.parse::<NaiveDate>().ok()).ok_or(Fail::Away)?;
    Ok(Some(format!("Counting paused on {}, to keep room for bookings.", day.format("%-d %B"))))
}

fn month(v: &Value) -> Result<Option<Month>, Fail> {
    let (total, picked, booked) = (count(v, "total")?, count(v, "picked_time")?, count(v, "booked")?);
    // Null where the link takes no bookings within 7 days, so there's nothing to advise.
    let no_free = match v.get("no_free_time") {
        Some(Value::Null) => None,
        _ => Some(count(v, "no_free_time")?),
    };
    let mut sources = Vec::new();
    for s in v.get("sources").and_then(Value::as_array).ok_or(Fail::Away)? {
        // A name is a stranger's text.
        let name = match s.get("kind").and_then(Value::as_str) {
            Some("direct") => "Direct or unknown".to_string(),
            Some("site" | "tag") => clean(s.get("name").and_then(Value::as_str).unwrap_or_default()),
            _ => String::new(),
        };
        sources.push((if name.is_empty() { "Other".to_string() } else { name }, count(s, "visits")?));
    }
    let paused = paused(v.get("stopped_days").and_then(Value::as_array).ok_or(Fail::Away)?)?;
    if total == 0 && paused.is_none() {
        return Ok(None);
    }
    let share = if total == 0 {
        String::new()
    } else if total < ENOUGH {
        format!("{booked} of {} booked", visits(total))
    } else {
        format!("{}% of visits booked", (u128::from(booked) * 100 + u128::from(total) / 2) / u128::from(total))
    };
    Ok(Some(Month {
        steps: [total, picked, booked],
        share,
        stopped: [
            format!("{} stopped before picking a time", visits(total.saturating_sub(picked))),
            format!("{} stopped at the details form", picked.saturating_sub(booked)),
        ],
        sources,
        hint: no_free.filter(|n| *n > 0 && total >= ENOUGH).map(|n| format!("{} saw no free time in the next 7 days.", visits(n))),
        foot: (total > 0 && total < ENOUGH && no_free.is_some()).then_some("Advice starts at 50 visits."),
        paused,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::server::one_answer;

    fn of(total: u64, picked: u64, booked: u64, no_free: Value) -> Month {
        month(&json!({ "total": total, "picked_time": picked, "booked": booked, "no_free_time": no_free, "sources": [], "stopped_days": [] })).unwrap().unwrap()
    }

    #[test]
    fn a_normal_month_reads_as_the_sheet_does() {
        let m = of(240, 96, 42, json!(38));
        assert_eq!(m.steps, [240, 96, 42]);
        assert_eq!(m.share, "18% of visits booked");
        assert_eq!(m.stopped, ["144 visits stopped before picking a time", "54 stopped at the details form"]);
        assert_eq!(m.hint.as_deref(), Some("38 visits saw no free time in the next 7 days."));
        assert_eq!(m.foot, None);
    }

    #[test]
    fn under_50_visits_shows_counts_and_no_advice() {
        let m = of(12, 5, 3, json!(9));
        assert_eq!(m.share, "3 of 12 visits booked");
        assert_eq!((m.hint, m.foot), (None, Some("Advice starts at 50 visits.")));
        assert_eq!(of(49, 0, 0, json!(1)).share, "0 of 49 visits booked");
        let fifty = of(50, 1, 1, json!(1));
        assert_eq!((fifty.share.as_str(), fifty.foot), ("2% of visits booked", None));
        assert_eq!(fifty.hint.as_deref(), Some("1 visit saw no free time in the next 7 days."));
        assert_eq!(of(1, 0, 0, json!(0)).share, "0 of 1 visit booked");
    }

    #[test]
    fn no_hint_without_a_missed_visit_or_where_nothing_can_be_booked_this_week() {
        assert_eq!(of(240, 96, 42, json!(0)).hint, None);
        assert_eq!(of(240, 96, 42, Value::Null).hint, None);
        assert_eq!(of(12, 5, 3, Value::Null).foot, None);
    }

    #[test]
    fn sources_keep_the_servers_order_and_a_strangers_name_is_cleaned() {
        let v = json!({ "total": 9, "picked_time": 0, "booked": 0, "no_free_time": 0, "sources": [
            { "kind": "site", "name": "a.example\u{202e}\n", "visits": 4 }, { "kind": "direct", "name": null, "visits": 3 },
            { "kind": "tag", "name": "autumn", "visits": 1 }, { "kind": "other", "name": null, "visits": 1 } ], "stopped_days": [] });
        let names: Vec<_> = month(&v).unwrap().unwrap().sources;
        assert_eq!(names, [("a.example".to_string(), 4), ("Direct or unknown".to_string(), 3), ("autumn".to_string(), 1), ("Other".to_string(), 1)]);
    }

    #[test]
    fn the_period_ends_today_and_an_unvisited_link_is_empty() {
        let today = NaiveDate::from_ymd_opt(2027, 1, 5).unwrap();
        assert_eq!(ask("et1", 7, today), json!({ "event_type_id": "et1", "from": "2026-12-30", "to": "2027-01-05" }));
        let server = one_answer(
            "200 OK",
            r#"{"result":{"bookings":0,"visits":{"total":0,"picked_time":0,"booked":0,"no_free_time":0,"sources":[],"stopped_days":[]}}}"#,
        );
        assert!(matches!(read(&Session::new(&server, &"a".repeat(43)).unwrap(), "et1", 30, today), Ok(None)));
        let server = one_answer("200 OK", r#"{"result":{"bookings":0}}"#);
        assert!(matches!(read(&Session::new(&server, &"a".repeat(43)).unwrap(), "et1", 30, today), Err(Fail::Away)));
    }

    #[test]
    fn a_full_day_does_not_look_like_a_day_without_visitors() {
        let v = json!({ "total": 0, "picked_time": 0, "booked": 0, "no_free_time": 0, "sources": [], "stopped_days": ["2027-12-12"] });
        let m = month(&v).unwrap().unwrap();
        assert_eq!(m.paused.as_deref(), Some("Counting paused on 12 December, to keep room for bookings."));
        assert_eq!((m.share.as_str(), m.hint, m.foot), ("", None, None));
        let two = json!({ "total": 60, "picked_time": 0, "booked": 0, "no_free_time": 0, "sources": [], "stopped_days": ["2027-01-03", "2027-01-05"] });
        let m = month(&two).unwrap().unwrap();
        assert_eq!(m.paused.as_deref(), Some("Counting paused on 5 January, to keep room for bookings."));
        assert_eq!(of(60, 0, 0, json!(0)).paused, None);
    }
}
