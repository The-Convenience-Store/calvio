// What the Mac app's Hours screen reads, checks and saves, with the tools and words of apps/web/events/Availability.tsx.
// Nothing is drawn here. Minutes count from midnight in the owner's timezone.

use crate::model::clean;
use crate::server::{Fail, Session, call};
use chrono::{Datelike, NaiveDate, Weekday};
use serde_json::{Value, json};

mod view;
pub use view::{BUILT, View};

/// The week in the order the screen shows it, Monday first.
pub const ORDER: [usize; 7] = [1, 2, 3, 4, 5, 6, 0];
pub const DAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Range {
    pub start: u16,
    pub end: u16,
}

pub const NINE_TO_FIVE: Range = Range { start: 540, end: 1020 };

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Week {
    pub zone: String,
    pub days: [Vec<Range>; 7],
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[allow(clippy::struct_field_names)] // the date of a date
pub struct Date {
    pub date: NaiveDate,
    pub ranges: Vec<Range>,
    /// The same in every set of hours.
    pub in_all: bool,
    /// For a day off here: the other sets a guest can still book it in.
    pub open_in: Vec<String>,
}

/// The id of the set every owner has, which can't be deleted.
pub const FIRST: &str = "first";

/// One set of hours, with the titles of the event types offered in it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Set {
    pub id: String,
    pub name: String,
    pub used_by: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Outside {
    pub start: i64,
    pub end: i64,
    pub title: String,
    pub guest: String,
}

/// Strict: a window left out here would be deleted by the next save.
pub fn read_sets(session: &Session) -> Result<Vec<Set>, Fail> {
    let reply = call(session, "list_hours", &json!({}))?;
    let rows = reply.get("result").and_then(Value::as_array).ok_or(Fail::Away)?;
    rows.iter().map(set_row).collect()
}

fn set_row(row: &Value) -> Result<Set, Fail> {
    let text = |v: &Value, key: &str| v.get(key).and_then(Value::as_str).map(clean).ok_or(Fail::Away);
    let types = row.get("event_types").and_then(Value::as_array).ok_or(Fail::Away)?;
    let id = row.get("id").and_then(Value::as_str).ok_or(Fail::Away)?.to_string();
    Ok(Set { id, name: text(row, "name")?, used_by: types.iter().map(|t| text(t, "title")).collect::<Result<_, _>>()? })
}

/// A new set starts as a copy of `copy`. Gives its id.
pub fn add_set(session: &Session, name: &str, copy: &str) -> Result<String, Fail> {
    let reply = call(session, "add_hours", &json!({ "name": name, "copy": copy }))?;
    reply.get("result").and_then(|r| r.get("id")).and_then(Value::as_str).map(str::to_string).ok_or(Fail::Away)
}

pub fn rename_set(session: &Session, id: &str, name: &str) -> Result<String, Fail> {
    let reply = call(session, "rename_hours", &json!({ "id": id, "name": name }))?;
    reply.get("result").and_then(|r| r.get("id")).ok_or(Fail::Away)?;
    Ok("Name saved".into())
}

pub fn remove_set(session: &Session, set: &Set, move_to: Option<&str>) -> Result<String, Fail> {
    let reply = call(session, "remove_hours", &json!({ "id": &set.id, "move_to": move_to }))?;
    if reply.get("result").and_then(|r| r.get("deleted")).and_then(Value::as_bool) != Some(true) {
        return Err(Fail::Away);
    }
    Ok(format!("{} deleted", set.name))
}

pub fn read_week(session: &Session, set: &str) -> Result<Week, Fail> {
    let reply = call(session, "get_availability", &json!({ "hours_id": set }))?;
    let result = reply.get("result").ok_or(Fail::Away)?;
    let zone = result.get("timezone").and_then(Value::as_str).ok_or(Fail::Away)?.to_string();
    let windows = result.get("windows").and_then(Value::as_array).ok_or(Fail::Away)?;
    let mut days: [Vec<Range>; 7] = Default::default();
    for w in windows {
        let (weekday, range) = week_window(w)?;
        days[weekday].push(range);
    }
    Ok(Week { zone, days })
}

fn week_window(w: &Value) -> Result<(usize, Range), Fail> {
    let weekday = w.get("weekday").and_then(Value::as_u64).and_then(|d| usize::try_from(d).ok()).filter(|d| *d <= 6).ok_or(Fail::Away)?;
    Ok((weekday, span(w)?))
}

fn span(w: &Value) -> Result<Range, Fail> {
    let start = minutes(w, "startMin")?;
    let end = minutes(w, "endMin")?;
    if start >= end {
        return Err(Fail::Away);
    }
    Ok(Range { start, end })
}

fn minutes(w: &Value, key: &str) -> Result<u16, Fail> {
    w.get(key).and_then(Value::as_u64).and_then(|n| u16::try_from(n).ok()).filter(|n| *n <= 1440).ok_or(Fail::Away)
}

pub fn save_week(session: &Session, set: &str, week: &Week) -> Result<String, Fail> {
    for &day in &ORDER {
        check(&week.days[day])?;
    }
    let mut windows = Vec::new();
    for &day in &ORDER {
        for range in &week.days[day] {
            windows.push(json!({ "weekday": day, "startMin": range.start, "endMin": range.end }));
        }
    }
    let sent = windows.len();
    let reply = call(session, "set_availability", &json!({ "hours_id": set, "timezone": &week.zone, "windows": windows }))?;
    let got = reply.get("result").and_then(|r| r.get("windows")).and_then(Value::as_array).ok_or(Fail::Away)?;
    if got.len() != sent {
        return Err(Fail::Away);
    }
    Ok("Hours saved".into())
}

fn check(ranges: &[Range]) -> Result<(), Fail> {
    match problems(ranges).into_iter().flatten().next() {
        Some(words) => Err(Fail::Said(words.to_string())),
        None => Ok(()),
    }
}

pub fn problems(ranges: &[Range]) -> Vec<Option<&'static str>> {
    ranges
        .iter()
        .enumerate()
        .map(|(i, w)| {
            if w.start >= w.end {
                Some("Must end after it starts")
            } else if ranges.iter().enumerate().any(|(j, o)| j != i && o.start < o.end && w.start < o.end && o.start < w.end) {
                Some("Overlaps other hours on this day")
            } else {
                None
            }
        })
        .collect()
}

pub fn added(ranges: &[Range]) -> Range {
    match ranges.last() {
        Some(last) => Range { start: last.end, end: last.end.saturating_add(60).min(1440) },
        None => NINE_TO_FIVE,
    }
}

/// As `model::time` writes it, by the owner's own clock: "9:00 AM", or "09:00".
pub fn written(minutes: u16, hour12: bool) -> String {
    let (hours, mins) = ((minutes / 60) % 24, minutes % 60);
    if hour12 { format!("{}:{mins:02} {}", (hours + 11) % 12 + 1, if hours < 12 { "AM" } else { "PM" }) } else { format!("{hours:02}:{mins:02}") }
}

/// Takes "17:00" and "5:00 PM". On a 12 hour clock a bare "5:00" is refused, as it could be either half of the day.
pub fn typed(text: &str, is_end: bool, hour12: bool) -> Option<u16> {
    let text = text.trim().to_ascii_uppercase();
    let (clock, half) = match (text.strip_suffix("AM"), text.strip_suffix("PM")) {
        (Some(clock), _) => (clock.trim_end(), Some(0)),
        (_, Some(clock)) => (clock.trim_end(), Some(12)),
        _ => (text.as_str(), None),
    };
    let (hours, mins) = clock.split_once(':')?;
    if !(1..=2).contains(&hours.len()) || mins.len() != 2 {
        return None;
    }
    if !hours.bytes().all(|b| b.is_ascii_digit()) || !mins.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let h: u16 = hours.parse().ok()?;
    let m: u16 = mins.parse().ok()?;
    if h > 24 || m >= 60 || (h == 24 && m != 0) {
        return None;
    }
    let h = match half {
        Some(add) if (1..=12).contains(&h) => h % 12 + add,
        Some(_) => return None,
        None if hour12 && (1..=12).contains(&h) => return None,
        None => h,
    };
    let total = h * 60 + m;
    match (total, is_end) {
        (1440, false) => None,
        (0, true) => Some(1440),
        _ => Some(total),
    }
}

pub fn read_dates(session: &Session, set: &str) -> Result<Vec<Date>, Fail> {
    let reply = call(session, "list_date_overrides", &json!({ "hours_id": set }))?;
    let rows = reply.get("result").and_then(Value::as_array).ok_or(Fail::Away)?;
    rows.iter().map(date_row).collect()
}

fn date_row(row: &Value) -> Result<Date, Fail> {
    let text = row.get("date").and_then(Value::as_str).ok_or(Fail::Away)?;
    let date = NaiveDate::parse_from_str(text, "%Y-%m-%d").map_err(|_| Fail::Away)?;
    let day_off = row.get("day_off").and_then(Value::as_bool).ok_or(Fail::Away)?;
    let windows = row.get("windows").and_then(Value::as_array).ok_or(Fail::Away)?;
    let ranges = windows.iter().map(span).collect::<Result<Vec<Range>, Fail>>()?;
    let in_all = row.get("in_all_hours").and_then(Value::as_bool).unwrap_or(false);
    let open_in = row.get("open_in").and_then(Value::as_array).map(|names| names.iter().filter_map(Value::as_str).map(clean).collect()).unwrap_or_default();
    Ok(Date { date, ranges: if day_off { Vec::new() } else { ranges }, in_all, open_in })
}

pub fn line(date: &Date, hour12: bool) -> String {
    if date.ranges.is_empty() {
        "Day off".into()
    } else {
        date.ranges.iter().map(|r| format!("{} to {}", written(r.start, hour12), written(r.end, hour12))).collect::<Vec<_>>().join(", ")
    }
}

pub fn long(date: NaiveDate) -> String {
    date.format("%A %-d %B").to_string()
}

pub fn save_date(session: &Session, set: &str, date: &Date, all: bool) -> Result<(String, Vec<Outside>), Fail> {
    check(&date.ranges)?;
    let text = date.date.format("%Y-%m-%d").to_string();
    let windows: Vec<Value> = date.ranges.iter().map(|r| json!({ "startMin": r.start, "endMin": r.end })).collect();
    let reply = call(session, "set_date_override", &json!({ "hours_id": set, "all_hours": all, "date": &text, "windows": windows }))?;
    let result = reply.get("result").ok_or(Fail::Away)?;
    if result.get("date").and_then(Value::as_str) != Some(text.as_str()) {
        return Err(Fail::Away);
    }
    let outside: Vec<Outside> =
        result.get("bookings_outside").and_then(Value::as_array).map(|rows| rows.iter().filter_map(outside_row).collect()).unwrap_or_default();
    Ok((format!("{} saved", long(date.date)), outside))
}

fn outside_row(row: &Value) -> Option<Outside> {
    Some(Outside {
        start: row.get("start_utc")?.as_i64()?,
        end: row.get("end_utc")?.as_i64()?,
        title: clean(row.get("event_title").and_then(Value::as_str).unwrap_or_default()),
        guest: clean(row.get("guest_name").and_then(Value::as_str).unwrap_or_default()),
    })
}

pub fn remove_date(session: &Session, set: &str, date: NaiveDate) -> Result<String, Fail> {
    let text = date.format("%Y-%m-%d").to_string();
    let reply = call(session, "remove_date_override", &json!({ "hours_id": set, "date": &text }))?;
    if reply.get("result").and_then(|r| r.get("removed")).and_then(Value::as_bool) != Some(true) {
        return Err(Fail::Away);
    }
    Ok(format!("Weekly hours apply again on {}", long(date)))
}

/// Typed fields, from and to, as ranges, each with why it can't be saved.
pub fn ranges(typed_rows: &[(String, String)], hour12: bool) -> (Vec<Range>, Vec<Option<&'static str>>) {
    let read: Vec<Option<Range>> =
        typed_rows.iter().map(|(from, to)| Some(Range { start: typed(from, false, hour12)?, end: typed(to, true, hour12)? })).collect();
    // An unreadable row overlaps nothing, being empty.
    let ranges: Vec<Range> = read.iter().map(|r| r.unwrap_or(Range { start: 0, end: 0 })).collect();
    let unreadable = if hour12 { "Write a time like 5:00 PM" } else { "Write a time like 17:00" };
    let problems = read.iter().zip(problems(&ranges)).map(|(r, p)| if r.is_none() { Some(unreadable) } else { p }).collect();
    (ranges, problems)
}

/// "29 January", "Friday 29 Jan" or "2027-01-29". With no year it's the next one. None for a day gone by.
pub fn typed_date(text: &str, today: NaiveDate) -> Option<NaiveDate> {
    let text = text.trim();
    let text = match text.split_once(' ') {
        Some((day, rest)) if day.trim_end_matches(',').parse::<Weekday>().is_ok() => rest.trim(),
        _ => text,
    };
    let dated = ["%Y-%m-%d", "%d %B %Y"].into_iter().find_map(|form| NaiveDate::parse_from_str(text, form).ok());
    let next = || (0..2).find_map(|n| NaiveDate::parse_from_str(&format!("{text} {}", today.year() + n), "%d %B %Y").ok().filter(|d| *d >= today));
    dated.or_else(next).filter(|d| *d >= today)
}

pub fn outside_line(date: NaiveDate, count: usize) -> String {
    let day = long(date);
    if count == 1 {
        format!("1 booking falls outside your hours on {day}. It was kept. Cancel in Bookings if you need to.")
    } else {
        format!("{count} bookings fall outside your hours on {day}. They were kept. Cancel in Bookings if you need to.")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::server::{one_answer, one_asked};

    fn answers(status: &'static str, body: &'static str) -> Session {
        Session::new(&one_answer(status, body), &"a".repeat(43)).unwrap()
    }

    fn date(date: NaiveDate, ranges: Vec<Range>) -> Date {
        Date { date, ranges, in_all: false, open_in: vec![] }
    }

    fn week_days() -> [Vec<Range>; 7] {
        Default::default()
    }

    #[test]
    fn a_week_reads_two_ranges_and_a_midnight_end_strictly() {
        let body = r#"{"result":{"timezone":"Asia/Kolkata","windows":[{"weekday":1,"startMin":540,"endMin":720},{"weekday":1,"startMin":780,"endMin":1440}]}}"#;
        let week = read_week(&answers("200 OK", body), FIRST).unwrap();
        let mut days = week_days();
        days[1] = vec![Range { start: 540, end: 720 }, Range { start: 780, end: 1440 }];
        assert_eq!(week, Week { zone: "Asia/Kolkata".into(), days });
        for &(body, why) in &[
            (r#"{"result":{"timezone":"UTC","windows":[{"weekday":1,"startMin":540}]}}"#, "missing end"),
            (r#"{"result":{"timezone":"UTC","windows":[{"weekday":1,"endMin":600}]}}"#, "missing start"),
            (r#"{"result":{"timezone":"UTC","windows":[{"weekday":7,"startMin":540,"endMin":600}]}}"#, "weekday over 6"),
            (r#"{"result":{"timezone":"UTC","windows":[{"weekday":1,"startMin":540,"endMin":1441}]}}"#, "end over 1440"),
            (r#"{"result":{"timezone":"UTC","windows":[{"weekday":1,"startMin":600,"endMin":600}]}}"#, "equal"),
            (r#"{"result":{"timezone":"UTC","windows":[{"weekday":1,"startMin":660,"endMin":600}]}}"#, "backwards"),
        ] {
            assert_eq!(read_week(&answers("200 OK", body), FIRST), Err(Fail::Away), "{why}");
        }
    }

    #[test]
    fn problems_match_the_web_and_add_hours_starts_at_the_last_end() {
        assert_eq!(problems(&[Range { start: 540, end: 600 }, Range { start: 600, end: 660 }]), vec![None::<&str>, None]);
        assert_eq!(
            problems(&[Range { start: 540, end: 660 }, Range { start: 600, end: 720 }]),
            vec![Some("Overlaps other hours on this day"), Some("Overlaps other hours on this day")]
        );
        assert_eq!(
            problems(&[Range { start: 540, end: 600 }, Range { start: 660, end: 600 }, Range { start: 660, end: 720 }]),
            vec![None::<&str>, Some("Must end after it starts"), None]
        );
        assert_eq!(added(&[]), NINE_TO_FIVE);
        assert_eq!(added(&[Range { start: 540, end: 1020 }]), Range { start: 1020, end: 1080 });
        assert_eq!(added(&[Range { start: 1320, end: 1410 }]), Range { start: 1410, end: 1440 });
    }

    #[test]
    fn times_write_and_read_back_and_reject_bad_input() {
        assert_eq!(written(0, false), "00:00");
        assert_eq!(written(540, false), "09:00");
        assert_eq!(written(1020, false), "17:00");
        assert_eq!(written(1439, false), "23:59");
        assert_eq!(written(1440, false), "00:00");
        for &(text, start) in &[("09:00", 540), ("17:00", 1020), ("23:59", 1439), ("9:05", 545)] {
            assert_eq!(typed(&written(start, false), false, false), Some(start), "{text}");
            assert_eq!(typed(text, false, false), Some(start), "{text}");
            assert_eq!(typed(text, true, false), Some(start), "{text}");
            assert_eq!(typed(&format!(" {text} "), false, false), Some(start), "{text}");
        }
        assert_eq!(typed("00:00", false, false), Some(0));
        assert_eq!(typed("00:00", true, false), Some(1440));
        assert_eq!(typed("24:00", true, false), Some(1440));
        assert_eq!(typed("24:00", false, false), None);
        for &bad in &["25:00", "9:60", "9", "", "9:", ":00", "9:0", "009:00", "24:30", "ab:cd"] {
            assert_eq!(typed(bad, false, false), None, "{bad}");
            assert_eq!(typed(bad, true, false), None, "{bad}");
        }
    }

    #[test]
    fn a_12_hour_clock_writes_and_reads_both_halves() {
        for (minutes, words) in [(0, "12:00 AM"), (540, "9:00 AM"), (720, "12:00 PM"), (1020, "5:00 PM")] {
            assert_eq!(written(minutes, true), words);
            assert_eq!(typed(words, false, true), Some(minutes), "{words}");
        }
        assert_eq!(typed("5:00pm", false, true), Some(1020));
        assert_eq!(typed("12:00 am", true, true), Some(1440));
        assert_eq!(typed("17:00", false, true), Some(1020));
        for bad in ["5:00", "0:00 AM", "13:00 PM", "PM"] {
            assert_eq!(typed(bad, false, true), None, "{bad}");
        }
    }

    #[test]
    fn date_lines_match_the_web() {
        let day = NaiveDate::from_ymd_opt(2026, 12, 28).unwrap();
        assert_eq!(long(day), "Monday 28 December");
        assert_eq!(line(&date(day, vec![]), false), "Day off");
        assert_eq!(line(&date(day, vec![Range { start: 540, end: 720 }, Range { start: 780, end: 1020 }]), false), "09:00 to 12:00, 13:00 to 17:00");
        assert_eq!(outside_line(day, 1), "1 booking falls outside your hours on Monday 28 December. It was kept. Cancel in Bookings if you need to.");
        assert_eq!(outside_line(day, 2), "2 bookings fall outside your hours on Monday 28 December. They were kept. Cancel in Bookings if you need to.");
    }

    #[test]
    fn dates_read_strictly_and_day_off_has_no_ranges() {
        let body = concat!(
            r#"{"result":[{"date":"2026-12-28","day_off":false,"windows":[{"startMin":540,"endMin":720},{"startMin":780,"endMin":1020}]},"#,
            r#"{"date":"2026-12-29","day_off":true,"windows":[]}]}"#
        );
        assert_eq!(
            read_dates(&answers("200 OK", body), FIRST),
            Ok(vec![
                Date {
                    date: NaiveDate::from_ymd_opt(2026, 12, 28).unwrap(),
                    ranges: vec![Range { start: 540, end: 720 }, Range { start: 780, end: 1020 }],
                    in_all: false,
                    open_in: vec![]
                },
                Date { date: NaiveDate::from_ymd_opt(2026, 12, 29).unwrap(), ranges: vec![], in_all: false, open_in: vec![] },
            ])
        );
        for &body in &[
            r#"{"result":[{"date":"2026-12-28","day_off":false,"windows":[{"startMin":540}]}]}"#,
            r#"{"result":[{"date":"2026-12-28","day_off":false,"windows":[{"startMin":600,"endMin":1441}]}]}"#,
            r#"{"result":[{"date":"2026-12-28","day_off":false,"windows":[{"startMin":600,"endMin":600}]}]}"#,
            r#"{"result":[{"date":"2026-13-40","day_off":true,"windows":[]}]}"#,
        ] {
            assert_eq!(read_dates(&answers("200 OK", body), FIRST), Err(Fail::Away), "{body}");
        }
    }

    #[test]
    fn each_save_says_done_only_when_the_server_says_so() {
        let mut days = week_days();
        days[1] = vec![Range { start: 540, end: 720 }, Range { start: 780, end: 1020 }];
        days[2] = vec![Range { start: 600, end: 660 }];
        let week = Week { zone: "UTC".into(), days };
        let saved = concat!(
            r#"{"result":{"timezone":"UTC","windows":[{"weekday":1,"startMin":540,"endMin":720},"#,
            r#"{"weekday":1,"startMin":780,"endMin":1020},{"weekday":2,"startMin":600,"endMin":660}]}}"#
        );
        assert_eq!(save_week(&answers("200 OK", saved), FIRST, &week), Ok("Hours saved".into()));
        let fewer = r#"{"result":{"timezone":"UTC","windows":[{"weekday":1,"startMin":540,"endMin":720}]}}"#;
        assert_eq!(save_week(&answers("200 OK", fewer), FIRST, &week), Err(Fail::Away));
        let refused = answers("400 Bad Request", r#"{"error":"The week is too long"}"#);
        assert_eq!(save_week(&refused, FIRST, &week), Err(Fail::Said("The week is too long".into())));

        let date = date(NaiveDate::from_ymd_opt(2026, 12, 28).unwrap(), vec![Range { start: 540, end: 720 }, Range { start: 780, end: 1020 }]);
        let outside = concat!(
            r#"{"result":{"date":"2026-12-28","day_off":false,"windows":[{"startMin":540,"endMin":720},{"startMin":780,"endMin":1020}],"#,
            r#""bookings_outside":[{"start_utc":1000,"end_utc":2000,"event_title":"Intro\nCall","guest_name":"  Ada\u202e  "},"#,
            r#"{"start_utc":"bad","end_utc":2,"event_title":"X","guest_name":"Y"},"#,
            r#"{"start_utc":3000,"end_utc":4000,"event_title":"Next","guest_name":"Bo"}]}}"#
        );
        let (saved_words, list) = save_date(&answers("200 OK", outside), FIRST, &date, false).unwrap();
        assert_eq!(saved_words, "Monday 28 December saved");
        assert_eq!(
            list,
            vec![
                Outside { start: 1000, end: 2000, title: "Intro Call".into(), guest: "Ada".into() },
                Outside { start: 3000, end: 4000, title: "Next".into(), guest: "Bo".into() },
            ]
        );
        let bare = answers("200 OK", r#"{"result":{"date":"2026-12-28"}}"#);
        assert_eq!(save_date(&bare, FIRST, &date, false), Ok(("Monday 28 December saved".into(), Vec::<Outside>::new())));
        let other = answers("200 OK", r#"{"result":{"date":"2026-12-29","bookings_outside":[]}}"#);
        assert_eq!(save_date(&other, FIRST, &date, false), Err(Fail::Away));
        let refused = answers("400 Bad Request", r#"{"error":"Pick a date"}"#);
        assert_eq!(save_date(&refused, FIRST, &date, false), Err(Fail::Said("Pick a date".into())));

        let day = NaiveDate::from_ymd_opt(2026, 12, 28).unwrap();
        let removed = answers("200 OK", r#"{"result":{"date":"2026-12-28","removed":true}}"#);
        assert_eq!(remove_date(&removed, FIRST, day), Ok("Weekly hours apply again on Monday 28 December".into()));
        let kept = answers("200 OK", r#"{"result":{"date":"2026-12-28","removed":false}}"#);
        assert_eq!(remove_date(&kept, FIRST, day), Err(Fail::Away));
        let refused = answers("400 Bad Request", r#"{"error":"No such date"}"#);
        assert_eq!(remove_date(&refused, FIRST, day), Err(Fail::Said("No such date".into())));
    }

    #[test]
    fn a_range_with_a_problem_sends_nothing() {
        let offline = Session::new("http://127.0.0.1:1", &"a".repeat(43)).unwrap();
        let mut days = week_days();
        days[1] = vec![Range { start: 540, end: 660 }, Range { start: 600, end: 720 }];
        let week = Week { zone: "UTC".into(), days };
        assert_eq!(save_week(&offline, FIRST, &week), Err(Fail::Said("Overlaps other hours on this day".into())));
        let mut days = week_days();
        days[0] = vec![Range { start: 700, end: 600 }];
        let week = Week { zone: "UTC".into(), days };
        assert_eq!(save_week(&offline, FIRST, &week), Err(Fail::Said("Must end after it starts".into())));
        let date = date(NaiveDate::from_ymd_opt(2026, 12, 28).unwrap(), vec![Range { start: 660, end: 600 }]);
        assert_eq!(save_date(&offline, FIRST, &date, false), Err(Fail::Said("Must end after it starts".into())));
    }

    #[test]
    fn every_save_names_the_set_it_is_for() {
        let day = NaiveDate::from_ymd_opt(2026, 12, 28).unwrap();
        let sent = |body: &'static str, job: &dyn Fn(&Session)| {
            let (at, asked) = one_asked("200 OK", body);
            job(&Session::new(&at, &"a".repeat(43)).unwrap());
            serde_json::from_str::<Value>(&asked.recv().unwrap()).unwrap()["args"].clone()
        };
        let week = Week { zone: "UTC".into(), days: week_days() };
        assert_eq!(sent("{}", &|s| drop(save_week(s, "hrs_1", &week)))["hours_id"], "hrs_1");
        assert_eq!(sent("{}", &|s| drop(read_week(s, "hrs_1")))["hours_id"], "hrs_1");
        assert_eq!(sent("{}", &|s| drop(read_dates(s, "hrs_1")))["hours_id"], "hrs_1");
        assert_eq!(sent("{}", &|s| drop(remove_date(s, "hrs_1", day)))["hours_id"], "hrs_1");
        let saved = sent("{}", &|s| drop(save_date(s, "hrs_1", &date(day, vec![]), true)));
        assert_eq!((&saved["hours_id"], &saved["all_hours"]), (&json!("hrs_1"), &json!(true)));
    }

    #[test]
    fn sets_read_with_who_uses_them_and_say_done_only_when_done() {
        let body = r#"{"result":[{"id":"first","name":"Working hours","event_types":[{"id":"e","title":"Intro\ncall"}]},{"id":"hrs_1","name":"Evenings","event_types":[]}]}"#;
        let sets = read_sets(&answers("200 OK", body)).unwrap();
        assert_eq!(sets[0], Set { id: FIRST.into(), name: "Working hours".into(), used_by: vec!["Intro call".into()] });
        assert_eq!(sets[1], Set { id: "hrs_1".into(), name: "Evenings".into(), used_by: vec![] });
        assert_eq!(add_set(&answers("200 OK", r#"{"result":{"id":"hrs_2","name":"Late"}}"#), "Late", FIRST), Ok("hrs_2".into()));
        assert_eq!(remove_set(&answers("200 OK", r#"{"result":{"id":"hrs_1","deleted":true}}"#), &sets[1], None), Ok("Evenings deleted".into()));
        assert_eq!(remove_set(&answers("200 OK", r#"{"result":{"status":"no"}}"#), &sets[1], Some(FIRST)), Err(Fail::Away));
    }

    #[test]
    fn typed_fields_and_dates_read_or_say_why_not() {
        let row = |a: &str, b: &str| (a.to_string(), b.to_string());
        let (read, problems) = ranges(&[row("9:00", "17:00"), row("late", "18:00")], false);
        assert_eq!(read[0], NINE_TO_FIVE);
        assert_eq!(problems, vec![None::<&str>, Some("Write a time like 17:00")]);
        assert_eq!(ranges(&[row("9:00 AM", "5:00 PM"), row("4:00 PM", "6:00 PM")], true).1[1], Some("Overlaps other hours on this day"));
        let today = NaiveDate::from_ymd_opt(2026, 12, 28).unwrap();
        let ymd = |y, m, d| NaiveDate::from_ymd_opt(y, m, d);
        assert_eq!(typed_date("Friday 29 January", today), ymd(2027, 1, 29));
        assert_eq!(typed_date("29 jan", today), ymd(2027, 1, 29));
        assert_eq!(typed_date("28 December", today), ymd(2026, 12, 28));
        assert_eq!(typed_date("2027-02-03", today), ymd(2027, 2, 3));
        for bad in ["2026-12-27", "27 December 2026", "31 February", "January", ""] {
            assert_eq!(typed_date(bad, today), None, "{bad}");
        }
    }
}
