//! Visits to booking pages, from the daily totals. Counting them stays in TypeScript.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use slots::DAY;
use wasm_bindgen::JsValue;

use crate::d1::{D1Database, num, rows};
use crate::{iso_day, most_first};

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

pub struct Visited {
    pub all: All,
    each: HashMap<String, Counts>,
    /// For the ones nobody visited.
    hidden: HashSet<String>,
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

impl Counts {
    /// Hidden: there's no number of visits without a free time to give.
    fn none(hidden: bool) -> Self {
        Self { total: 0, picked_time: 0, booked: 0, no_free_time: (!hidden).then_some(0) }
    }
    fn add(&mut self, r: &Row, hidden: bool) {
        self.total += r.visits;
        self.picked_time += r.picked;
        self.booked += r.booked;
        if !hidden {
            self.no_free_time = self.no_free_time.map(|n| n + r.no_time);
        }
    }
}

fn hidden(links: &[Link]) -> HashSet<String> {
    links.iter().filter(|l| l.hidden()).map(|l| l.id.clone()).collect()
}

fn all(list: &[&Row], links: usize, hidden: &HashSet<String>) -> All {
    let mut counts = Counts::none(links > 0 && hidden.len() == links);
    let (mut named, mut at): (Vec<Source>, HashMap<_, usize>) = (Vec::new(), HashMap::new());
    for r in list {
        counts.add(r, hidden.contains(&r.event_type_id));
        let i = *at.entry((&r.kind, &r.source)).or_insert(named.len());
        if i == named.len() {
            named.push(Source { kind: r.kind.clone(), name: Some(r.source.clone()), visits: 0, picked_time: 0, booked: 0 });
        }
        named[i].add(r.visits, r.picked, r.booked);
    }
    // One line for a name, whether the page saw it as a site or a link carried it.
    let (mut sources, mut at): (Vec<Source>, HashMap<_, usize>) = (Vec::new(), HashMap::new());
    for mut s in named {
        if s.kind == "tag" && s.visits < TAG_FROM {
            s.kind = "other".into();
        }
        let has_name = s.kind == "tag" || s.kind == "site";
        s.name = s.name.filter(|_| has_name);
        let i = *at.entry((has_name, s.name.clone().unwrap_or_else(|| s.kind.clone()))).or_insert(sources.len());
        if i == sources.len() {
            sources.push(s);
            continue;
        }
        sources[i].add(s.visits, s.picked_time, s.booked);
        if s.kind == "site" {
            sources[i].kind = s.kind;
        }
    }
    sources.retain(|s| s.visits != 0);
    All { counts, sources: most_first(sources, |s| (s.visits, s.name.as_deref().unwrap_or("null"))) }
}

impl Source {
    fn add(&mut self, visits: i64, picked: i64, booked: i64) {
        self.visits += visits;
        self.picked_time += picked;
        self.booked += booked;
    }
}

impl Visited {
    fn new(rows: &[Row], links: &[Link]) -> Self {
        let (hidden, mut each) = (hidden(links), HashMap::new());
        for r in rows {
            let hidden = hidden.contains(&r.event_type_id);
            each.entry(r.event_type_id.clone()).or_insert_with(|| Counts::none(hidden)).add(r, hidden);
        }
        Self { all: all(&rows.iter().collect::<Vec<_>>(), links.len(), &hidden), each, hidden }
    }

    pub fn of(&mut self, id: &str) -> Counts {
        self.each.remove(id).unwrap_or_else(|| Counts::none(self.hidden.contains(id)))
    }
}

/// The visits between two days, and the days counting stopped on. The number is the server's, whoever's links were asked for.
pub async fn report(db: &D1Database, links: &[Link], from: i64, to: i64, most: Option<i64>) -> Result<(Visited, Vec<String>), JsValue> {
    #[derive(Deserialize)]
    struct Full {
        day: i64,
    }
    let visited = Visited::new(&totals(db, links, from, to).await?, links);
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
    let mut each: HashMap<&str, Vec<&Row>> = HashMap::new();
    for r in &list {
        each.entry(&r.event_type_id).or_default().push(r);
    }
    let hidden = hidden(&links);
    Ok(links
        .iter()
        .filter_map(|l| each.get(l.id.as_str()).map(|mine| (l, mine)))
        .map(|(l, mine)| {
            let own = hidden.get(&l.id).cloned().into_iter().collect();
            Exported { event_type_id: l.id.clone(), all: all(mine, 1, &own) }
        })
        .filter(|e| e.all.counts.total != 0)
        .collect())
}
