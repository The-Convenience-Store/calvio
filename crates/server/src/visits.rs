//! Visits to booking pages, from the daily totals. Counting them stays in TypeScript.

use serde::{Deserialize, Serialize};
use slots::DAY;
use wasm_bindgen::JsValue;

use crate::d1::{D1Database, num, rows};
use crate::{by_name, iso_day};

const KEEP_DAYS: i64 = 100;
/// A tag is named only from this many visits, since a tag made for one person would say who came.
const TAG_FROM: i64 = 5;
/// With this much minimum notice (minutes) nothing is ever free in the next 7 days, so there's no number to give.
const NEVER_SOON: i64 = 7 * 24 * 60;

#[derive(Deserialize)]
pub struct Link {
    pub id: String,
    pub min_notice: i64,
}
impl Link {
    fn hidden(&self) -> bool {
        self.min_notice >= NEVER_SOON
    }
}

#[derive(Deserialize)]
struct Row {
    event_type_id: String,
    kind: String,
    source: String,
    visits: i64,
    no_time: i64,
    picked: i64,
    booked: i64,
}

#[derive(Serialize)]
pub struct Counts {
    total: i64,
    picked_time: i64,
    booked: i64,
    no_free_time: Option<i64>,
}

#[derive(Serialize)]
pub struct All {
    #[serde(flatten)]
    counts: Counts,
    sources: Vec<Source>,
}

#[derive(Serialize)]
struct Source {
    kind: String,
    name: Option<String>,
    visits: i64,
    picked_time: i64,
    booked: i64,
}

pub struct Visited<'a> {
    rows: Vec<Row>,
    links: &'a [Link],
}

/// The totals for these links between two days (both as UTC midnight of the date, both included), each step capped at the one before.
async fn totals(db: &D1Database, links: &[Link], from: i64, to: i64) -> Result<Vec<Row>, JsValue> {
    let ids = serde_json::json!(links.iter().map(|l| &l.id).collect::<Vec<_>>()).to_string();
    let mut list: Vec<Row> = rows(
        db,
        "SELECT event_type_id, kind, source, SUM(visits) AS visits, SUM(no_time) AS no_time, SUM(picked) AS picked, SUM(booked) AS booked FROM visits
    WHERE event_type_id IN (SELECT value FROM json_each(?1)) AND day BETWEEN ?2 AND ?3 GROUP BY event_type_id, kind, source",
        &[ids.into(), day(from), day(to)],
    )
    .await?;
    for r in &mut list {
        r.picked = r.picked.min(r.visits);
        r.booked = r.booked.min(r.picked);
    }
    Ok(list)
}

fn day(ms: i64) -> JsValue {
    num(ms / DAY)
}

fn counts<'a>(list: impl Iterator<Item = &'a Row>, links: &[Link], none: bool) -> Counts {
    let mut c = Counts { total: 0, picked_time: 0, booked: 0, no_free_time: (!none).then_some(0) };
    for r in list {
        c.total += r.visits;
        c.picked_time += r.picked;
        c.booked += r.booked;
        if !links.iter().any(|l| l.id == r.event_type_id && l.hidden()) {
            c.no_free_time = c.no_free_time.map(|n| n + r.no_time);
        }
    }
    c
}

fn all(list: &[&Row], links: &[Link]) -> All {
    let mut named: Vec<Source> = Vec::new();
    for r in list {
        match named.iter_mut().find(|s| s.kind == r.kind && s.name.as_ref() == Some(&r.source)) {
            Some(s) => s.add(r.visits, r.picked, r.booked),
            None => named.push(Source { kind: r.kind.clone(), name: Some(r.source.clone()), visits: r.visits, picked_time: r.picked, booked: r.booked }),
        }
    }
    // One line for a name, whether the page saw it as a site or a link carried it.
    let mut sources: Vec<Source> = Vec::new();
    for mut s in named {
        if s.kind == "tag" && s.visits < TAG_FROM {
            s.kind = "other".into();
        }
        let has_name = s.kind == "tag" || s.kind == "site";
        s.name = s.name.filter(|_| has_name);
        match sources.iter_mut().find(|at| at.name == s.name && (has_name || at.kind == s.kind)) {
            Some(at) => {
                if s.kind == "site" {
                    at.kind = s.kind;
                }
                at.add(s.visits, s.picked_time, s.booked);
            }
            None => sources.push(s),
        }
    }
    sources.retain(|s| s.visits != 0);
    let name = |s: &Source| s.name.clone().unwrap_or_else(|| "null".into());
    sources.sort_by(|a, b| b.visits.cmp(&a.visits).then_with(|| by_name(&name(a), &name(b))));
    let none = !links.is_empty() && links.iter().all(Link::hidden);
    All { counts: counts(list.iter().copied(), links, none), sources }
}

impl Source {
    fn add(&mut self, visits: i64, picked: i64, booked: i64) {
        self.visits += visits;
        self.picked_time += picked;
        self.booked += booked;
    }
}

impl Visited<'_> {
    pub fn all(&self) -> All {
        all(&self.rows.iter().collect::<Vec<_>>(), self.links)
    }

    pub fn of(&self, id: &str) -> Counts {
        let none = self.links.iter().any(|l| l.id == id && l.hidden());
        counts(self.rows.iter().filter(|r| r.event_type_id == id), self.links, none)
    }
}

/// The visits between two days, and the days counting stopped on. The number is the server's, whoever's links were asked for.
pub async fn report<'a>(db: &D1Database, links: &'a [Link], from: i64, to: i64, most: Option<i64>) -> Result<(Visited<'a>, Vec<String>), JsValue> {
    #[derive(Deserialize)]
    struct Full {
        day: i64,
    }
    let visited = Visited { rows: totals(db, links, from, to).await?, links };
    let full: Vec<Full> = match most.filter(|n| *n != 0) {
        Some(n) => rows(db, "SELECT day FROM visit_days WHERE day BETWEEN ? AND ? AND n >= ? ORDER BY day", &[day(from), day(to), num(n)]).await?,
        None => Vec::new(),
    };
    Ok((visited, full.iter().map(|f| iso_day(f.day * DAY)).collect()))
}

#[derive(Serialize)]
pub struct Exported {
    event_type_id: String,
    #[serde(flatten)]
    all: All,
}

pub async fn export(db: &D1Database, owner_id: &str, now: i64) -> Result<Vec<Exported>, JsValue> {
    let links: Vec<Link> = rows(db, "SELECT id, min_notice FROM event_types WHERE user_id = ? ORDER BY rowid", &[owner_id.into()]).await?;
    let today = now.div_euclid(DAY) * DAY;
    let list = totals(db, &links, today - KEEP_DAYS * DAY, today + DAY).await?;
    Ok(links
        .iter()
        .map(|l| {
            let mine: Vec<&Row> = list.iter().filter(|r| r.event_type_id == l.id).collect();
            Exported { event_type_id: l.id.clone(), all: all(&mine, std::slice::from_ref(l)) }
        })
        .filter(|e| e.all.counts.total != 0)
        .collect())
}
