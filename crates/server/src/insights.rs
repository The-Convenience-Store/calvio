//! The owner's numbers, worked out from the bookings themselves, and the visits to their booking pages from the daily totals.

use std::collections::BTreeMap;

use futures_util::future::try_join3;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use slots::{DAY, Zone, local_day, zoned_to_utc};
use wasm_bindgen::prelude::*;

use crate::d1::{D1Database, num, rows};
use crate::{Tz, by_name, iso_day, json, need, parse, read_day, visits};

const QUARTER: i64 = 900_000;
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

#[derive(Deserialize)]
struct Quarter {
    q: i64,
    n: i64,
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
    let tz = Tz::new(&a.tz, a.now)?;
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
    let (counts, quarters, (visited, stopped_days)) =
        try_join3(rows::<Count>(&db, &counts, &bind), rows::<Quarter>(&db, &quarters, &bind[..4]), visits::report(&db, &links, from, to, a.most)).await?;

    let sum = |keep: &dyn Fn(&Count) -> bool| counts.iter().filter(|r| keep(r)).map(|r| r.n).sum::<i64>();
    let (over, no_shows) = (sum(&Count::held), sum(&Count::missed));

    let mut times = BTreeMap::new();
    for Quarter { q, n } in quarters {
        let wall = q * QUARTER + tz.offset(q * QUARTER);
        // 1 January 1970 was a Thursday.
        *times.entry(((wall.div_euclid(DAY) + 4).rem_euclid(7), wall.rem_euclid(DAY) / 3_600_000)).or_insert(0) += n;
    }
    let mut popular_times: Vec<_> = times.into_iter().map(|((weekday, hour), meetings)| Popular { weekday, hour, meetings }).collect();
    popular_times.sort_by_key(|t| -t.meetings);

    let of = |t: &EventType, keep: &dyn Fn(&Count) -> bool| sum(&|r| r.event_type_id == t.id && keep(r));
    // Ones nobody booked are listed too, unless they're deleted.
    let mut event_types: Vec<_> = types
        .iter()
        .map(|t| OfType {
            id: &t.id,
            title: &t.title,
            deleted: t.active == 0,
            bookings: of(t, &Count::booked),
            cancelled: of(t, &Count::cancelled),
            no_shows: of(t, &Count::missed),
            visits: visited.of(&t.id),
        })
        .filter(|t| !t.deleted || t.bookings > 0)
        .collect();
    event_types.sort_by(|x, y| y.bookings.cmp(&x.bookings).then_with(|| by_name(x.title, y.title)));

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
        visits: Visits { all: visited.all(), stopped_days },
        popular_times,
        event_types,
    })
}

/// For the account export: each event type over everything that's kept, under the same rules as the screen. Asked for all of them at once.
#[wasm_bindgen]
pub async fn visit_export(db: D1Database, owner_id: String, now: f64) -> Result<String, JsValue> {
    json(&visits::export(&db, &owner_id, now as i64).await?)
}
