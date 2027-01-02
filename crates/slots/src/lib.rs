//! Open booking times. Weekly wall-clock hours in the owner's timezone become UTC start times,
//! minus busy time, buffers, limits, group sessions and the daily cap. All times are UTC milliseconds.
//!
//! Timezone offsets come from the host (the Worker's own timezone data), so this crate carries no
//! timezone database and gives exactly the answers the platform does.
#![deny(unsafe_code)]
// Date maths reads best with y, m, d and friends.
#![allow(clippy::many_single_char_names, clippy::similar_names)]

pub mod answers;
pub mod ics;
pub mod series;
#[cfg(feature = "wasm")]
mod wasm;

pub const DAY: i64 = 86_400_000;
pub const MIN: i64 = 60_000;

/// Where to look up "how far is the owner's timezone from UTC at this instant". Swappable for tests.
pub trait Zone {
    fn offset(&self, ms: i64) -> i64;
}

/// UTC time of a wall-clock time (given as if it were UTC), checked twice across a daylight saving change.
/// A wall time skipped by a clock jump maps to the later reading, so it never lands on the day before.
pub fn zoned_to_utc(z: &impl Zone, wall: i64) -> i64 {
    let first = wall - z.offset(wall);
    let utc = wall - z.offset(first);
    if utc + z.offset(utc) == wall { utc } else { utc.max(first) }
}

/// The calendar date (as UTC midnight) that instant `ms` falls on in the zone.
pub fn local_day(z: &impl Zone, ms: i64) -> i64 {
    let wall = ms + z.offset(ms);
    wall - wall.rem_euclid(DAY)
}

/// Whether it's too late for a guest to cancel or move: less than `hours` before the start. Without it, never.
#[must_use]
pub fn changes_closed(start: i64, now: i64, hours: Option<i64>) -> bool {
    hours.is_some_and(|h| now > start.saturating_sub(h.saturating_mul(60 * MIN)))
}

/// Whether a guest has moved a booking as often as the host allows. `None` is as often as they like.
#[must_use]
pub fn moves_used(moves_left: Option<i64>) -> bool {
    moves_left == Some(0)
}

/// The day, the week from Monday and the calendar month of the zone that `start` falls in, each as (from, to), end exclusive.
pub fn periods(z: &impl Zone, start: i64) -> [(i64, i64); 3] {
    wall_periods(local_day(z, start)).map(|p| utc_period(z, p))
}

/// The same three on the zone's own calendar, for a date given as UTC midnight.
fn wall_periods(day: i64) -> [(i64, i64); 3] {
    let n = day.div_euclid(DAY);
    // Day 0 was a Thursday.
    let monday = day - (n + 3).rem_euclid(7) * DAY;
    let (y, m, _) = ics::civil_from_days(n);
    let (next_y, next_m) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
    let month = |y, m| ics::days_from_civil(y, m, 1) * DAY;
    [(day, day + DAY), (monday, monday + 7 * DAY), (month(y, m), month(next_y, next_m))]
}

/// Asks for the zone's offset several times, which crosses to the host, so only the periods needed are worked out.
fn utc_period(z: &impl Zone, (from, to): (i64, i64)) -> (i64, i64) {
    (zoned_to_utc(z, from), zoned_to_utc(z, to))
}

/// What the week and month caps leave of a list of open times.
#[derive(PartialEq, Eq, Debug)]
pub struct Room {
    pub open: Vec<i64>,
    /// The full weeks and months, each as the calendar date (UTC midnight) of its first day.
    pub weeks: Vec<i64>,
    pub months: Vec<i64>,
}

pub struct RoomAsk {
    /// Sessions per week and per month, 0 means no limit.
    pub caps: [i64; 2],
    pub seats: i64,
    pub from: i64,
    pub to: i64,
    pub now: i64,
    pub open: Vec<i64>,
    /// The start of every session already booked, once each.
    pub taken: Vec<i64>,
}

/// Takes the times in a full week or month off the list, and says which of them between `from` and `to` are full.
pub fn in_room(z: &impl Zone, a: &RoomAsk) -> Room {
    let within = |s: i64, p: (i64, i64)| s >= p.0 && s < p.1;
    let shut = |i: usize, p: (i64, i64)| i64::try_from(a.taken.iter().filter(|&&s| within(s, p)).count()).unwrap_or(i64::MAX) >= a.caps[i];
    // A time already booked stays: a group session with places left takes more guests without taking more of the cap.
    // The week and month of a start, each only when it has a cap.
    let bounds = |s: i64| {
        let wall = wall_periods(local_day(z, s));
        [0, 1].map(|i| (a.caps[i] > 0).then(|| utc_period(z, wall[i + 1])))
    };
    let open: Vec<i64> =
        a.open.iter().copied().filter(|&s| a.taken.contains(&s) || !bounds(s).into_iter().enumerate().any(|(i, p)| p.is_some_and(|p| shut(i, p)))).collect();
    let booked: Vec<_> = a.taken.iter().map(|&s| bounds(s)).collect();
    // Only one with a booking in it can be full. A group session with places left still takes guests, so its week isn't
    // called full, and one outside the dates asked may still have places, so then nothing is said.
    let joinable = |p| a.seats > 1 && a.taken.iter().any(|&s| within(s, p) && (s >= a.to || (s < a.from && s > a.now)));
    let full = |i: usize| {
        let mut days: Vec<i64> = booked
            .iter()
            .filter_map(|b| b[i])
            .filter(|&p| p.0 < a.to && p.1 > a.from && shut(i, p) && !joinable(p) && !open.iter().any(|&s| within(s, p)))
            .map(|p| local_day(z, p.0))
            .collect();
        days.sort_unstable();
        days.dedup();
        days
    };
    let (weeks, months) = (full(0), full(1));
    Room { open, weeks, months }
}

/// Minutes, except `max_days_ahead` (days); 0 means no limit for it.
#[derive(Clone, Copy, Default, Debug)]
pub struct Limits {
    pub buffer_before: i64,
    pub buffer_after: i64,
    pub min_notice: i64,
    pub max_days_ahead: i64,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Broken {
    Notice = 1,
    Ahead = 2,
}

/// Which limit `start` breaks, if any. Shared by slot listing and the booking check so both agree.
pub fn limit_broken(z: &impl Zone, start: i64, now: i64, l: &Limits) -> Option<Broken> {
    if start <= now + l.min_notice * MIN {
        return Some(Broken::Notice);
    }
    if l.max_days_ahead != 0 && local_day(z, start) > local_day(z, now) + l.max_days_ahead * DAY {
        return Some(Broken::Ahead);
    }
    None
}

#[derive(Clone, Debug)]
pub struct Window {
    pub weekday: i64, // 0 = Sunday
    pub start_min: i64,
    pub end_min: i64,
}

/// One date's own hours, replacing its weekly hours. No ranges means a day off.
#[derive(Clone, Debug)]
pub struct Override {
    pub day: i64,
    pub ranges: Vec<(i64, i64)>,
}

/// A booking already made with the owner. `same_type` ones are this event type's sessions.
#[derive(Clone, Copy, Debug)]
pub struct Booked {
    pub same_type: bool,
    pub start: i64,
    pub end: i64,
}

#[derive(Clone, Debug, Default)]
pub struct Ask {
    pub minutes: i64,
    /// Minutes from one start to the next; 0 is the meeting's own length.
    pub step: i64,
    pub from: i64,
    pub to: i64,
    pub now: i64,
    pub limits: Limits,
    /// Sessions per day for this event type; 0 means no limit.
    pub daily_cap: i64,
    /// Guests per time; 1 is one-to-one.
    pub seats: i64,
    pub windows: Vec<Window>,
    pub overrides: Vec<Override>,
    /// Busy times from the owner's outside calendars, end exclusive.
    pub busy: Vec<(i64, i64)>,
    /// A booking being moved: it still sits on the outside calendar, and its own event shouldn't count against itself.
    pub hole: Option<(i64, i64)>,
    pub booked: Vec<Booked>,
}

/// An open start time and the places left at it (1 for one-to-one).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Open {
    pub start: i64,
    pub places: i64,
}

/// A busy time with a hole cut out, as zero, one or two pieces.
pub fn cut_out(b: (i64, i64), hole: (i64, i64)) -> impl Iterator<Item = (i64, i64)> {
    let whole = hole.1 <= b.0 || hole.0 >= b.1;
    let pieces = if whole { [Some(b), None] } else { [Some((b.0, hole.0)), Some((hole.1, b.1))] };
    pieces.into_iter().flatten().filter(|&(s, e)| e > s)
}

/// Start times inside the hours that meet the limits and stay clear of `busy` with the buffers around them.
pub fn base_slots(z: &impl Zone, a: &Ask, busy: &[(i64, i64)]) -> Vec<i64> {
    let l = &a.limits;
    let (dur, before, after) = (a.minutes * MIN, l.buffer_before * MIN, l.buffer_after * MIN);
    let step = if a.step == 0 { a.minutes } else { a.step };
    let mut out = Vec::new();
    let (first, last) = (local_day(z, a.from), local_day(z, a.to));
    let mut day = first;
    while day <= last {
        let weekday = (day.div_euclid(DAY) + 4).rem_euclid(7);
        let ranges: Vec<(i64, i64)> = match a.overrides.iter().find(|o| o.day == day) {
            Some(o) => o.ranges.clone(),
            None => a.windows.iter().filter(|w| w.weekday == weekday).map(|w| (w.start_min, w.end_min)).collect(),
        };
        for (start_min, end_min) in ranges {
            let mut m = start_min;
            while m + a.minutes <= end_min {
                let wall = day + m * MIN;
                let start = zoned_to_utc(z, wall);
                let end = start + dur;
                m += step;
                // A wall time skipped by a spring-forward change doesn't exist that day.
                if start + z.offset(start) != wall || start < a.from || end > a.to || limit_broken(z, start, a.now, l).is_some() {
                    continue;
                }
                if busy.iter().any(|&(bs, be)| bs < end + after && be > start - before) {
                    continue;
                }
                out.push(start);
            }
        }
        day += DAY;
    }
    out.sort_unstable();
    out.dedup();
    out
}

/// Every rule in one place: hours, limits, outside busy times, other bookings with their buffers,
/// group sessions that keep taking guests until full, and the daily cap, which counts sessions.
pub fn open_times(z: &impl Zone, a: &Ask) -> Vec<Open> {
    // This event type's bookings are sessions: a time keeps taking guests until its places are gone.
    // Kept as a sorted list of (start, guests, end): smaller in wasm than a map, and there are only a few.
    let mut sessions: Vec<(i64, i64, i64)> = Vec::new();
    let mut same: Vec<&Booked> = a.booked.iter().filter(|b| b.same_type).collect();
    same.sort_unstable_by_key(|b| b.start);
    for b in same {
        match sessions.last_mut() {
            Some(s) if s.0 == b.start => (s.1, s.2) = (s.1 + 1, s.2.max(b.end)),
            _ => sessions.push((b.start, 1, b.end)),
        }
    }
    let mut busy: Vec<(i64, i64)> = a.busy.clone();
    // Only entries wholly inside the moved booking are its own event. One that sticks out is another
    // event, or one merged with it by the calendar, so it keeps blocking in full.
    if let Some((hs, he)) = a.hole {
        busy.retain(|&(bs, be)| bs < hs || be > he);
    }
    // A group session sits on the outside calendar as one event, which mustn't block its own free places.
    if a.seats > 1 {
        for &(s, _, end) in &sessions {
            busy = busy.into_iter().flat_map(|b| cut_out(b, (s, end))).collect();
        }
    }
    busy.extend(a.booked.iter().filter(|b| !b.same_type).map(|b| (b.start, b.end)));

    let (before, after, dur) = (a.limits.buffer_before * MIN, a.limits.buffer_after * MIN, a.minutes * MIN);
    let session_days: Vec<i64> = sessions.iter().map(|s| local_day(z, s.0)).collect();
    base_slots(z, a, &busy)
        .into_iter()
        .filter_map(|s| {
            if let Ok(i) = sessions.binary_search_by_key(&s, |x| x.0) {
                let n = sessions[i].1;
                return (n < a.seats).then_some(Open { start: s, places: a.seats - n });
            }
            // A session keeps its own buffers too, so both sides are padded.
            if sessions.iter().any(|&(t, _, end)| t - before < s + dur + after && end + after > s - before) {
                return None;
            }
            let day = local_day(z, s);
            let full = a.daily_cap != 0 && i64::try_from(session_days.iter().filter(|&&d| d == day).count()).unwrap_or(i64::MAX) >= a.daily_cap;
            (!full).then_some(Open { start: s, places: a.seats })
        })
        .collect()
}

const fn gcd(a: i64, b: i64) -> i64 {
    if b == 0 { a } else { gcd(b, a % b) }
}

/// The minutes the other hosts' time is read in for a team meeting. Timezones are whole quarters of an hour apart, so a piece that
/// divides 15 lines up in every one. `marks` are the minutes at which anyone's hours start and end.
#[must_use]
pub fn shared_piece(minutes: i64, marks: &[i64]) -> i64 {
    marks.iter().fold(gcd(minutes, 15), |g, &m| gcd(g, m))
}

/// Why a host's hours can't be saved.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum BadHours {
    Weekday = 1,
    Window = 2,
    Overlap = 3,
}

/// The first reason these hours can't be saved, if any.
///
/// # Errors
/// Returns the first bad window's weekday or range, or overlapping hours on one day.
pub fn check_hours(windows: &[Window]) -> Result<(), BadHours> {
    for w in windows {
        if !(0..=6).contains(&w.weekday) {
            return Err(BadHours::Weekday);
        }
        if w.start_min < 0 || w.start_min >= w.end_min || w.end_min > 1440 {
            return Err(BadHours::Window);
        }
    }
    let mut sorted: Vec<&Window> = windows.iter().collect();
    sorted.sort_unstable_by_key(|w| (w.weekday, w.start_min));
    if sorted.windows(2).any(|p| p[0].weekday == p[1].weekday && p[0].end_min > p[1].start_min) {
        return Err(BadHours::Overlap);
    }
    Ok(())
}

/// Why a host's meeting lengths can't be saved.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum BadLengths {
    TooMany = 1,
    Minutes = 2,
    Twice = 3,
}

/// The first reason these lengths can't be saved, if any.
///
/// # Errors
/// Returns too many lengths, a length out of range, or a length given twice.
pub fn check_lengths(minutes: &[i64]) -> Result<(), BadLengths> {
    if minutes.len() > 8 {
        return Err(BadLengths::TooMany);
    }
    if minutes.iter().any(|&m| !(5..=480).contains(&m)) {
        return Err(BadLengths::Minutes);
    }
    let mut sorted = minutes.to_vec();
    sorted.sort_unstable();
    if sorted.windows(2).any(|pair| pair[0] == pair[1]) {
        return Err(BadLengths::Twice);
    }
    Ok(())
}

/// The length this guest picked, or the first offered when they didn't ask for one.
#[must_use]
pub fn pick_length(offered: &[i64], asked: Option<i64>) -> Option<i64> {
    asked.map_or_else(|| offered.first().copied(), |minutes| offered.contains(&minutes).then_some(minutes))
}

/// The first host's starts at which every piece of the meeting is free for each of the others, whose hours can start at other
/// minutes or be half an hour off in their timezone.
#[must_use]
pub fn shared_starts(mine: &[i64], mut others: Vec<Vec<i64>>, minutes: i64, piece: i64) -> Vec<i64> {
    for open in &mut others {
        open.sort_unstable();
    }
    let free =
        |open: &[i64], start: i64| (0..minutes).step_by(usize::try_from(piece).unwrap_or(1).max(1)).all(|m| open.binary_search(&(start + m * MIN)).is_ok());
    mine.iter().copied().filter(|&s| others.iter().all(|o| free(o, s))).collect()
}

#[cfg(test)]
mod tests;
