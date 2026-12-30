// The wasm boundary. Numbers cross as f64 (exact for millisecond times), lists through one shared buffer.
// Every request starts with the layout version and its own length, and is checked whole before any work:
// a request that doesn't match gets a negative error code, never a guess.
// Text crosses in the text buffer: all the texts go one after another as UTF-8, and the numbers give each one's
// length in bytes, in the same order.
#![allow(unsafe_code)]

use crate::answers::{Ask as AnswerAsk, Kind};
use crate::{Ask, Booked, Limits, Override, RoomAsk, Window, Zone, ics, local_day, open_times, series, zoned_to_utc};
use std::cell::RefCell;

/// Bump with any change to the layouts below, in step with apps/server/slots/slots.ts.
pub const VERSION: i64 = 4;
/// The widest search the Worker makes is 62 days; this leaves room and keeps any one call bounded.
const MAX_SPAN: i64 = 800 * crate::DAY;
/// Whole milliseconds an f64 holds exactly.
const SAFE: f64 = 9_007_199_254_740_991.0;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Refused {
    Version = 1,
    Length = 2,
    Number = 3,
    Range = 4,
}

/// Reads whole numbers off the front of a request, refusing anything that isn't one.
pub struct Reader<'a> {
    rest: &'a [f64],
}

impl<'a> Reader<'a> {
    /// Checks the version and that the request is exactly as long as it says.
    pub fn open(buf: &'a [f64]) -> Result<Self, Refused> {
        let mut r = Reader { rest: buf };
        if r.num()? != VERSION {
            return Err(Refused::Version);
        }
        if usize::try_from(r.num()?).ok() != Some(buf.len()) {
            return Err(Refused::Length);
        }
        Ok(r)
    }
    pub fn num(&mut self) -> Result<i64, Refused> {
        let (&x, rest) = self.rest.split_first().ok_or(Refused::Length)?;
        self.rest = rest;
        // In range and whole, so the cast below is exact.
        if !(x.abs() <= SAFE && x.fract() == 0.0) {
            return Err(Refused::Number);
        }
        #[allow(clippy::cast_possible_truncation)]
        Ok(x as i64)
    }
    /// A finite number that may have a fraction, or NaN for "none"; infinities are refused.
    pub fn real(&mut self) -> Result<f64, Refused> {
        let (&x, rest) = self.rest.split_first().ok_or(Refused::Length)?;
        self.rest = rest;
        if x.is_nan() || x.is_finite() { Ok(x) } else { Err(Refused::Range) }
    }
    pub fn within(&mut self, lo: i64, hi: i64) -> Result<i64, Refused> {
        let v = self.num()?;
        if (lo..=hi).contains(&v) { Ok(v) } else { Err(Refused::Range) }
    }
    /// A list's length, which can't claim more numbers than are left.
    pub fn count(&mut self, each: usize) -> Result<usize, Refused> {
        let n = usize::try_from(self.num()?).map_err(|_| Refused::Range)?;
        if n.saturating_mul(each) > self.rest.len() { Err(Refused::Length) } else { Ok(n) }
    }
    pub fn done(&self) -> Result<(), Refused> {
        if self.rest.is_empty() { Ok(()) } else { Err(Refused::Length) }
    }
}

/// Reads an ask, laid out as
/// version, length, minutes, step, from, to, now, `buffer_before`, `buffer_after`, `min_notice`, `max_days_ahead`, `daily_cap`, seats,
/// hole (0, or 1 then start, end), then counted lists: windows (weekday, start, end), overrides (day, range count,
/// then start, end for each range), busy (start, end), booked (same type 0 or 1, start, end).
pub fn read_ask(buf: &[f64]) -> Result<Ask, Refused> {
    let mut r = Reader::open(buf)?;
    let (minutes, step) = (r.within(1, 1440)?, r.within(0, 1440)?);
    let (from, to, now) = (r.num()?, r.num()?, r.num()?);
    if to < from || to - from > MAX_SPAN {
        return Err(Refused::Range);
    }
    let limits = Limits {
        buffer_before: r.within(0, 1440)?,
        buffer_after: r.within(0, 1440)?,
        min_notice: r.within(0, 1_000_000)?,
        max_days_ahead: r.within(0, 100_000)?,
    };
    let (daily_cap, seats) = (r.within(0, 10_000)?, r.within(1, 10_000)?);
    let hole = match r.within(0, 1)? {
        1 => Some((r.num()?, r.num()?)),
        _ => None,
    };
    let windows = (0..r.count(3)?)
        .map(|_| {
            let (weekday, start_min, end_min) = (r.within(0, 6)?, r.within(0, 1440)?, r.within(0, 1440)?);
            Ok(Window { weekday, start_min, end_min })
        })
        .collect::<Result<_, Refused>>()?;
    let overrides = (0..r.count(2)?)
        .map(|_| {
            let day = r.num()?;
            let ranges = (0..r.count(2)?).map(|_| Ok((r.within(0, 1440)?, r.within(0, 1440)?))).collect::<Result<_, Refused>>()?;
            Ok(Override { day, ranges })
        })
        .collect::<Result<_, Refused>>()?;
    let busy = (0..r.count(2)?).map(|_| Ok((r.num()?, r.num()?))).collect::<Result<_, Refused>>()?;
    let booked = (0..r.count(3)?).map(|_| Ok(Booked { same_type: r.within(0, 1)? == 1, start: r.num()?, end: r.num()? })).collect::<Result<_, Refused>>()?;
    r.done()?;
    Ok(Ask { minutes, step, from, to, now, limits, daily_cap, seats, windows, overrides, busy, hole, booked })
}

/// version, length, `week_cap`, `month_cap`, seats, from, to, now, then counted lists: open starts, taken starts.
pub fn read_room(buf: &[f64]) -> Result<RoomAsk, Refused> {
    let mut r = Reader::open(buf)?;
    let caps = [r.within(0, 10_000)?, r.within(0, 10_000)?];
    let seats = r.within(1, 10_000)?;
    let (from, to, now) = (r.num()?, r.num()?, r.num()?);
    let open = (0..r.count(1)?).map(|_| r.num()).collect::<Result<_, Refused>>()?;
    let taken = (0..r.count(1)?).map(|_| r.num()).collect::<Result<_, Refused>>()?;
    r.done()?;
    Ok(RoomAsk { caps, seats, from, to, now, open, taken })
}

/// version, length, now, `min_notice`, `max_days_ahead`, then counted lists: the run's starts, open starts.
pub fn read_run(buf: &[f64]) -> Result<(i64, Limits, Vec<i64>, Vec<i64>), Refused> {
    let mut r = Reader::open(buf)?;
    let now = r.num()?;
    let limits = Limits { min_notice: r.within(0, 1_000_000)?, max_days_ahead: r.within(0, 100_000)?, ..Limits::default() };
    let starts = (0..r.count(1)?).map(|_| r.num()).collect::<Result<_, Refused>>()?;
    let open = (0..r.count(1)?).map(|_| r.num()).collect::<Result<_, Refused>>()?;
    r.done()?;
    Ok((now, limits, starts, open))
}

/// version, length, start, `every_weeks`, max, the least between two meetings, then the counted list of picked starts.
pub fn read_picked(buf: &[f64]) -> Result<(i64, i64, i64, i64, Vec<i64>), Refused> {
    let mut r = Reader::open(buf)?;
    let (start, every, max, apart) = (r.num()?, r.within(1, 52)?, r.within(1, 1000)?, r.within(0, MAX_SPAN)?);
    let starts = (0..r.count(1)?).map(|_| r.num()).collect::<Result<_, Refused>>()?;
    r.done()?;
    Ok((start, every, max, apart, starts))
}

/// version, length, minutes, then the counted list of minutes at which anyone's hours start and end.
pub fn read_marks(buf: &[f64]) -> Result<(i64, Vec<i64>), Refused> {
    let mut r = Reader::open(buf)?;
    let minutes = r.within(1, 1440)?;
    let marks = (0..r.count(1)?).map(|_| r.within(0, 1440)).collect::<Result<_, Refused>>()?;
    r.done()?;
    Ok((minutes, marks))
}

/// version, length, then the counted list of windows (weekday, start, end).
pub fn read_hours(buf: &[f64]) -> Result<Vec<Window>, Refused> {
    let mut r = Reader::open(buf)?;
    let windows = (0..r.count(3)?)
        .map(|_| {
            let (weekday, start_min, end_min) = (r.num()?, r.num()?, r.num()?);
            Ok(Window { weekday, start_min, end_min })
        })
        .collect::<Result<_, Refused>>()?;
    r.done()?;
    Ok(windows)
}

/// version, length, then the counted list of meeting lengths in minutes.
pub fn read_lengths(buf: &[f64]) -> Result<Vec<i64>, Refused> {
    let mut r = Reader::open(buf)?;
    let minutes = (0..r.count(1)?).map(|_| r.num()).collect::<Result<_, Refused>>()?;
    r.done()?;
    Ok(minutes)
}

/// version, length, whether a length was asked for (0 or 1), what was asked, then the counted list of offered lengths.
pub fn read_pick(buf: &[f64]) -> Result<(Option<i64>, Vec<i64>), Refused> {
    let mut r = Reader::open(buf)?;
    let asked = r.within(0, 1)? == 1;
    let minutes = r.num()?;
    let offered = (0..r.count(1)?).map(|_| r.num()).collect::<Result<_, Refused>>()?;
    r.done()?;
    Ok((asked.then_some(minutes), offered))
}

/// version, length, kind, required, longest, min, max, then the byte lengths of the given texts and the options.
pub fn read_answer<'a>(buf: &[f64], text: &'a [u8]) -> Result<AnswerAsk<'a>, Refused> {
    let mut r = Reader::open(buf)?;
    let kind = match r.within(0, 4)? {
        0 => Kind::Text,
        1 => Kind::Phone,
        2 => Kind::Choice,
        3 => Kind::Many,
        _ => Kind::Number,
    };
    let required = r.within(0, 1)? == 1;
    let longest = usize::try_from(r.num()?).map_err(|_| Refused::Range)?;
    let (min, max) = (r.real()?, r.real()?);
    let mut lengths = || (0..r.count(1)?).map(|_| usize::try_from(r.num()?).map_err(|_| Refused::Range)).collect::<Result<Vec<_>, _>>();
    let (given, options) = (lengths()?, lengths()?);
    r.done()?;
    if kind != Kind::Many && given.len() != 1 {
        return Err(Refused::Range);
    }
    let mut rest = std::str::from_utf8(text).map_err(|_| Refused::Range)?;
    let mut cut = |lengths: Vec<usize>| {
        let one = |n| {
            let (text, after) = rest.split_at_checked(n).ok_or(Refused::Length)?;
            rest = after;
            Ok(text)
        };
        lengths.into_iter().map(one).collect::<Result<Vec<_>, Refused>>()
    };
    let (given, options) = (cut(given)?, cut(options)?);
    if !rest.is_empty() {
        return Err(Refused::Length);
    }
    let set = |v: f64| (!v.is_nan()).then_some(v);
    Ok(AnswerAsk { kind, required, longest, min: set(min), max: set(max), given, options })
}

pub struct Shared {
    pub minutes: i64,
    pub piece: i64,
    pub mine: Vec<i64>,
    pub others: Vec<Vec<i64>>,
}

/// version, length, minutes, piece, the counted list of the first host's starts, then a counted list of each other host's.
pub fn read_shared(buf: &[f64]) -> Result<Shared, Refused> {
    let mut r = Reader::open(buf)?;
    let (minutes, piece) = (r.within(1, 1440)?, r.within(1, 15)?);
    let mine = (0..r.count(1)?).map(|_| r.num()).collect::<Result<_, Refused>>()?;
    let others = (0..r.count(1)?).map(|_| (0..r.count(1)?).map(|_| r.num()).collect::<Result<_, Refused>>()).collect::<Result<_, Refused>>()?;
    r.done()?;
    Ok(Shared { minutes, piece, mine, others })
}

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "host")]
unsafe extern "C" {
    /// The owner's timezone offset at `ms`.
    fn tz_offset(ms: f64) -> f64;
    /// A named timezone's offset at `ms`, or NaN when the platform doesn't know the name.
    fn tz_offset_in(name: *const u8, len: usize, ms: f64) -> f64;
}

#[cfg(target_arch = "wasm32")]
#[allow(clippy::cast_possible_truncation, clippy::cast_precision_loss)]
mod host {
    pub fn owner(ms: i64) -> i64 {
        unsafe { super::tz_offset(ms as f64) as i64 }
    }
    pub fn named(name: &str, ms: i64) -> Option<i64> {
        let v = unsafe { super::tz_offset_in(name.as_ptr(), name.len(), ms as f64) };
        v.is_finite().then_some(v as i64)
    }
}
#[cfg(not(target_arch = "wasm32"))]
mod host {
    pub fn owner(_: i64) -> i64 {
        0
    }
    pub fn named(_: &str, _: i64) -> Option<i64> {
        None
    }
}

struct Host;
impl Zone for Host {
    fn offset(&self, ms: i64) -> i64 {
        host::owner(ms)
    }
}
impl ics::Zones for Host {
    fn owner(&self, ms: i64) -> i64 {
        host::owner(ms)
    }
    fn named(&self, name: &str, ms: i64) -> Option<i64> {
        host::named(name, ms)
    }
}

thread_local! {
    static BUF: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) };
    static TEXT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static HELD: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

#[allow(clippy::cast_precision_loss)]
fn answer(b: &mut Vec<f64>, pairs: impl Iterator<Item = (i64, i64)>) -> i32 {
    b.clear();
    for (x, y) in pairs {
        b.extend([x as f64, y as f64]);
    }
    i32::try_from(b.len() / 2).unwrap_or(i32::MAX)
}

/// Makes room for `len` numbers and returns where the host writes them. Results come back in the same place.
#[unsafe(no_mangle)]
pub extern "C" fn buffer(len: usize) -> *mut f64 {
    BUF.with_borrow_mut(|b| {
        b.resize(len, 0.0);
        b.as_mut_ptr()
    })
}

/// Makes room for `len` bytes of calendar text.
#[unsafe(no_mangle)]
pub extern "C" fn text_buffer(len: usize) -> *mut u8 {
    TEXT.with_borrow_mut(|b| {
        b.resize(len, 0);
        b.as_mut_ptr()
    })
}

/// Reads an ask from the buffer and writes back (start, places left) pairs. Returns how many, or minus a `Refused` code.
#[unsafe(no_mangle)]
pub extern "C" fn open_slots() -> i32 {
    BUF.with_borrow_mut(|b| match read_ask(b) {
        Ok(ask) => answer(b, open_times(&Host, &ask).into_iter().map(|o| (o.start, o.places))),
        Err(e) => -(e as i32),
    })
}

/// Reads the buffer (version, length, from, to) and the calendar text, and writes back busy (start, end) pairs.
/// Returns how many, or minus a `Refused` code, or minus 10 plus an `ics::Unread` code. `held_events` then says how many
/// events couldn't be read exactly and hold all the time they may cover.
#[unsafe(no_mangle)]
pub extern "C" fn busy_in() -> i32 {
    BUF.with_borrow_mut(|b| {
        let range = Reader::open(b).and_then(|mut r| {
            let (from, to) = (r.num()?, r.num()?);
            r.done()?;
            if to < from || to - from > MAX_SPAN { Err(Refused::Range) } else { Ok((from, to)) }
        });
        let (from, to) = match range {
            Ok(x) => x,
            Err(e) => return -(e as i32),
        };
        let found = TEXT.with_borrow(|t| std::str::from_utf8(t).map_err(|_| ics::Unread::Text).map(|s| ics::busy(&Host, s, from, to)));
        match found {
            Ok((busy, held)) => {
                HELD.set(u32::try_from(held).unwrap_or(u32::MAX));
                answer(b, busy.into_iter())
            }
            Err(e) => -(10 + e as i32),
        }
    })
}

/// How many events the last `busy_in` couldn't read exactly and held all their possible time for instead.
#[unsafe(no_mangle)]
pub extern "C" fn held_events() -> u32 {
    HELD.get()
}

#[allow(clippy::cast_possible_truncation, clippy::cast_precision_loss)]
#[unsafe(no_mangle)]
pub extern "C" fn local_day_of(ms: f64) -> f64 {
    local_day(&Host, ms as i64) as f64
}

#[allow(clippy::cast_possible_truncation, clippy::cast_precision_loss)]
#[unsafe(no_mangle)]
pub extern "C" fn utc_of_wall(wall: f64) -> f64 {
    zoned_to_utc(&Host, wall as i64) as f64
}

/// Writes back the (from, to) of the day, week and month `ms` falls in, and returns 3.
#[allow(clippy::cast_possible_truncation)]
#[unsafe(no_mangle)]
pub extern "C" fn periods_of(ms: f64) -> i32 {
    BUF.with_borrow_mut(|b| answer(b, crate::periods(&Host, ms as i64).into_iter()))
}

/// Reads a room ask from the buffer and writes back (kind, value) pairs: 0 an open time, 1 a full week, 2 a full month.
/// Returns how many, or minus a `Refused` code.
#[unsafe(no_mangle)]
pub extern "C" fn in_room() -> i32 {
    BUF.with_borrow_mut(|b| match read_room(b) {
        Ok(ask) => {
            let room = crate::in_room(&Host, &ask);
            let lists = [room.open, room.weeks, room.months];
            answer(b, (0..).zip(lists).flat_map(|(kind, list)| list.into_iter().map(move |v| (kind, v))))
        }
        Err(e) => -(e as i32),
    })
}

/// Writes back (start, 0) for each date of a run and returns how many.
#[allow(clippy::cast_possible_truncation)]
#[unsafe(no_mangle)]
pub extern "C" fn run_starts(start: f64, every_weeks: u32, count: u32) -> i32 {
    let starts = series::run_starts(&Host, start as i64, i64::from(every_weeks.min(52)), count.min(1000) as usize);
    BUF.with_borrow_mut(|b| answer(b, starts.into_iter().map(|s| (s, 0))))
}

/// Reads a run from the buffer and writes back, for each date, (why, start), why being 0 open, 1 taken, 2 too soon, 3 too far
/// ahead, followed by (4, time) for each other time offered. Returns how many pairs, or minus a `Refused` code.
#[unsafe(no_mangle)]
pub extern "C" fn plan_run() -> i32 {
    BUF.with_borrow_mut(|b| match read_run(b) {
        Ok((now, limits, starts, open)) => {
            let dates = series::plan_dates(&Host, &starts, &open, now, &limits);
            let pairs = dates.into_iter().flat_map(|d| {
                let why = match d.why {
                    None => 0,
                    Some(series::Why::Taken) => 1,
                    Some(series::Why::Soon) => 2,
                    Some(series::Why::Ahead) => 3,
                };
                std::iter::once((why, d.start)).chain(d.others.into_iter().map(|o| (4, o)))
            });
            answer(b, pairs)
        }
        Err(e) => -(e as i32),
    })
}

/// Reads picked dates from the buffer. Returns how many dates of the run they reach over, -101 when they make no run, -102 when two
/// are too close, or minus a `Refused` code.
#[unsafe(no_mangle)]
pub extern "C" fn run_length() -> i32 {
    BUF.with_borrow(|b| match read_picked(b) {
        Ok((start, every, max, apart, starts)) => match series::run_length(&Host, start, &starts, every, max, apart) {
            Ok(n) => i32::try_from(n).unwrap_or(i32::MAX),
            Err(f) => -(100 + f as i32),
        },
        Err(e) => -(e as i32),
    })
}

/// The minutes the other hosts' time is read in, or minus a `Refused` code.
#[unsafe(no_mangle)]
pub extern "C" fn shared_piece() -> i32 {
    BUF.with_borrow(|b| match read_marks(b) {
        Ok((minutes, marks)) => i32::try_from(crate::shared_piece(minutes, &marks)).unwrap_or(i32::MAX),
        Err(e) => -(e as i32),
    })
}

/// Reads hours from the buffer. Returns 0 when they can be saved, -101 to -103 for bad hours, or minus a `Refused` code.
#[unsafe(no_mangle)]
pub extern "C" fn check_hours() -> i32 {
    BUF.with_borrow(|b| match read_hours(b) {
        Ok(hours) => match crate::check_hours(&hours) {
            Ok(()) => 0,
            Err(e) => -(100 + e as i32),
        },
        Err(e) => -(e as i32),
    })
}

/// Reads meeting lengths from the buffer. Returns 0 when they can be saved, -101 to -103 for bad lengths, or minus a `Refused` code.
#[unsafe(no_mangle)]
pub extern "C" fn check_lengths() -> i32 {
    BUF.with_borrow(|b| match read_lengths(b) {
        Ok(minutes) => match crate::check_lengths(&minutes) {
            Ok(()) => 0,
            Err(e) => -(100 + e as i32),
        },
        Err(e) => -(e as i32),
    })
}

/// Reads a picked length from the buffer. Returns the minutes, -101 when it isn't offered, or minus a `Refused` code.
#[unsafe(no_mangle)]
pub extern "C" fn pick_length() -> i32 {
    BUF.with_borrow(|b| match read_pick(b) {
        Ok((asked, offered)) => match crate::pick_length(&offered, asked) {
            Some(minutes) => i32::try_from(minutes).unwrap_or(i32::MAX),
            None => -101,
        },
        Err(e) => -(e as i32),
    })
}

/// Reads an answer and writes the cleaned answer back into the text buffer. Returns its byte length, -(100 + Bad), or minus a `Refused` code.
#[unsafe(no_mangle)]
pub extern "C" fn check_answer() -> i32 {
    let checked = BUF.with_borrow(|b| TEXT.with_borrow(|t| read_answer(b, t).map(|ask| crate::answers::check(&ask))));
    match checked {
        Ok(Ok(answer)) => TEXT.with_borrow_mut(|t| {
            t.clear();
            t.extend_from_slice(answer.as_bytes());
            i32::try_from(answer.len()).unwrap_or(i32::MAX)
        }),
        Ok(Err(bad)) => -(100 + bad as i32),
        Err(e) => -(e as i32),
    }
}

/// Reads all hosts' open times from the buffer and writes back (start, 0) for each all of them share. Returns how many, or minus a
/// `Refused` code.
#[unsafe(no_mangle)]
pub extern "C" fn shared_starts() -> i32 {
    BUF.with_borrow_mut(|b| match read_shared(b) {
        Ok(a) => answer(b, crate::shared_starts(&a.mine, a.others, a.minutes, a.piece).into_iter().map(|s| (s, 0))),
        Err(e) => -(e as i32),
    })
}

/// What a guest may no longer do: 1 cancel or move, as it's too late, plus 2 move, as their moves are used up.
/// NaN stands for a setting that isn't there.
#[allow(clippy::cast_possible_truncation)]
#[unsafe(no_mangle)]
pub extern "C" fn guest_closed(start: f64, now: f64, change_hours: f64, moves_left: f64) -> u32 {
    let set = |v: f64| v.is_finite().then_some(v as i64);
    u32::from(crate::changes_closed(start as i64, now as i64, set(change_hours))) | u32::from(crate::moves_used(set(moves_left))) << 1
}

/// 0 when no limit is broken, else 1 notice, 2 too far ahead.
#[allow(clippy::cast_possible_truncation)]
#[unsafe(no_mangle)]
pub extern "C" fn broken_limit(start: f64, now: f64, min_notice: f64, max_days_ahead: f64) -> u32 {
    let l = Limits { min_notice: min_notice as i64, max_days_ahead: max_days_ahead as i64, ..Limits::default() };
    crate::limit_broken(&Host, start as i64, now as i64, &l).map_or(0, |b| b as u32)
}
