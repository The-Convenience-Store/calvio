//! Busy times from calendar text (iCalendar, RFC 5545), as `CalDAV` servers send it.
//!
//! The text comes from servers we don't control, so nothing here trusts it: every value is checked, repeats are
//! expanded only for the rules read exactly, and anything else is refused. A refusal blocks the owner's times
//! rather than risk a double booking.

use crate::{DAY, Zone, zoned_to_utc};

/// Timezone offsets: the owner's, and any named zone the platform knows.
pub trait Zones {
    fn owner(&self, ms: i64) -> i64;
    fn named(&self, name: &str, ms: i64) -> Option<i64>;
}

/// Why calendar text couldn't be read.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Unread {
    Text = 1,
    Time = 2,
    Repeat = 3,
    TooMany = 4,
}

/// Repeats are walked from their first time; past this much work in one calendar the answer isn't worth the wait.
const MAX_PERIODS: i64 = 2_000_000;
/// More events than any real calendar holds in a booking window; past this the text isn't parsed further.
const MAX_EVENTS: usize = 20_000;
/// Extra and removed dates (RDATE, EXDATE) in one calendar. Each costs several timezone lookups, so they're capped like events.
const MAX_DATES: usize = 20_000;
/// The most any timezone is off UTC, for holding an event whose zone can't be read.
const WIDEST: i64 = 14 * 3_600_000;
/// Ten years, longer than any real event. A DURATION past this can't be read, so its event holds time instead of overflowing.
const MAX_DAYS: i64 = 3650;

#[derive(Clone, Debug, PartialEq, Eq)]
enum Tz {
    Utc,
    /// Floating times and whole days are in the owner's timezone.
    Owner,
    Named(String),
}

struct In<'a, Z: Zones>(&'a Z, &'a Tz);
impl<Z: Zones> Zone for In<'_, Z> {
    fn offset(&self, ms: i64) -> i64 {
        match self.1 {
            Tz::Utc => 0,
            Tz::Owner => self.0.owner(ms),
            // Unknown names are refused when the event is read, so this fallback isn't reached.
            Tz::Named(n) => self.0.named(n, ms).unwrap_or_else(|| self.0.owner(ms)),
        }
    }
}

#[derive(Clone, Debug)]
struct Time {
    /// Wall-clock time as if it were UTC.
    wall: i64,
    tz: Tz,
    whole_day: bool,
}

impl Time {
    fn utc(&self, z: &impl Zones, wall: i64) -> i64 {
        zoned_to_utc(&In(z, &self.tz), wall)
    }
}

struct Prop {
    name: String,
    params: Vec<(String, String)>,
    value: String,
}

impl Prop {
    fn param(&self, key: &str) -> Option<&str> {
        self.params.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
    }
}

/// One content line: NAME;PARAM=value;PARAM="quoted":value. None when it isn't one.
fn prop(line: &str) -> Option<Prop> {
    let end = line.find([';', ':'])?;
    let name = &line[..end];
    if name.is_empty() || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        return None;
    }
    let mut rest = &line[end..];
    let mut params = Vec::new();
    while let Some(r) = rest.strip_prefix(';') {
        let eq = r.find('=')?;
        let key = r[..eq].to_ascii_uppercase();
        let r = &r[eq + 1..];
        let (value, after) = if let Some(q) = r.strip_prefix('"') {
            let close = q.find('"')?;
            (&q[..close], &q[close + 1..])
        } else {
            let stop = r.find([';', ':'])?;
            (&r[..stop], &r[stop..])
        };
        params.push((key, value.to_string()));
        rest = after;
    }
    Some(Prop { name: name.to_ascii_uppercase(), params, value: rest.strip_prefix(':')?.to_string() })
}

/// Each VEVENT's own properties, unfolded. Alarms and other blocks inside an event are skipped.
fn events(text: &str) -> Vec<Vec<Prop>> {
    let mut lines: Vec<String> = Vec::new();
    for raw in text.split('\n') {
        let raw = raw.strip_suffix('\r').unwrap_or(raw);
        match (raw.strip_prefix([' ', '\t']), lines.last_mut()) {
            (Some(more), Some(last)) => last.push_str(more),
            _ => lines.push(raw.to_string()),
        }
    }
    let (mut out, mut cur, mut depth) = (Vec::new(), None::<Vec<Prop>>, 0u32);
    for line in &lines {
        let upper = line.to_ascii_uppercase();
        if upper == "BEGIN:VEVENT" {
            (cur, depth) = (Some(Vec::new()), 0);
        } else if upper == "END:VEVENT" && depth == 0 {
            out.extend(cur.take());
        } else if let Some(ev) = cur.as_mut() {
            if upper.starts_with("BEGIN:") {
                depth += 1;
            } else if upper.starts_with("END:") {
                depth = depth.saturating_sub(1);
            } else if depth == 0 {
                ev.extend(prop(line));
            }
        }
    }
    out
}

#[must_use]
pub fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

#[must_use]
pub fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

fn month_len(y: i64, m: i64) -> i64 {
    days_from_civil(y + i64::from(m == 12), m % 12 + 1, 1) - days_from_civil(y, m, 1)
}

/// 0 = Sunday, as the slot engine counts.
fn weekday(day: i64) -> i64 {
    (day + 4).rem_euclid(7)
}

fn digits(s: &str) -> Option<i64> {
    // By hand rather than str::parse, which brings a large float-aware parser into the wasm.
    (!s.is_empty() && s.len() <= 9).then_some(())?;
    s.bytes().try_fold(0i64, |n, b| b.is_ascii_digit().then(|| n * 10 + i64::from(b - b'0')))
}

/// A DATE (whole day) or DATE-TIME. Whole days and floating times are in the owner's timezone.
fn time(value: &str, tzid: Option<&str>) -> Result<Time, Unread> {
    let v = value.trim();
    if !v.is_ascii() {
        return Err(Unread::Time);
    }
    let (date, rest) = v.split_at_checked(8).ok_or(Unread::Time)?;
    let (y, m, d) = (digits(&date[..4]), digits(&date[4..6]), digits(&date[6..]));
    let (Some(y), Some(m), Some(d)) = (y, m, d) else { return Err(Unread::Time) };
    if !(1..=12).contains(&m) || d < 1 || d > month_len(y, m) {
        return Err(Unread::Time);
    }
    let day = days_from_civil(y, m, d) * DAY;
    if rest.is_empty() {
        return Ok(Time { wall: day, tz: Tz::Owner, whole_day: true });
    }
    let t = rest.strip_prefix('T').ok_or(Unread::Time)?;
    let (clock, utc) = t.strip_suffix('Z').map_or((t, false), |c| (c, true));
    if clock.len() != 6 {
        return Err(Unread::Time);
    }
    let (Some(hh), Some(mm), Some(ss)) = (digits(&clock[..2]), digits(&clock[2..4]), digits(&clock[4..])) else { return Err(Unread::Time) };
    if hh > 23 || mm > 59 || ss > 60 {
        return Err(Unread::Time);
    }
    let tz = if utc { Tz::Utc } else { tzid.map_or(Tz::Owner, |n| Tz::Named(n.to_string())) };
    Ok(Time { wall: day + ((hh * 60 + mm) * 60 + ss.min(59)) * 1000, tz, whole_day: false })
}

fn times(p: &Prop) -> Result<Vec<Time>, Unread> {
    if p.param("VALUE").is_some_and(|v| v.eq_ignore_ascii_case("PERIOD")) {
        return Err(Unread::Repeat);
    }
    p.value.split(',').map(|v| time(v, p.param("TZID"))).collect()
}

/// ISO 8601 duration as in iCalendar: [+-]P[nW][nD][T[nH][nM][nS]]. Days and weeks come back apart from the clock part,
/// since a day is a calendar day, not 24 hours, across a daylight saving change.
fn duration(v: &str) -> Option<(i64, i64)> {
    let v = v.trim();
    let (sign, v) = match v.as_bytes().first()? {
        b'-' => (-1, &v[1..]),
        b'+' => (1, &v[1..]),
        _ => (1, v),
    };
    let mut rest = v.strip_prefix('P')?;
    let (mut days, mut ms, mut clock, mut any) = (0i64, 0i64, false, false);
    while !rest.is_empty() {
        if let Some(r) = rest.strip_prefix('T') {
            if clock {
                return None;
            }
            (clock, rest) = (true, r);
            continue;
        }
        let n_end = rest.find(|c: char| !c.is_ascii_digit())?;
        let n = digits(&rest[..n_end])?;
        match (clock, rest.as_bytes()[n_end]) {
            (false, b'W') => days += n * 7,
            (false, b'D') => days += n,
            (true, b'H') => ms += n * 3_600_000,
            (true, b'M') => ms += n * 60_000,
            (true, b'S') => ms += n * 1000,
            _ => return None,
        }
        // Checked after every unit, since they can repeat until the total wraps.
        if days > MAX_DAYS || ms > MAX_DAYS * DAY {
            return None;
        }
        (rest, any) = (&rest[n_end + 1..], true);
    }
    any.then_some((sign * days, sign * ms))
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Freq {
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

#[derive(Debug)]
struct Rule {
    freq: Freq,
    interval: i64,
    count: Option<i64>,
    until: Option<Time>,
    /// (which one in the month, counting from the end when negative, 0 for every; weekday 0 = Sunday)
    by_day: Vec<(i64, i64)>,
    by_month_day: Vec<i64>,
    by_month: Vec<i64>,
    week_start: i64,
}

const WEEKDAYS: [&str; 7] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/// A two-letter weekday, 0 = Sunday.
fn weekday_named(s: &str) -> Option<i64> {
    WEEKDAYS.iter().position(|w| w.eq_ignore_ascii_case(s)).and_then(|i| i64::try_from(i).ok())
}

/// A BY* list without repeats. One longer than every distinct value it could hold is refused, so a padded rule can't make each period slow.
fn list<T: Ord>(v: &str, max: usize, one: impl Fn(&str) -> Option<T>) -> Result<Vec<T>, Unread> {
    if v.split(',').count() > max {
        return Err(Unread::Repeat);
    }
    let mut xs = v.split(',').map(|x| one(x.trim()).ok_or(Unread::Repeat)).collect::<Result<Vec<T>, Unread>>()?;
    xs.sort_unstable();
    xs.dedup();
    Ok(xs)
}

fn signed(s: &str) -> Option<i64> {
    match s.strip_prefix('-') {
        Some(r) => digits(r).map(|n| -n),
        None => digits(s.strip_prefix('+').unwrap_or(s)),
    }
}

/// Reads a repeat rule, refusing any part that isn't read exactly.
fn rule(v: &str, tzid: Option<&str>) -> Result<Rule, Unread> {
    let mut r = Rule { freq: Freq::Daily, interval: 1, count: None, until: None, by_day: vec![], by_month_day: vec![], by_month: vec![], week_start: 1 };
    let mut freq = None;
    for part in v.trim().split(';').filter(|p| !p.is_empty()) {
        let (k, val) = part.split_once('=').ok_or(Unread::Repeat)?;
        match k.to_ascii_uppercase().as_str() {
            "FREQ" => {
                freq = Some(match val.to_ascii_uppercase().as_str() {
                    "DAILY" => Freq::Daily,
                    "WEEKLY" => Freq::Weekly,
                    "MONTHLY" => Freq::Monthly,
                    "YEARLY" => Freq::Yearly,
                    _ => return Err(Unread::Repeat),
                });
            }
            "INTERVAL" => r.interval = digits(val).filter(|n| (1..=10_000).contains(n)).ok_or(Unread::Repeat)?,
            "COUNT" => r.count = Some(digits(val).filter(|&n| n >= 1).ok_or(Unread::Repeat)?),
            "UNTIL" => r.until = Some(time(val, tzid)?),
            "WKST" => r.week_start = weekday_named(val).ok_or(Unread::Repeat)?,
            "BYDAY" => {
                r.by_day = list(val, 7 * 11, |d| {
                    let (n, w) = d.split_at_checked(d.len().checked_sub(2)?)?;
                    let wd = weekday_named(w)?;
                    let n = if n.is_empty() { 0 } else { signed(n).filter(|n| *n != 0 && n.abs() <= 5)? };
                    Some((n, wd))
                })?;
            }
            "BYMONTHDAY" => r.by_month_day = list(val, 62, |d| signed(d).filter(|n| *n != 0 && n.abs() <= 31))?,
            "BYMONTH" => r.by_month = list(val, 12, |m| digits(m).filter(|m| (1..=12).contains(m)))?,
            _ => return Err(Unread::Repeat),
        }
    }
    r.freq = freq.ok_or(Unread::Repeat)?;
    if r.count.is_some() && r.until.is_some() {
        return Err(Unread::Repeat);
    }
    let ordinals = r.by_day.iter().any(|&(n, _)| n != 0);
    let fine = match r.freq {
        Freq::Daily => !ordinals,
        Freq::Weekly => !ordinals && r.by_month_day.is_empty(),
        Freq::Monthly => true,
        Freq::Yearly => !r.by_month.is_empty() || (r.by_day.is_empty() && r.by_month_day.is_empty()),
    };
    if fine { Ok(r) } else { Err(Unread::Repeat) }
}

/// The days of one month a monthly or yearly rule picks, in order.
fn month_days(r: &Rule, y: i64, m: i64, first_dom: i64) -> Vec<i64> {
    let (start, len) = (days_from_civil(y, m, 1), month_len(y, m));
    let by_md = |dom: i64| r.by_month_day.iter().any(|&n| if n > 0 { n == dom } else { len + 1 + n == dom });
    let by_d = |dom: i64| {
        let wd = weekday(start + dom - 1);
        r.by_day.iter().any(|&(n, w)| w == wd && (n == 0 || (n > 0 && (dom - 1) / 7 + 1 == n) || (n < 0 && (len - dom) / 7 + 1 == -n)))
    };
    (1..=len)
        .filter(|&dom| match (r.by_month_day.is_empty(), r.by_day.is_empty()) {
            (true, true) => dom == first_dom,
            (false, true) => by_md(dom),
            (true, false) => by_d(dom),
            (false, false) => by_md(dom) && by_d(dom),
        })
        .map(|dom| start + dom - 1)
        .collect()
}

/// Wall-clock starts of a repeating event that start before `stop_utc`, the first time included.
/// Starts with a wall time before `skip_wall` only count towards COUNT: they're skipped without the cost of a zone lookup.
/// Each day a period scans comes out of `budget`, shared by the whole calendar.
fn expand(z: &impl Zones, first: &Time, r: &Rule, skip_wall: i64, stop_utc: i64, budget: &mut i64) -> Result<Vec<i64>, Unread> {
    let (d0, tod) = (first.wall.div_euclid(DAY), first.wall.rem_euclid(DAY));
    let (y0, m0, dom0) = civil_from_days(d0);
    let until = r.until.as_ref().map(|u| u.utc(z, u.wall));
    let stop_day = (stop_utc + DAY).div_euclid(DAY) + 1;
    // Parts of the rule that narrow what the period gives. A yearly rule's months were already picked.
    let keep = |day: i64| {
        let (y, m, dom) = civil_from_days(day);
        let month_ok = r.by_month.is_empty() || r.freq == Freq::Yearly || r.by_month.contains(&m);
        let daily_ok = r.freq != Freq::Daily
            || ((r.by_day.is_empty() || r.by_day.iter().any(|&(_, w)| w == weekday(day)))
                && (r.by_month_day.is_empty() || r.by_month_day.iter().any(|&n| if n > 0 { n == dom } else { month_len(y, m) + 1 + n == dom })));
        month_ok && daily_ok
    };
    let mut out = vec![first.wall];
    let mut n = 1i64;
    for i in 0..MAX_PERIODS {
        if *budget <= 0 {
            return Err(Unread::TooMany);
        }
        let step = i * r.interval;
        let (period_start, days): (i64, Vec<i64>) = match r.freq {
            Freq::Daily => (d0 + step, vec![d0 + step]),
            Freq::Weekly => {
                let ws = d0 - (weekday(d0) - r.week_start).rem_euclid(7) + step * 7;
                let wds: Vec<i64> = if r.by_day.is_empty() { vec![weekday(d0)] } else { r.by_day.iter().map(|&(_, w)| w).collect() };
                let mut ds: Vec<i64> = wds.iter().map(|w| ws + (w - r.week_start).rem_euclid(7)).collect();
                ds.sort_unstable();
                ds.dedup();
                (ws, ds)
            }
            Freq::Monthly => {
                let mi = (m0 - 1) + step;
                let (y, m) = (y0 + mi.div_euclid(12), mi.rem_euclid(12) + 1);
                (days_from_civil(y, m, 1), month_days(r, y, m, dom0))
            }
            Freq::Yearly => {
                let y = y0 + step;
                let months = if r.by_month.is_empty() { vec![m0] } else { r.by_month.clone() };
                (days_from_civil(y, 1, 1), months.into_iter().flat_map(|m| month_days(r, y, m, dom0)).collect())
            }
        };
        // Charged by the days the period scans, not one per period: a yearly rule checks every day of the months it picks.
        *budget -= match r.freq {
            Freq::Daily | Freq::Weekly => 1,
            Freq::Monthly => 31,
            Freq::Yearly => 31 * i64::try_from(r.by_month.len().max(1)).unwrap_or(12),
        };
        if period_start > stop_day {
            return Ok(out);
        }
        for day in days.into_iter().filter(|&d| keep(d)) {
            let wall = day * DAY + tod;
            if wall <= first.wall {
                continue;
            }
            // Two days covers any gap between wall and UTC time, so such a start is before UNTIL and the stop.
            if wall < skip_wall && until.is_none_or(|u| wall + 2 * DAY < u) {
                if r.count.is_some_and(|c| n >= c) {
                    return Ok(out);
                }
                n += 1;
                continue;
            }
            let utc = first.utc(z, wall);
            if r.count.is_some_and(|c| n >= c) || until.is_some_and(|u| utc > u) || utc >= stop_utc {
                return Ok(out);
            }
            n += 1;
            out.push(wall);
        }
    }
    Err(Unread::TooMany)
}

struct Event {
    uid: String,
    start: Time,
    end: Option<Time>,
    length: Option<(i64, i64)>,
    rule: Option<Rule>,
    except: Vec<Time>,
    extra: Vec<Time>,
    moved: Option<Time>,
    free: bool,
}

/// Cancelled and free (transparent) events don't take time.
fn free(props: &[Prop]) -> bool {
    let is = |n: &str, v: &str| props.iter().find(|p| p.name == n).is_some_and(|p| p.value.trim().eq_ignore_ascii_case(v));
    is("STATUS", "CANCELLED") || is("TRANSP", "TRANSPARENT")
}

fn event(z: &impl Zones, props: &[Prop]) -> Result<Option<Event>, Unread> {
    let get = |n: &str| props.iter().find(|p| p.name == n);
    let moved = get("RECURRENCE-ID").map(|p| time(&p.value, p.param("TZID"))).transpose()?;
    let Some(s) = get("DTSTART") else { return Ok(None) };
    let start = time(&s.value, s.param("TZID"))?;
    let free = free(props);
    // One moved occurrence of a series stands alone, even if it repeats the series' rule.
    let rule = match (get("RRULE"), &moved) {
        (Some(p), None) => Some(rule(&p.value, s.param("TZID"))?),
        _ => None,
    };
    let mut except = Vec::new();
    let mut extra = Vec::new();
    for p in props {
        match p.name.as_str() {
            "EXDATE" => except.extend(times(p)?),
            "RDATE" => extra.extend(times(p)?),
            _ => {}
        }
    }
    let end = get("DTEND").map(|p| time(&p.value, p.param("TZID"))).transpose()?;
    // A zone the platform doesn't know (a Windows name, a server's own) can't be placed, so it is refused rather than guessed.
    let known = |t: &Time| !matches!(&t.tz, Tz::Named(n) if z.named(n, t.wall).is_none());
    if !std::iter::once(&start).chain(&end).chain(&moved).chain(&except).chain(&extra).all(known) {
        return Err(Unread::Time);
    }
    Ok(Some(Event {
        uid: get("UID").map_or_else(String::new, |p| p.value.trim().to_string()),
        end,
        // A length we can't read, or one that runs backwards, would drop the busy time, so the calendar is refused instead.
        length: get("DURATION").map(|p| duration(&p.value).filter(|&(d, ms)| d >= 0 && ms >= 0).ok_or(Unread::Time)).transpose()?,
        start,
        rule,
        except,
        extra,
        moved,
        free,
    }))
}

/// Where an event that can't be read exactly may be: its wall-clock times widened by the most any timezone is off UTC.
/// A repeat, or an end that can't be read, runs on to `to`; with no readable start it may be anywhere in the range.
fn bounds(props: &[Prop], from: i64, to: i64) -> (i64, i64) {
    let get = |n: &str| props.iter().find(|p| p.name == n);
    let at = |p: &Prop| time(&p.value, None).ok();
    let Some(first) = get("DTSTART").and_then(at) else { return (from, to) };
    if get("RDATE").is_some() {
        return (from, to);
    }
    let last = if get("RRULE").is_some() && get("RECURRENCE-ID").is_none() {
        None
    } else {
        match (get("DTEND"), get("DURATION")) {
            (Some(p), _) => at(p).map(|t| t.wall),
            (None, Some(p)) => {
                duration(&p.value).filter(|&(d, ms)| d >= 0 && ms >= 0).map(|(d, ms)| first.wall.saturating_add(d.saturating_mul(DAY)).saturating_add(ms))
            }
            (None, None) => Some(first.wall + if first.whole_day { DAY } else { 0 }),
        }
    };
    let start = first.wall.saturating_sub(WIDEST);
    last.map_or((start, to), |l| (start, l.max(first.wall).saturating_add(WIDEST)))
}

/// Busy (start, end) ranges in calendar text that overlap `from` to `to`, all UTC ms, sorted, and how many events
/// couldn't be read exactly. Free (transparent) and cancelled events don't count; moved and removed occurrences of a
/// series are honoured. An event that can't be read exactly holds all the time it may cover instead of being dropped,
/// so one odd invite doesn't take every time away and a misread one never frees any.
pub fn busy(z: &impl Zones, text: &str, from: i64, to: i64) -> (Vec<(i64, i64)>, usize) {
    let all = events(text);
    let dates: usize = all.iter().flatten().filter(|p| p.name == "RDATE" || p.name == "EXDATE").map(|p| p.value.split(',').count()).sum();
    // More than any real calendar holds: hold the whole range rather than spend the time reading it.
    if all.len() > MAX_EVENTS || dates > MAX_DATES {
        return (vec![(from, to)], all.len());
    }
    let mut held = Vec::new();
    let mut found = Vec::new();
    for props in all {
        match event(z, &props) {
            Ok(e) => found.extend(e),
            Err(_) if !free(&props) => held.push(bounds(&props, from, to)),
            Err(_) => {}
        }
    }
    // Occurrences replaced by their own event, by series.
    let mut replaced: Vec<(&str, i64)> = Vec::new();
    for e in &found {
        if let Some(m) = &e.moved {
            replaced.push((e.uid.as_str(), m.utc(z, m.wall)));
        }
    }
    // Sorted, so each series finds its own by search instead of a scan per event.
    replaced.sort_unstable();
    let mut out = Vec::new();
    // One budget for the whole calendar, so many small repeats can't add up to more than one big one.
    let mut budget = MAX_PERIODS;
    for e in found.iter().filter(|e| !e.free) {
        let first_utc = e.start.utc(z, e.start.wall);
        // How long one occurrence lasts on the wall clock, so starts that end well before `from` aren't looked at.
        let span = match (&e.end, e.length) {
            (Some(end), _) => end.wall.saturating_sub(e.start.wall),
            (None, Some((days, ms))) => days.saturating_mul(DAY).saturating_add(ms),
            (None, None) => DAY,
        }
        .max(0);
        let skip_wall = from.saturating_sub(2 * DAY).saturating_sub(span);
        let mut starts: Vec<(Time, bool)> = match e.rule.as_ref().map(|r| expand(z, &e.start, r, skip_wall, to, &mut budget)) {
            Some(Ok(walls)) => walls.into_iter().map(|w| (Time { wall: w, ..e.start.clone() }, true)).collect(),
            // A repeat too long to walk holds all time from its start, or all of it when extra dates may come before the start.
            Some(Err(_)) => {
                held.push(if e.extra.is_empty() { (e.start.wall.saturating_sub(WIDEST), to) } else { (from, to) });
                continue;
            }
            None => vec![(e.start.clone(), true)],
        };
        starts.extend(e.extra.iter().map(|t| (t.clone(), t.tz == e.start.tz && t.whole_day == e.start.whole_day)));
        let mut skip: Vec<i64> = e.except.iter().map(|t| t.utc(z, t.wall)).collect();
        if e.moved.is_none() {
            let at = replaced.partition_point(|r| r.0 < e.uid.as_str());
            skip.extend(replaced[at..].iter().take_while(|r| r.0 == e.uid).map(|r| r.1));
        }
        // Sorted, so each start checks it by search: many removed dates against many extra ones stays quick.
        skip.sort_unstable();
        for (t, same_zone) in starts {
            let s = t.utc(z, t.wall);
            if skip.binary_search(&s).is_ok() {
                continue;
            }
            let end = match (&e.end, e.length) {
                // In the same zone, the meeting keeps its wall-clock length, so it ends at the same local time.
                (Some(end), _) if same_zone && end.tz == e.start.tz && end.whole_day == e.start.whole_day => t.utc(z, t.wall + (end.wall - e.start.wall)),
                (Some(end), _) => s + (end.utc(z, end.wall) - first_utc),
                (None, Some((days, ms))) => t.utc(z, t.wall + days * DAY) + ms,
                (None, None) if t.whole_day => t.utc(z, t.wall + DAY),
                (None, None) => s,
            };
            if end > s && s < to && end > from {
                out.push((s, end));
            }
        }
    }
    let unread = held.len();
    out.extend(held.into_iter().map(|(s, e)| (s.max(from), e.min(to))).filter(|(s, e)| s < e));
    out.sort_unstable();
    out.dedup();
    (out, unread)
}
