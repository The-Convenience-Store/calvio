//! The owner's numbers, worked out from the bookings themselves, and the visits to their booking pages from the daily totals.

use std::collections::HashMap;

use futures_util::future::try_join3;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use slots::{DAY, Zone, local_day, zoned_to_utc};
use wasm_bindgen::prelude::*;

use crate::d1::{D1Database, num, pairs, rows};
use crate::{Tz, iso_day, json, most_first, need, parse, read_day, visits};

const QUARTER: i64 = 900_000;
const HOUR: i64 = 4 * QUARTER;
const MAX_DAYS: i64 = 366;
/// A rate from fewer meetings says nothing.
const RATE_FROM: i64 = 5;
const TYPES: &str = "SELECT id, title, active, min_notice FROM event_types WHERE ((user_id = ?1 AND (team_id IS NULL OR mode IS NULL)) OR id IN (SELECT event_type_id FROM event_type_hosts WHERE user_id = ?1)) AND (?2 IS NULL OR id = ?2)";

fn day_of(v: &Value) -> Result<i64, JsValue> {
    let day = v.as_str().and_then(read_day);
    need(day.is_some(), "Dates look like 2027-01-31", 400)?;
    Ok(day.unwrap_or_default())
}

#[derive(Deserialize)]
struct Ask {
    user_id: String,
    tz: String,
    from: Option<Value>,
    to: Option<Value>,
    event_type_id: Option<String>,
    now: i64,
    /// Visits counted in a day before counting stops. None: no end.
    most: Option<i64>,
}

#[derive(Deserialize)]
struct EventType {
    id: String,
    title: String,
    active: i64,
    min_notice: i64,
}

#[derive(Deserialize)]
struct Count {
    event_type_id: String,
    status: String,
    cancelled_by: Option<String>,
    over: i64,
    missed: i64,
    n: i64,
}
impl Count {
    fn cancelled(&self) -> bool {
        self.status == "cancelled"
    }
    fn booked(&self) -> bool {
        self.status != "declined"
    }
    fn held(&self) -> bool {
        self.status == "confirmed" && self.over != 0
    }
    fn missed(&self) -> bool {
        self.held() && self.missed != 0
    }
    fn by(&self, who: &str) -> bool {
        self.cancelled() && self.cancelled_by.as_deref() == Some(who)
    }
}

#[derive(Serialize)]
struct Report<'a> {
    from: String,
    to: String,
    timezone: &'a str,
    bookings: i64,
    cancelled: Cancelled,
    declined: i64,
    no_shows: NoShows,
    visits: Visits,
    popular_times: Vec<Popular>,
    event_types: Vec<OfType<'a>>,
}
#[derive(Serialize)]
struct Cancelled {
    total: i64,
    by_you: i64,
    by_guests: i64,
    unconfirmed: i64,
}
#[derive(Serialize)]
struct NoShows {
    total: i64,
    meetings_over: i64,
    percent: Option<i64>,
}
#[derive(Serialize)]
struct Visits {
    #[serde(flatten)]
    all: visits::All,
    stopped_days: Vec<String>,
}
#[derive(Serialize)]
struct Popular {
    weekday: i64,
    hour: i64,
    meetings: i64,
}
#[derive(Serialize)]
struct OfType<'a> {
    id: &'a str,
    title: &'a str,
    deleted: bool,
    bookings: i64,
    cancelled: i64,
    no_shows: i64,
    visits: visits::Counts,
}

/// Whole days in the owner's timezone, both ends included, matched on when each meeting starts. The last 30 days unless told otherwise.
#[wasm_bindgen]
pub async fn insights(db: D1Database, ask: String) -> Result<String, JsValue> {
    let a: Ask = parse(&ask)?;
    let tz = Tz(a.tz.as_str().into());
    let today = || local_day(&tz, a.now);
    let to = match (&a.to, &a.from) {
        (Some(to), _) => day_of(to)?,
        (None, Some(from)) => today().max(day_of(from)?),
        (None, None) => today(),
    };
    let from = a.from.as_ref().map_or(Ok(to - 29 * DAY), day_of)?;
    need(from <= to, "The first day must be on or before the last day", 400)?;
    need((to - from) / DAY < MAX_DAYS, &format!("Choose {MAX_DAYS} days or fewer"), 400)?;

    let one = a.event_type_id.as_deref().map_or(JsValue::NULL, JsValue::from_str);
    let me = JsValue::from_str(&a.user_id);
    let types: Vec<EventType> = rows(&db, TYPES, &[me.clone(), one.clone()]).await?;
    need(one.is_null() || !types.is_empty(), "No event type with that id", 404)?;

    let bind = [me, num(zoned_to_utc(&tz, from)), num(zoned_to_utc(&tz, to + DAY)), one, num(a.now)];
    // The named index keeps both counts to this owner's rows in these dates, however many bookings the server holds.
    let count = |cols: &str, statuses: &str, group: &str| {
        format!(
            "SELECT {cols}, COUNT(*) AS n FROM bookings INDEXED BY bookings_user_time
    WHERE user_id = ?1 AND start_utc >= ?2 AND start_utc < ?3 AND (?4 IS NULL OR event_type_id = ?4) AND status IN ({statuses}) GROUP BY {group}"
        )
    };
    let counts = count(
        "event_type_id, status, cancelled_by, end_utc <= ?5 AS over, no_show_at IS NOT NULL AS missed",
        "'confirmed', 'cancelled', 'declined'",
        "event_type_id, status, cancelled_by, over, missed",
    );
    let quarters = count(&format!("start_utc / {QUARTER} AS q"), "'confirmed'", "q");
    let links: Vec<visits::Link> = types.iter().map(|t| visits::Link { id: t.id.clone(), min_notice: t.min_notice }).collect();
    let (counts, quarters, (mut visited, stopped_days)) =
        try_join3(rows::<Count>(&db, &counts, &bind), pairs(&db, &quarters, &bind[..4]), visits::report(&db, &links, from, to, a.most)).await?;

    let sum = |keep: &dyn Fn(&Count) -> bool| counts.iter().filter(|r| keep(r)).map(|r| r.n).sum::<i64>();
    let (over, no_shows) = (sum(&Count::held), sum(&Count::missed));

    // An hour of the week each, from Sunday at midnight.
    let mut times = [0; 7 * 24];
    if let Some((q, _)) = quarters.first() {
        tz.known(q * QUARTER)?;
    }
    // The offset is asked once a day, not for every quarter, unless the clocks change that day.
    let (mut day, mut offset) = (i64::MIN, None);
    for (q, n) in quarters {
        let ms = q * QUARTER;
        if ms.div_euclid(DAY) != day {
            day = ms.div_euclid(DAY);
            offset = Some(tz.offset(day * DAY)).filter(|o| *o == tz.offset((day + 1) * DAY));
        }
        let wall = ms + offset.unwrap_or_else(|| tz.offset(ms));
        // 1 January 1970 was a Thursday.
        times[(wall.div_euclid(HOUR) + 4 * 24).rem_euclid(7 * 24) as usize] += n;
    }
    let mut popular_times: Vec<_> =
        (0..).zip(times).filter(|(_, n)| *n > 0).map(|(at, meetings)| Popular { weekday: at / 24, hour: at % 24, meetings }).collect();
    popular_times.sort_by_key(|t| -t.meetings);

    let mut each: HashMap<&str, [i64; 3]> = HashMap::new();
    for r in &counts {
        let of = each.entry(&r.event_type_id).or_default();
        for (n, keep) in of.iter_mut().zip([r.booked(), r.cancelled(), r.missed()]) {
            *n += if keep { r.n } else { 0 };
        }
    }
    // Ones nobody booked are listed too, unless they're deleted.
    let event_types: Vec<_> = types
        .iter()
        .map(|t| {
            let [bookings, cancelled, no_shows] = each.get(t.id.as_str()).copied().unwrap_or_default();
            OfType { id: &t.id, title: &t.title, deleted: t.active == 0, bookings, cancelled, no_shows, visits: visited.of(&t.id) }
        })
        .filter(|t| !t.deleted || t.bookings > 0)
        .collect();
    let event_types = most_first(event_types, |t| (t.bookings, t.title));

    json(&Report {
        from: iso_day(from),
        to: iso_day(to),
        timezone: &a.tz,
        bookings: sum(&Count::booked),
        cancelled: Cancelled {
            total: sum(&Count::cancelled),
            by_you: sum(&|r| r.by("owner")),
            by_guests: sum(&|r| r.by("guest")),
            unconfirmed: sum(&|r| r.by("unconfirmed")),
        },
        declined: sum(&|r| !r.booked()),
        no_shows: NoShows { total: no_shows, meetings_over: over, percent: (over >= RATE_FROM).then(|| (200 * no_shows + over) / (2 * over)) },
        visits: Visits { all: visited.all, stopped_days },
        popular_times,
        event_types,
    })
}

/// For the account export: each event type over everything that's kept, under the same rules as the screen. Asked for all of them at once.
#[wasm_bindgen]
pub async fn visit_export(db: D1Database, owner_id: String, now: f64) -> Result<String, JsValue> {
    json(&visits::export(&db, &owner_id, now as i64).await?)
}
