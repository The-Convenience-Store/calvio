#![allow(clippy::cast_possible_wrap, clippy::cast_possible_truncation, clippy::cast_sign_loss, clippy::cast_precision_loss, clippy::many_single_char_names)]

use super::*;
use crate::answers::{Ask as AnswerAsk, Bad, Kind, check as check_answer_rule};
use crate::ics::{Zones, busy};
use crate::wasm::{Refused, VERSION, read_answer, read_ask};
use std::collections::BTreeMap;

/// A fixed offset, enough to check the arithmetic without a timezone database.
struct Fixed(i64);
impl Zone for Fixed {
    fn offset(&self, _: i64) -> i64 {
        self.0
    }
}

const H: i64 = 3_600_000;
/// New York's 2027 clock changes: forward at 07:00Z on 14 March, back at 06:00Z on 7 November.
const SPRING: i64 = 1_805_007_600_000;
const FALL: i64 = 1_825_567_200_000;
struct NewYork;
impl Zone for NewYork {
    fn offset(&self, ms: i64) -> i64 {
        if (SPRING..FALL).contains(&ms) { -4 * H } else { -5 * H }
    }
}

/// The owner in India; New York known by name; nothing else.
struct Owner;
impl Zones for Owner {
    fn owner(&self, _: i64) -> i64 {
        19_800_000
    }
    fn named(&self, name: &str, ms: i64) -> Option<i64> {
        (name == "America/New_York").then(|| NewYork.offset(ms))
    }
}

const IST: Fixed = Fixed(19_800_000);
const MON: i64 = 1_797_206_400_000; // Monday 2026-12-14 00:00 UTC
fn at(hh: i64, mm: i64) -> i64 {
    MON + hh * H + mm * MIN
}

fn ask(windows: Vec<Window>) -> Ask {
    Ask { minutes: 60, from: MON, to: MON + DAY, seats: 1, windows, ..Ask::default() }
}
fn nine_to_noon() -> Vec<Window> {
    (0..7).map(|weekday| Window { weekday, start_min: 540, end_min: 720 }).collect()
}
fn starts(o: &[Open]) -> Vec<i64> {
    o.iter().map(|o| o.start).collect()
}

#[test]
fn weekday_hours_become_utc_starts_minus_busy_time() {
    let a = Ask { minutes: 30, busy: vec![(at(4, 0), at(4, 30))], ..ask(vec![Window { weekday: 1, start_min: 540, end_min: 660 }]) };
    assert_eq!(starts(&open_times(&IST, &a)), vec![at(3, 30), at(4, 30), at(5, 0)]);
}

/// A caller that knows nothing of the step sends 0, and gets the times it got before there was one.
#[test]
fn without_a_step_the_times_are_the_ones_from_before_it() {
    let hours = vec![Window { weekday: 1, start_min: 540, end_min: 720 }, Window { weekday: 1, start_min: 790, end_min: 900 }];
    let a = Ask { minutes: 45, busy: vec![(at(10, 0), at(10, 15))], ..ask(hours) };
    let sent = read_ask(&encode(&a)).unwrap();
    assert_eq!(sent.step, 0);
    assert_eq!(starts(&open_times(&Fixed(0), &sent)), vec![at(9, 0), at(10, 30), at(11, 15), at(13, 10), at(13, 55)]);
}

#[test]
fn starts_follow_the_step_or_the_meetings_length_without_one() {
    let every = |step: i64, minutes: i64| starts(&open_times(&Fixed(0), &Ask { minutes, step, ..ask(nine_to_noon()) }));
    assert_eq!(every(0, 60), vec![at(9, 0), at(10, 0), at(11, 0)]);
    assert_eq!(every(0, 60), every(60, 60));
    assert_eq!(every(30, 60), vec![at(9, 0), at(9, 30), at(10, 0), at(10, 30), at(11, 0)]);
    // The last start still ends by noon.
    assert_eq!(every(15, 60), (0..=8).map(|i| at(9, 15 * i)).collect::<Vec<_>>());
    // A step longer than the meeting leaves gaps.
    assert_eq!(every(30, 15), (0..6).map(|i| at(9, 30 * i)).collect::<Vec<_>>());
}

#[test]
fn a_shorter_step_keeps_sessions_buffers_and_the_daily_cap() {
    let mut a = Ask { step: 15, seats: 3, to: MON + 2 * DAY, windows: vec![Window { weekday: 1, start_min: 540, end_min: 780 }], ..ask(vec![]) };
    a.booked = vec![Booked { same_type: true, start: at(10, 0), end: at(11, 0) }];
    // The session itself has places left, but nothing may start while it runs.
    let open = |t: i64, places: i64| Open { start: t, places };
    let after: Vec<Open> = (0..=4).map(|i| open(at(11, 15 * i), 3)).collect();
    assert_eq!(open_times(&Fixed(0), &a), [vec![open(at(9, 0), 3), open(at(10, 0), 2)], after].concat());
    a.limits.buffer_after = 30;
    assert_eq!(starts(&open_times(&Fixed(0), &a)), vec![at(10, 0), at(11, 30), at(11, 45), at(12, 0)]);
    a.daily_cap = 1;
    assert_eq!(starts(&open_times(&Fixed(0), &a)), vec![at(10, 0)], "a full day only takes guests for its session");
}

#[test]
fn a_sessions_own_time_is_cut_out_of_busy_times() {
    assert_eq!(cut_out((0, 100), (200, 300)).collect::<Vec<_>>(), vec![(0, 100)]);
    assert_eq!(cut_out((0, 100), (0, 100)).collect::<Vec<_>>(), vec![]);
    assert_eq!(cut_out((0, 100), (30, 60)).collect::<Vec<_>>(), vec![(0, 30), (60, 100)]);
}

#[test]
fn a_day_off_override_clears_the_day() {
    let a = Ask { overrides: vec![Override { day: MON, ranges: vec![] }], ..ask(nine_to_noon()) };
    assert_eq!(open_times(&Fixed(0), &a), vec![]);
}

#[test]
fn the_day_week_and_month_of_a_start() {
    // Monday 14 December and Sunday 20 December are one week, and December ends in the next year.
    let shift = |d: i64| MON + d * DAY - 19_800_000;
    let december = [(shift(-13), shift(18))];
    assert_eq!(periods(&IST, at(6, 0)), [(shift(0), shift(1)), (shift(0), shift(7)), december[0]]);
    assert_eq!(periods(&IST, at(6, 0) + 6 * DAY), [(shift(6), shift(7)), (shift(0), shift(7)), december[0]]);
    // 14 March is 23 hours long in New York, and it ends its week.
    let (midnight, next) = (SPRING - 2 * H, SPRING + 21 * H);
    assert_eq!(periods(&NewYork, SPRING), [(midnight, next), (midnight - 6 * DAY, next), (midnight - 13 * DAY, next + 17 * DAY)]);
}

#[test]
fn a_full_week_or_month_takes_its_times_off_and_is_named() {
    let (monday, next) = (at(9, 0), at(9, 0) + 7 * DAY);
    let room = |caps, seats, to, open: Vec<i64>| in_room(&Fixed(0), &RoomAsk { caps, seats, from: MON, to, now: 0, open, taken: vec![monday] });
    let two = MON + 14 * DAY;
    let is = |open: Vec<i64>, weeks: Vec<i64>, months: Vec<i64>| Room { open, weeks, months };
    // The booked time itself stays, so its week isn't called full.
    assert_eq!(room([1, 0], 1, two, vec![monday, at(10, 0), next]), is(vec![monday, next], vec![], vec![]));
    assert_eq!(room([1, 0], 1, two, vec![at(10, 0), next]), is(vec![next], vec![MON], vec![]));
    assert_eq!(room([0, 1], 1, two, vec![at(10, 0), next]), is(vec![], vec![], vec![MON - 13 * DAY]));
    // A group session after the dates asked may still have places.
    assert_eq!(room([1, 0], 3, MON + H, vec![]), is(vec![], vec![], vec![]));
    assert_eq!(room([0, 0], 1, two, vec![at(10, 0)]), is(vec![at(10, 0)], vec![], vec![]));
}

#[test]
fn a_room_ask_reads_the_zone_once_per_start_and_only_for_the_caps_set() {
    struct Counted(std::cell::Cell<usize>);
    impl Zone for Counted {
        fn offset(&self, _: i64) -> i64 {
            self.0.set(self.0.get() + 1);
            0
        }
    }
    let z = Counted(std::cell::Cell::new(0));
    in_room(&z, &RoomAsk { caps: [1, 0], seats: 1, from: MON, to: MON + 14 * DAY, now: 0, open: vec![at(10, 0), at(9, 0) + 7 * DAY], taken: vec![at(9, 0)] });
    // Three starts, each a date and the two ends of one week, then the name of the one full week.
    assert_eq!(z.0.get(), 3 * (1 + 2 * 3) + 1);
}

#[test]
fn a_guests_changes_close_at_the_cutoff_and_when_their_moves_are_used() {
    let start = at(10, 0);
    assert!(!changes_closed(start, start - 24 * H, Some(24)), "on the dot is still in time");
    assert!(changes_closed(start, start - 24 * H + 1, Some(24)));
    assert!(!changes_closed(start, start + DAY, None));
    assert!(moves_used(Some(0)));
    assert!(!moves_used(Some(1)) && !moves_used(None));
}

#[test]
fn a_week_runs_over_new_year() {
    // Thursday 31 December 2026 is in the week of Monday 28 December, which ends on 4 January.
    let day = |d: i64| MON + d * DAY;
    assert_eq!(periods(&Fixed(0), day(17)), [(day(17), day(18)), (day(14), day(21)), (day(-13), day(18))]);
}

#[test]
fn a_full_week_ends_at_local_midnight_after_a_clock_change() {
    // Sunday 14 March is 23 hours long, so Monday starts 21 hours after the clocks spring forward.
    let ask = RoomAsk {
        caps: [1, 0],
        seats: 1,
        from: SPRING - 2 * H,
        to: SPRING + 7 * DAY,
        now: 0,
        open: vec![SPRING + 20 * H, SPRING + 21 * H],
        taken: vec![SPRING + H],
    };
    let monday_8_march = SPRING - 7 * H - 6 * DAY;
    assert_eq!(in_room(&NewYork, &ask), Room { open: vec![SPRING + 21 * H], weeks: vec![monday_8_march], months: vec![] });
}

#[test]
fn notice_and_days_ahead() {
    let l = Limits { min_notice: 60, max_days_ahead: 1, ..Limits::default() };
    assert_eq!(limit_broken(&Fixed(0), MON + 30 * MIN, MON, &l), Some(Broken::Notice));
    assert_eq!(limit_broken(&Fixed(0), MON + 2 * DAY, MON, &l), Some(Broken::Ahead));
    assert_eq!(limit_broken(&Fixed(0), MON + DAY, MON, &l), None);
}

#[test]
fn other_bookings_block_with_buffers_but_a_moved_booking_frees_its_own_time() {
    let mut a = ask(nine_to_noon());
    a.limits.buffer_after = 30;
    a.booked = vec![Booked { same_type: false, start: at(10, 0), end: at(11, 0) }];
    a.busy = vec![(at(9, 0), at(10, 0))];
    assert_eq!(starts(&open_times(&Fixed(0), &a)), vec![at(11, 0)]);
    a.hole = Some((at(9, 0), at(10, 0)));
    // 9:00 ends at 10:00, but 30 minutes after it run into the 10:00 booking.
    assert_eq!(starts(&open_times(&Fixed(0), &a)), vec![at(11, 0)]);
    a.limits.buffer_after = 0;
    assert_eq!(starts(&open_times(&Fixed(0), &a)), vec![at(9, 0), at(11, 0)]);
}

#[test]
fn a_moved_booking_frees_only_its_own_event_not_one_overlapping_it() {
    let mut a = Ask { minutes: 30, ..ask(nine_to_noon()) };
    a.hole = Some((at(10, 0), at(11, 0)));
    // Its own event, and another from 10:30 to 11:30: 10:30 and 11:00 would clash with the other one.
    a.busy = vec![(at(10, 0), at(11, 0)), (at(10, 30), at(11, 30))];
    assert_eq!(starts(&open_times(&Fixed(0), &a)), vec![at(9, 0), at(9, 30), at(10, 0), at(11, 30)]);
    // The same two merged into one block, as Google's free/busy gives them, stays busy in full.
    a.busy = vec![(at(10, 0), at(11, 30))];
    assert_eq!(starts(&open_times(&Fixed(0), &a)), vec![at(9, 0), at(9, 30), at(11, 30)]);
}

#[test]
fn a_booking_keeps_its_own_buffers_whichever_was_booked_first() {
    let mut a = ask(nine_to_noon());
    a.limits.buffer_after = 30;
    a.booked = vec![Booked { same_type: true, start: at(9, 0), end: at(10, 0) }];
    // 10:00 would start inside the 30 minutes after the 9:00 meeting.
    assert_eq!(starts(&open_times(&Fixed(0), &a)), vec![at(11, 0)]);
    a.booked = vec![Booked { same_type: true, start: at(10, 0), end: at(11, 0) }];
    assert_eq!(starts(&open_times(&Fixed(0), &a)), Vec::<i64>::new());
}

#[test]
fn a_group_session_keeps_taking_guests_until_full_and_blocks_its_neighbours() {
    let mut a = Ask { seats: 3, ..ask(nine_to_noon()) };
    a.booked = vec![Booked { same_type: true, start: at(10, 0), end: at(11, 0) }; 2];
    // The session's own event on the outside calendar mustn't hide it.
    a.busy = vec![(at(10, 0), at(11, 0))];
    let got = open_times(&Fixed(0), &a);
    assert_eq!(got, vec![Open { start: at(9, 0), places: 3 }, Open { start: at(10, 0), places: 1 }, Open { start: at(11, 0), places: 3 }]);
    a.booked.push(a.booked[0]);
    assert_eq!(starts(&open_times(&Fixed(0), &a)), vec![at(9, 0), at(11, 0)], "a full session is gone");
    a.minutes = 90;
    a.booked.pop();
    // 90 minute times start at 9:00 and 10:30, and both would run into the 10:00 session.
    assert_eq!(starts(&open_times(&Fixed(0), &a)), Vec::<i64>::new(), "a time can't overlap a session");
}

#[test]
fn the_daily_cap_counts_sessions_on_the_owners_day_across_a_clock_change() {
    // Sunday 2027-03-14 is New York's spring-forward day. A 22:00 Sunday session is 02:00 UTC Monday, but it fills Sunday.
    let sun = 1_804_982_400_000; // 2027-03-14 00:00 UTC
    let a = Ask {
        minutes: 60,
        from: sun,
        to: sun + 2 * DAY + 12 * H,
        seats: 1,
        daily_cap: 1,
        windows: vec![Window { weekday: 0, start_min: 540, end_min: 600 }, Window { weekday: 1, start_min: 540, end_min: 600 }],
        booked: vec![Booked { same_type: true, start: sun + DAY + 2 * H, end: sun + DAY + 3 * H }],
        ..Ask::default()
    };
    assert_eq!(starts(&open_times(&NewYork, &a)), vec![sun + DAY + 13 * H]);
}

/// Santiago's 2027 spring forward: midnight on 5 September (04:00Z) jumps to 01:00.
const SANTIAGO_JUMP: i64 = 1_820_116_800_000;
struct Santiago;
impl Zone for Santiago {
    fn offset(&self, ms: i64) -> i64 {
        if ms < SANTIAGO_JUMP { -4 * H } else { -3 * H }
    }
}

#[test]
fn a_skipped_midnight_starts_the_day_when_the_clocks_jump() {
    let sep5 = 1_820_102_400_000; // 2027-09-05 00:00 as wall time
    assert_eq!(zoned_to_utc(&Santiago, sep5), SANTIAGO_JUMP);
    assert_eq!(local_day(&Santiago, zoned_to_utc(&Santiago, sep5)), sep5);
    assert_eq!(zoned_to_utc(&Santiago, sep5 + 2 * H), SANTIAGO_JUMP + H);
}

#[test]
fn a_wall_time_skipped_by_the_spring_forward_change_is_not_offered() {
    // 02:15 doesn't exist in New York on 2027-03-14; it used to map an hour back and overlap 01:30.
    let sun = 1_804_982_400_000; // 2027-03-14 00:00 UTC
    let a = Ask { minutes: 45, from: sun, to: sun + DAY, seats: 1, windows: vec![Window { weekday: 0, start_min: 0, end_min: 300 }], ..Ask::default() };
    let m = |hh: i64, mm: i64| sun + hh * H + mm * MIN;
    assert_eq!(starts(&open_times(&NewYork, &a)), vec![m(5, 0), m(5, 45), m(6, 30), m(7, 0), m(7, 45)]);
}

#[test]
fn the_boundary_refuses_requests_that_dont_match_its_layout() {
    let good = encode(&ask(nine_to_noon()));
    assert!(read_ask(&good).is_ok());
    let mut v = good.clone();
    v[0] = (VERSION + 1) as f64;
    assert_eq!(read_ask(&v).unwrap_err(), Refused::Version);
    assert_eq!(read_ask(&good[..good.len() - 1]).unwrap_err(), Refused::Length, "short");
    let mut long = good.clone();
    long.push(0.0);
    assert_eq!(read_ask(&long).unwrap_err(), Refused::Length, "long, even with the right count");
    for bad in [f64::NAN, f64::INFINITY, 0.5, 1e300] {
        let mut v = good.clone();
        v[3] = bad;
        assert_eq!(read_ask(&v).unwrap_err(), Refused::Number, "{bad}");
    }
    let mut v = good.clone();
    v[2] = 0.0;
    assert_eq!(read_ask(&v).unwrap_err(), Refused::Range, "zero minutes would never finish");
}

/// The layout the Worker writes; kept here so the tests speak it too.
#[allow(clippy::cast_precision_loss)]
fn encode(a: &Ask) -> Vec<f64> {
    let mut v: Vec<i64> = vec![
        VERSION,
        0,
        a.minutes,
        a.step,
        a.from,
        a.to,
        a.now,
        a.limits.buffer_before,
        a.limits.buffer_after,
        a.limits.min_notice,
        a.limits.max_days_ahead,
        a.daily_cap,
        a.seats,
    ];
    match a.hole {
        Some((s, e)) => v.extend([1, s, e]),
        None => v.push(0),
    }
    v.push(a.windows.len() as i64);
    v.extend(a.windows.iter().flat_map(|w| [w.weekday, w.start_min, w.end_min]));
    v.push(a.overrides.len() as i64);
    for o in &a.overrides {
        v.extend([o.day, o.ranges.len() as i64]);
        v.extend(o.ranges.iter().flat_map(|&(s, e)| [s, e]));
    }
    v.push(a.busy.len() as i64);
    v.extend(a.busy.iter().flat_map(|&(s, e)| [s, e]));
    v.push(a.booked.len() as i64);
    v.extend(a.booked.iter().flat_map(|b| [i64::from(b.same_type), b.start, b.end]));
    v[1] = v.len() as i64;
    v.into_iter().map(|x| x as f64).collect()
}

/// A small fixed-seed generator, so property runs are random but repeatable.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    #[allow(clippy::cast_possible_wrap)]
    fn int(&mut self, lo: i64, hi: i64) -> i64 {
        lo + (self.next() % (hi - lo + 1) as u64) as i64
    }
    fn pick<T: Copy>(&mut self, xs: &[T]) -> T {
        xs[self.int(0, xs.len() as i64 - 1) as usize]
    }
}

fn hours(r: &mut Rng) -> (i64, i64) {
    let s = r.pick(&[0, 60, 480, 540, 600, 1020]);
    (s, (s + r.pick(&[30, 60, 180, 420])).min(1440))
}

fn span(r: &mut Rng, from: i64) -> (i64, i64) {
    let s = from + r.int(0, 6 * 24) * 30 * MIN;
    (s, s + r.pick(&[15, 30, 60, 120]) * MIN)
}

fn random_ask(r: &mut Rng) -> Ask {
    let from = MON + r.int(-3, 3) * DAY + r.pick(&[0, 15, 30]) * MIN;
    let windows = (0..r.int(0, 8))
        .map(|_| {
            let weekday = r.int(0, 6);
            let (start_min, end_min) = hours(r);
            Window { weekday, start_min, end_min }
        })
        .collect();
    let overrides = (0..r.int(0, 2))
        .map(|_| {
            let day = from - from.rem_euclid(DAY) + r.int(0, 4) * DAY;
            Override { day, ranges: (0..r.int(0, 2)).map(|_| hours(r)).collect() }
        })
        .collect();
    let busy = (0..r.int(0, 6)).map(|_| span(r, from)).collect();
    let seats = r.pick(&[1, 1, 2, 3]);
    let minutes = r.pick(&[15, 30, 45, 60, 90]);
    let booked = (0..r.int(0, 6))
        .map(|_| {
            let (s, _) = span(r, from);
            let same = r.int(0, 1) == 1;
            Booked { same_type: same, start: s, end: s + if same { minutes * MIN } else { r.pick(&[30, 60]) * MIN } }
        })
        .collect();
    let hole = (r.int(0, 3) == 0).then(|| span(r, from));
    Ask {
        minutes,
        step: r.pick(&[0, 0, 15, 30]),
        from,
        to: from + r.int(1, 5) * DAY,
        now: from + r.int(-10, 60) * 30 * MIN,
        limits: Limits {
            buffer_before: r.pick(&[0, 10, 30]),
            buffer_after: r.pick(&[0, 15, 30]),
            min_notice: r.pick(&[0, 60, 240]),
            max_days_ahead: r.pick(&[0, 1, 3]),
        },
        daily_cap: r.pick(&[0, 0, 1, 2]),
        seats,
        windows,
        overrides,
        busy,
        hole,
        booked,
    }
}

#[test]
fn open_times_always_keep_every_rule() {
    let mut r = Rng(0x5eed_1234_abcd_0001);
    for case in 0..3000 {
        let a = random_ask(&mut r);
        let z = Fixed(r.pick(&[0, 19_800_000, -5 * H, 45 * MIN]));
        let got = open_times(&z, &a);
        assert_eq!(read_ask(&encode(&a)).map(|b| open_times(&z, &b)), Ok(got.clone()), "case {case}: the boundary gives the same answer");
        let (dur, before, after) = (a.minutes * MIN, a.limits.buffer_before * MIN, a.limits.buffer_after * MIN);
        let sessions: BTreeMap<i64, i64> = a.booked.iter().filter(|b| b.same_type).fold(BTreeMap::new(), |mut m, b| {
            *m.entry(b.start).or_default() += 1;
            m
        });
        for w in got.windows(2) {
            assert!(w[0].start < w[1].start, "case {case}: sorted and unique");
        }
        for o in &got {
            let s = o.start;
            assert!(s >= a.from && s + dur <= a.to, "case {case}: inside the range");
            assert!(limit_broken(&z, s, a.now, &a.limits).is_none(), "case {case}: meets the limits");
            let wall = s + z.offset(s);
            let (day, m) = (wall - wall.rem_euclid(DAY), wall.rem_euclid(DAY) / MIN);
            let hours: Vec<(i64, i64)> = match a.overrides.iter().find(|o| o.day == day) {
                Some(o) => o.ranges.clone(),
                None => a.windows.iter().filter(|w| w.weekday == (day / DAY + 4).rem_euclid(7)).map(|w| (w.start_min, w.end_min)).collect(),
            };
            let step = if a.step == 0 { a.minutes } else { a.step };
            assert!(hours.iter().any(|&(hs, he)| hs <= m && m + a.minutes <= he && (m - hs) % step == 0), "case {case}: inside the owner's hours, on a step");
            assert!((1..=a.seats).contains(&o.places), "case {case}: places");
            for b in a.booked.iter().filter(|b| !b.same_type) {
                assert!(!(b.start < s + dur + after && b.end > s - before), "case {case}: clear of other bookings and their buffers");
            }
            if let Some(&n) = sessions.get(&s) {
                assert_eq!(o.places, a.seats - n, "case {case}: a session shows its places left");
            } else {
                if a.seats == 1 {
                    for &(bs, be) in &a.busy {
                        let freed = a.hole.is_some_and(|(hs, he)| hs <= bs && he >= be);
                        assert!(freed || !(bs < s + dur + after && be > s - before), "case {case}: clear of busy times");
                    }
                }
                for b in a.booked.iter().filter(|b| b.same_type) {
                    assert!(!(b.start - before < s + dur + after && b.end + after > s - before), "case {case}: clear of sessions and their buffers");
                }
                let same_day = sessions.keys().filter(|&&t| local_day(&z, t) == local_day(&z, s)).count() as i64;
                assert!(a.daily_cap == 0 || same_day < a.daily_cap, "case {case}: the daily cap holds");
            }
        }
    }
}

#[test]
fn the_boundary_never_panics_on_any_numbers() {
    let mut r = Rng(0xf00d_0000_0000_0042);
    let specials = [f64::NAN, f64::INFINITY, f64::NEG_INFINITY, -0.0, 0.5, 1e16, -1e16, 1e300];
    for _ in 0..20_000 {
        let mut v = if r.int(0, 1) == 0 { encode(&random_ask(&mut r)) } else { (0..r.int(0, 40)).map(|_| r.int(-3, 2000) as f64).collect() };
        for _ in 0..r.int(0, 4) {
            if v.is_empty() {
                break;
            }
            let i = r.int(0, v.len() as i64 - 1) as usize;
            v[i] = if r.int(0, 1) == 0 { r.pick(&specials) } else { r.int(-5, 100) as f64 };
        }
        if r.int(0, 3) == 0 {
            v.truncate(r.int(0, v.len() as i64) as usize);
        }
        if let Ok(a) = read_ask(&v) {
            open_times(&Fixed(0), &a);
        }
    }
}

// Calendar text

fn cal(events: &[&[&str]]) -> String {
    events
        .iter()
        .map(|ev| ["BEGIN:VEVENT"].iter().chain(ev.iter()).chain(["END:VEVENT"].iter()).copied().collect::<Vec<_>>().join("\r\n"))
        .collect::<Vec<_>>()
        .join("\r\n")
}
fn utc(y: i64, m: i64, d: i64, hh: i64, mm: i64) -> i64 {
    ics::days_from_civil(y, m, d) * DAY + hh * H + mm * MIN
}
const ALL: (i64, i64) = (0, 4_102_444_800_000);
fn read(events: &[&[&str]]) -> Vec<(i64, i64)> {
    read_in(events, ALL.0, ALL.1)
}
fn read_in(events: &[&[&str]], from: i64, to: i64) -> Vec<(i64, i64)> {
    let (got, held) = busy(&Owner, &cal(events), from, to);
    assert_eq!(held, 0, "every event read exactly");
    got
}
/// What one event that can't be read exactly holds, in all of `ALL`.
fn held(event: &[&str]) -> Vec<(i64, i64)> {
    let (got, held) = busy(&Owner, &cal(&[event]), ALL.0, ALL.1);
    assert_eq!(held, 1, "{event:?}");
    got
}

#[test]
fn reads_zones_whole_days_durations_free_events_and_folded_lines() {
    let got = read(&[
        &["DTSTART;TZID=America/New_York:20270315T090000", "DTEND;TZID=America/New_York:20270315T100000"],
        &["DTSTART;VALUE=DATE:20270316", "DTEND;VALUE=DATE:20270317"],
        &["DTSTART:20270317T100000Z", "DURATION:PT1H30M"],
        &["DTSTART:20270318T100000Z", "DTEND:20270318T110000Z", "STATUS:CANCELLED"],
        &["DTSTART:20270318T120000Z", "DTEND:20270318T130000Z", "TRANSP:TRANSPARENT"],
        &["DTSTART:20270319T100000Z", "DTEND:20270319T11", " 0000Z"],
        &["DTSTART:20270320T100000Z", "DTEND:20270320T110000Z", "BEGIN:VALARM", "TRIGGER:-PT15M", "DTSTART:19990101T000000Z", "END:VALARM"],
    ]);
    assert_eq!(
        got,
        vec![
            (utc(2027, 3, 15, 13, 0), utc(2027, 3, 15, 14, 0)),   // New York, after its clocks went forward
            (utc(2027, 3, 15, 18, 30), utc(2027, 3, 16, 18, 30)), // a whole day in the owner's timezone
            (utc(2027, 3, 17, 10, 0), utc(2027, 3, 17, 11, 30)),
            (utc(2027, 3, 19, 10, 0), utc(2027, 3, 19, 11, 0)),
            (utc(2027, 3, 20, 10, 0), utc(2027, 3, 20, 11, 0)), // the alarm's own time is ignored
        ]
    );
}

#[test]
fn a_zone_the_platform_doesnt_know_holds_every_hour_it_could_mean_not_the_owners() {
    // 9:00 to 10:00 somewhere: from 9:00 in the zone furthest ahead to 10:00 in the one furthest behind.
    for start in ["DTSTART;TZID=W. Europe Standard Time:20270321T090000", "DTSTART;TZID=\"Mars/Olympus;Mons\":20270321T090000"] {
        assert_eq!(held(&[start, "DURATION:PT1H"]), vec![(utc(2027, 3, 20, 19, 0), utc(2027, 3, 22, 0, 0))], "{start}");
    }
    let known = "DTSTART;TZID=America/New_York:20270104T090000";
    assert_eq!(held(&[known, "DTEND;TZID=Customized Time Zone:20270104T100000"]), vec![(utc(2027, 1, 3, 19, 0), utc(2027, 1, 5, 0, 0))]);
    assert_eq!(held(&[known, "EXDATE;TZID=Customized Time Zone:20270105T090000"]), vec![(utc(2027, 1, 3, 19, 0), utc(2027, 1, 4, 23, 0))]);
    assert_eq!(held(&[known, "RDATE;TZID=Customized Time Zone:20270106T090000"]), vec![ALL], "an extra date can be anywhere");
}

#[test]
fn an_event_that_cant_be_read_holds_only_the_time_it_may_cover() {
    let (from, to) = (utc(2027, 1, 1, 0, 0), utc(2027, 2, 1, 0, 0));
    let text = cal(&[
        &["DTSTART;TZID=W. Europe Standard Time:20270104T090000", "DTEND;TZID=W. Europe Standard Time:20270104T100000"],
        &["DTSTART:20270111T090000Z", "DURATION:PT1H"],
        // Outside the range, or cancelled: nothing to hold.
        &["DTSTART;TZID=W. Europe Standard Time:20300104T090000", "DURATION:PT1H"],
        &["DTSTART;TZID=W. Europe Standard Time:20270118T090000", "DURATION:PT1H", "STATUS:CANCELLED"],
    ]);
    assert_eq!(busy(&Owner, &text, from, to), (vec![(utc(2027, 1, 3, 19, 0), utc(2027, 1, 5, 0, 0)), (utc(2027, 1, 11, 9, 0), utc(2027, 1, 11, 10, 0))], 2));
}

#[test]
fn daily_and_weekly_repeats_honour_count_interval_until_and_days() {
    let daily = read(&[&["DTSTART:20270105T090000Z", "DTEND:20270105T100000Z", "RRULE:FREQ=DAILY;COUNT=3"]]);
    assert_eq!(daily.iter().map(|b| b.0).collect::<Vec<_>>(), vec![utc(2027, 1, 5, 9, 0), utc(2027, 1, 6, 9, 0), utc(2027, 1, 7, 9, 0)]);
    // Every other week on Monday and Wednesday, from Monday 4 January, until the 20th.
    let weekly = read(&[&["DTSTART:20270104T090000Z", "DURATION:PT30M", "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20270120T090000Z"]]);
    assert_eq!(
        weekly.iter().map(|b| b.0).collect::<Vec<_>>(),
        vec![utc(2027, 1, 4, 9, 0), utc(2027, 1, 6, 9, 0), utc(2027, 1, 18, 9, 0), utc(2027, 1, 20, 9, 0)]
    );
}

#[test]
fn monthly_and_yearly_repeats_pick_the_right_days() {
    let firsts = |ev: &[&str]| read(&[ev]).iter().take(4).map(|b| b.0).collect::<Vec<_>>();
    assert_eq!(
        firsts(&["DTSTART:20270129T090000Z", "DURATION:PT1H", "RRULE:FREQ=MONTHLY;BYDAY=-1FR;COUNT=3"]),
        vec![utc(2027, 1, 29, 9, 0), utc(2027, 2, 26, 9, 0), utc(2027, 3, 26, 9, 0)],
        "the last Friday"
    );
    assert_eq!(
        firsts(&["DTSTART:20270131T090000Z", "DURATION:PT1H", "RRULE:FREQ=MONTHLY;COUNT=3"]),
        vec![utc(2027, 1, 31, 9, 0), utc(2027, 3, 31, 9, 0), utc(2027, 5, 31, 9, 0)],
        "months without a 31st are skipped"
    );
    assert_eq!(
        firsts(&["DTSTART:20271125T090000Z", "DURATION:PT1H", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=4TH;COUNT=3"]),
        vec![utc(2027, 11, 25, 9, 0), utc(2028, 11, 23, 9, 0), utc(2029, 11, 22, 9, 0)],
        "the fourth Thursday of November"
    );
    assert_eq!(firsts(&["DTSTART;VALUE=DATE:20280229", "RRULE:FREQ=YEARLY;COUNT=2"]).len(), 2, "29 February comes back in 2032");
}

#[test]
fn a_repeat_keeps_its_local_time_across_a_clock_change() {
    let got = read(&[&["DTSTART;TZID=America/New_York:20270308T090000", "DTEND;TZID=America/New_York:20270308T100000", "RRULE:FREQ=WEEKLY;COUNT=2"]]);
    assert_eq!(got, vec![(utc(2027, 3, 8, 14, 0), utc(2027, 3, 8, 15, 0)), (utc(2027, 3, 15, 13, 0), utc(2027, 3, 15, 14, 0))]);
}

#[test]
fn removed_moved_and_cancelled_occurrences_of_a_series_are_honoured() {
    let got = read(&[
        &["UID:s1", "DTSTART:20270104T090000Z", "DTEND:20270104T100000Z", "RRULE:FREQ=DAILY;COUNT=5", "EXDATE:20270105T090000Z,20270106T090000Z"],
        &["UID:s1", "RECURRENCE-ID:20270107T090000Z", "DTSTART:20270107T150000Z", "DTEND:20270107T160000Z"],
        &["UID:s1", "RECURRENCE-ID:20270108T090000Z", "DTSTART:20270108T090000Z", "DTEND:20270108T100000Z", "STATUS:CANCELLED"],
        &["UID:s2", "DTSTART:20270104T120000Z", "DTEND:20270104T130000Z", "RDATE:20270110T120000Z"],
    ]);
    assert_eq!(
        got,
        vec![
            (utc(2027, 1, 4, 9, 0), utc(2027, 1, 4, 10, 0)),
            (utc(2027, 1, 4, 12, 0), utc(2027, 1, 4, 13, 0)),
            (utc(2027, 1, 7, 15, 0), utc(2027, 1, 7, 16, 0)),
            (utc(2027, 1, 10, 12, 0), utc(2027, 1, 10, 13, 0)),
        ]
    );
}

#[test]
fn only_the_asked_range_comes_back_and_an_endless_series_stops_there() {
    let ev: &[&str] = &["DTSTART:20200101T090000Z", "DURATION:PT1H", "RRULE:FREQ=DAILY"];
    let got = read_in(&[ev], utc(2027, 1, 1, 0, 0), utc(2027, 1, 3, 0, 0));
    assert_eq!(got, vec![(utc(2027, 1, 1, 9, 0), utc(2027, 1, 1, 10, 0)), (utc(2027, 1, 2, 9, 0), utc(2027, 1, 2, 10, 0))]);
}

#[test]
fn an_old_endless_series_only_looks_up_zones_near_the_asked_range() {
    /// New York by name, counting every lookup.
    struct Counted(std::cell::Cell<u32>);
    impl Zones for Counted {
        fn owner(&self, _: i64) -> i64 {
            0
        }
        fn named(&self, _: &str, ms: i64) -> Option<i64> {
            self.0.set(self.0.get() + 1);
            Some(NewYork.offset(ms))
        }
    }
    let z = Counted(std::cell::Cell::new(0));
    let (from, to) = (utc(2027, 1, 1, 0, 0), utc(2027, 1, 3, 0, 0));
    let text = cal(&[&["DTSTART;TZID=America/New_York:20000101T090000", "DURATION:PT1H", "RRULE:FREQ=DAILY"]]);
    assert_eq!(busy(&z, &text, from, to).0, vec![(utc(2027, 1, 1, 14, 0), utc(2027, 1, 1, 15, 0)), (utc(2027, 1, 2, 14, 0), utc(2027, 1, 2, 15, 0))]);
    assert!(z.0.get() < 100, "{} zone lookups for 27 years of a daily event", z.0.get());
    // Skipped starts still count towards COUNT, and a long occurrence that began before the range still shows.
    let count = cal(&[&["DTSTART;TZID=America/New_York:20261201T090000", "DURATION:PT1H", "RRULE:FREQ=DAILY;COUNT=32"]]);
    assert_eq!(busy(&z, &count, from, to).0, vec![(utc(2027, 1, 1, 14, 0), utc(2027, 1, 1, 15, 0))]);
    let long = cal(&[&["DTSTART:20261201T090000Z", "DURATION:P10D", "RRULE:FREQ=WEEKLY"]]);
    assert_eq!(busy(&z, &long, from, to).0[0], (utc(2026, 12, 22, 9, 0), utc(2027, 1, 1, 9, 0)));
}

#[test]
fn anything_not_read_exactly_holds_all_the_time_it_may_cover() {
    let from_start = vec![(utc(2027, 1, 3, 19, 0), ALL.1)];
    for rule in [
        "FREQ=HOURLY",
        "FREQ=MONTHLY;BYSETPOS=-1;BYDAY=MO",
        "FREQ=WEEKLY;BYDAY=2MO",
        "FREQ=YEARLY;BYDAY=MO",
        "FREQ=DAILY;COUNT=2;UNTIL=20280101T000000Z",
        "INTERVAL=2",
        "FREQ=DAILY;INTERVAL=0",
    ] {
        let line = format!("RRULE:{rule}");
        assert_eq!(held(&["DTSTART:20270104T090000Z", "DURATION:PT1H", &line]), from_start, "{rule}");
    }
    for start in ["DTSTART:20270230T090000Z", "DTSTART:2027010", "DTSTART:20270104T250000Z", "DTSTART:2027é104T090000Z"] {
        assert_eq!(held(&[start, "DURATION:PT1H"]), vec![ALL], "{start}");
    }
    for length in ["DURATION:PT1H30", "DURATION:P1.5D", "DURATION:-PT1H", "DURATION:P"] {
        assert_eq!(held(&["DTSTART:20270104T090000Z", length]), from_start, "{length}");
    }
    // Units can repeat. These once added up past the largest number, and the event's time was lost.
    for length in [format!("DURATION:P{}", "999999999W".repeat(16)), format!("DURATION:PT{}", "999999999H".repeat(3000)), "DURATION:P3651D".into()] {
        assert_eq!(held(&["DTSTART:20270104T090000Z", &length]), from_start, "{}", &length[..15]);
    }
    // About 740,000 days each since year 1: three together pass the calendar's budget, and the one past it holds its time.
    let walk: &[&str] = &["DTSTART:00010101T090000Z", "DURATION:PT1H", "RRULE:FREQ=DAILY"];
    let (from, to) = (utc(2027, 1, 1, 0, 0), utc(2027, 3, 1, 0, 0));
    let (got, held) = busy(&Owner, &cal(&[walk; 3]), from, to);
    assert_eq!(held, 1, "too long to walk");
    assert!(got.contains(&(from, to)));
}

#[test]
fn many_long_repeats_share_one_budget() {
    // About 83,000 days each: twenty fit, thirty together walk too far to answer quickly, so the rest hold their time.
    let never: &[&str] = &["DTSTART:18000101T090000Z", "DURATION:PT1H", "RRULE:FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30"];
    let (from, to) = (utc(2027, 1, 1, 0, 0), utc(2027, 3, 1, 0, 0));
    assert_eq!(read_in(&[never; 20], from, to), vec![]);
    let (got, held) = busy(&Owner, &cal(&[never; 30]), from, to);
    assert_eq!(got, vec![(from, to)]);
    assert!(held > 0);
}

#[test]
fn a_yearly_rule_is_charged_for_every_day_it_scans() {
    // Each walks about 2,000 years of 12 full months: a handful use up the budget instead of a thousand.
    let days = (1..=31).chain(-31..=-1).map(|n| n.to_string()).collect::<Vec<_>>().join(",");
    let rule = format!("RRULE:FREQ=YEARLY;BYMONTH=1,2,3,4,5,6,7,8,9,10,11,12;BYMONTHDAY={days};BYDAY=MO");
    let ev: &[&str] = &["DTSTART:00010101T090000Z", "DURATION:PT1H", &rule];
    let started = std::time::Instant::now();
    let (_, held) = busy(&Owner, &cal(&[ev; 200]), utc(2027, 1, 1, 0, 0), utc(2027, 3, 1, 0, 0));
    assert!(held >= 190, "{held}");
    assert!(started.elapsed().as_secs() < 30, "{:?}", started.elapsed());
}

#[test]
fn many_removed_dates_against_many_extra_dates_stay_quick() {
    // 60,000 distinct dates after the window: each removed date is checked against each extra one.
    let list = (0..60_000).map(|i| format!("{:04}{:02}{:02}T090000Z", 2030 + i / 336, 1 + (i % 336) / 28, 1 + i % 28)).collect::<Vec<_>>().join(",");
    let (rdate, exdate) = (format!("RDATE:{list}"), format!("EXDATE:{list}"));
    let started = std::time::Instant::now();
    let _ = busy(&Owner, &cal(&[&["DTSTART:20270101T090000Z", "DURATION:PT1H", &rdate, &exdate]]), utc(2027, 1, 1, 0, 0), utc(2027, 3, 1, 0, 0));
    assert!(started.elapsed().as_secs() < 30, "{:?}", started.elapsed());
}

#[test]
fn a_padded_repeat_list_is_held_quickly_and_a_full_one_still_reads() {
    let padded = format!("RRULE:FREQ=DAILY;BYMONTHDAY={}", vec!["-31"; 10_000].join(","));
    let started = std::time::Instant::now();
    assert_ne!(held(&["DTSTART:18000101T090000Z", "DURATION:PT1H", &padded]), vec![]);
    assert!(started.elapsed().as_secs() < 5, "{:?}", started.elapsed());
    let days = (1..=31).chain(-31..=-1).map(|n| n.to_string()).collect::<Vec<_>>().join(",");
    let every =
        |rule: String| read_in(&[&["DTSTART:20270101T090000Z", "DURATION:PT1H", &format!("RRULE:{rule}")]], utc(2027, 1, 1, 0, 0), utc(2027, 1, 4, 0, 0)).len();
    assert_eq!(every(format!("FREQ=DAILY;BYMONTHDAY={days};BYMONTH=1,2,3,4,5,6,7,8,9,10,11,12")), 3);
    assert_eq!(every(format!("FREQ=MONTHLY;BYMONTHDAY={days}")), 3);
    let weekdays = (-5..=5)
        .flat_map(|n| ["SU", "MO", "TU", "WE", "TH", "FR", "SA"].map(|w| if n == 0 { w.to_string() } else { format!("{n}{w}") }))
        .collect::<Vec<_>>()
        .join(",");
    assert_eq!(every(format!("FREQ=MONTHLY;BYDAY={weekdays}")), 3);
    for rule in
        [format!("FREQ=DAILY;BYMONTHDAY={days},1,1"), "FREQ=YEARLY;BYMONTH=1,1,2,3,4,5,6,7,8,9,10,11,12".into(), format!("FREQ=MONTHLY;BYDAY={weekdays},MO")]
    {
        assert_ne!(held(&["DTSTART:20270101T090000Z", "DURATION:PT1H", &format!("RRULE:{rule}")]), vec![], "{rule}");
    }
}

#[test]
fn too_many_extra_dates_hold_the_whole_range() {
    let (from, to) = (utc(2027, 1, 1, 0, 0), utc(2027, 3, 1, 0, 0));
    let list = |n: i64| (0..n).map(|i| format!("{:04}{:02}{:02}T090000", 2030 + i / 336, 1 + (i % 336) / 28, 1 + i % 28)).collect::<Vec<_>>().join(",");
    let (fine, many) = (format!("RDATE:{}", list(20_000)), format!("RDATE:{}", list(20_001)));
    assert_eq!(busy(&Owner, &cal(&[&["DTSTART:20270105T090000", "DURATION:PT1H", &fine]]), from, to).1, 0);
    let started = std::time::Instant::now();
    assert_eq!(busy(&Owner, &cal(&[&["DTSTART:20270105T090000", "DURATION:PT1H", &many]]), from, to), (vec![(from, to)], 1));
    assert!(started.elapsed().as_secs() < 5, "{:?}", started.elapsed());
}

#[test]
fn a_held_repeat_with_extra_dates_holds_the_whole_range() {
    // The walk from year 1 runs past the budget; its extra date lies before its start, inside the range asked about.
    let walk: &[&str] = &["DTSTART:00010101T090000Z", "DURATION:PT1H", "RRULE:FREQ=DAILY"];
    let late: &[&str] = &["DTSTART:20280101T090000Z", "DURATION:PT1H", "RRULE:FREQ=DAILY", "RDATE:20270110T090000Z"];
    let (from, to) = (utc(2027, 1, 1, 0, 0), utc(2027, 3, 1, 0, 0));
    let (got, held) = busy(&Owner, &cal(&[walk, walk, walk, late]), from, to);
    assert!(held >= 1);
    assert!(got.iter().any(|&(s, e)| s <= utc(2027, 1, 10, 9, 0) && e >= utc(2027, 1, 10, 10, 0)), "the extra date stays busy");
}

#[test]
fn too_many_events_hold_the_whole_range() {
    let one: &[&str] = &["DTSTART:20270105T090000Z", "DURATION:PT1H"];
    let (from, to) = (utc(2027, 1, 1, 0, 0), utc(2027, 3, 1, 0, 0));
    assert_eq!(read_in(&vec![one; 20_000], from, to).len(), 1);
    assert_eq!(busy(&Owner, &cal(&vec![one; 20_001]), from, to), (vec![(from, to)], 20_001));
}

#[test]
fn the_calendar_reader_never_panics_on_any_text() {
    let mut r = Rng(0xca1e_da12_0000_0007);
    let pieces = [
        "BEGIN:VEVENT",
        "END:VEVENT",
        "BEGIN:VALARM",
        "END:VALARM",
        "DTSTART:20270104T090000Z",
        "DTSTART;VALUE=DATE:20270104",
        "DTSTART;TZID=America/New_York:20270104T090000",
        "DTEND:20270104T100000Z",
        "DURATION:PT1H",
        "DURATION:-P1W",
        "DURATION:P",
        "RRULE:FREQ=DAILY;COUNT=3",
        "RRULE:FREQ=WEEKLY;BYDAY=MO,FR",
        "RRULE:FREQ=MONTHLY;BYMONTHDAY=-1",
        "RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29",
        "RRULE:FREQ=MONTHLY;BYDAY=5SU",
        "EXDATE:20270105T090000Z",
        "RDATE;VALUE=PERIOD:x",
        "RECURRENCE-ID:20270105T090000Z",
        "UID:a",
        "STATUS:CANCELLED",
        "TRANSP:TRANSPARENT",
        " folded",
        "\t",
        ";",
        ":",
        "\"",
        "é",
        "\u{0}",
        "DTSTART;TZID=\"x:",
        "BYDAY=é",
        "RRULE:FREQ=DAILY;BYDAY=éMO",
    ];
    for _ in 0..4000 {
        let mut text = String::new();
        for _ in 0..r.int(0, 30) {
            text.push_str(r.pick(&pieces));
            if r.int(0, 4) == 0 {
                text.push(char::from_u32(r.int(0, 0x2FF) as u32).unwrap_or('x'));
            }
            text.push_str(r.pick(&["\r\n", "\n", "", "\r\n "]));
        }
        let _ = busy(&Owner, &text, utc(2027, 1, 1, 0, 0), utc(2027, 3, 1, 0, 0));
    }
}

#[test]
fn a_team_meeting_needs_every_piece_free_for_every_host() {
    assert_eq!(shared_piece(60, &[]), 15);
    assert_eq!(shared_piece(20, &[540, 1020]), 5);
    assert_eq!(shared_piece(30, &[550]), 5);
    let at = |m: i64| MON + m * MIN;
    let quarters = |from: i64, to: i64| (0..(to - from) / 15).rev().map(|i| at(from + i * 15)).collect::<Vec<_>>();
    let mine = [at(0), at(30), at(60), at(90)];
    assert_eq!(shared_starts(&mine, vec![quarters(0, 90)], 30, 15), [at(0), at(30), at(60)]);
    // The second of the others is free from 0:45 only.
    assert_eq!(shared_starts(&mine, vec![quarters(0, 120), quarters(45, 120)], 30, 15), [at(60), at(90)]);
    assert_eq!(shared_starts(&mine, vec![vec![]], 30, 15), [0; 0]);
}

fn hours_window(weekday: i64, start_min: i64, end_min: i64) -> Window {
    Window { weekday, start_min, end_min }
}

#[test]
fn hours_can_touch_and_come_in_any_order_but_not_overlap() {
    assert_eq!(check_hours(&[]), Ok(()));
    assert_eq!(check_hours(&[hours_window(0, 0, 1440)]), Ok(()));
    assert_eq!(check_hours(&[hours_window(1, 540, 720), hours_window(1, 720, 780)]), Ok(()));
    assert_eq!(check_hours(&[hours_window(1, 720, 780), hours_window(1, 540, 720)]), Ok(()));
    assert_eq!(check_hours(&[hours_window(1, 540, 720), hours_window(2, 540, 720)]), Ok(()));
    assert_eq!(check_hours(&[hours_window(1, 540, 721), hours_window(1, 720, 780)]), Err(BadHours::Overlap));
    assert_eq!(check_hours(&[hours_window(1, 720, 780), hours_window(1, 540, 721)]), Err(BadHours::Overlap));
}

#[test]
fn bad_hours_name_the_first_bad_window_or_overlap() {
    assert_eq!(check_hours(&[hours_window(7, 540, 720)]), Err(BadHours::Weekday));
    assert_eq!(check_hours(&[hours_window(-1, 540, 720)]), Err(BadHours::Weekday));
    assert_eq!(check_hours(&[hours_window(1, 540, 540)]), Err(BadHours::Window));
    assert_eq!(check_hours(&[hours_window(1, 540, 1441)]), Err(BadHours::Window));
    assert_eq!(check_hours(&[hours_window(7, 0, -1), hours_window(1, 0, 1)]), Err(BadHours::Weekday));
    // A bad window after an overlap still answers Window, because every window is read before overlaps are checked.
    assert_eq!(check_hours(&[hours_window(1, 540, 720), hours_window(1, 600, 780), hours_window(1, 540, 540)]), Err(BadHours::Window));
}

#[test]
fn lengths_are_at_most_eight() {
    assert_eq!(check_lengths(&[5, 6, 7, 8, 9, 10, 11, 12]), Ok(()));
    assert_eq!(check_lengths(&[5, 6, 7, 8, 9, 10, 11, 12, 13]), Err(BadLengths::TooMany));
    assert_eq!(check_lengths(&[5, 6, 7, 8, 9, 10, 11, 12, 481]), Err(BadLengths::TooMany));
    assert_eq!(check_lengths(&[5, 5, 7, 8, 9, 10, 11, 12, 13]), Err(BadLengths::TooMany));
}

#[test]
fn lengths_stay_from_5_to_480() {
    assert_eq!(check_lengths(&[4]), Err(BadLengths::Minutes));
    assert_eq!(check_lengths(&[5]), Ok(()));
    assert_eq!(check_lengths(&[480]), Ok(()));
    assert_eq!(check_lengths(&[481]), Err(BadLengths::Minutes));
    assert_eq!(check_lengths(&[]), Ok(()));
    assert_eq!(check_lengths(&[30, 30, 481]), Err(BadLengths::Minutes), "a bad length is named before a repeated one");
}

#[test]
fn lengths_cannot_repeat() {
    assert_eq!(check_lengths(&[30, 60, 30]), Err(BadLengths::Twice));
}

#[test]
fn a_picked_length_is_the_first_offered_or_the_one_asked_for() {
    assert_eq!(pick_length(&[30, 60], None), Some(30));
    assert_eq!(pick_length(&[], None), None);
    assert_eq!(pick_length(&[30], Some(30)), Some(30));
    assert_eq!(pick_length(&[30, 60], Some(60)), Some(60));
    assert_eq!(pick_length(&[30, 60], Some(45)), None);
    assert_eq!(pick_length(&[], Some(45)), None);
}

fn answer_ask<'a>(kind: Kind, required: bool, longest: usize, given: Vec<&'a str>, options: Vec<&'a str>) -> AnswerAsk<'a> {
    AnswerAsk { kind, required, longest, min: None, max: None, given, options }
}
fn text_ask(given: &str) -> AnswerAsk<'_> {
    answer_ask(Kind::Text, true, 200, vec![given], vec![])
}
fn phone_ask(given: &str) -> AnswerAsk<'_> {
    answer_ask(Kind::Phone, true, 200, vec![given], vec![])
}
fn number_ask(given: &str, min: Option<f64>, max: Option<f64>) -> AnswerAsk<'_> {
    let mut a = answer_ask(Kind::Number, true, 30, vec![given], vec![]);
    a.min = min;
    a.max = max;
    a
}

#[test]
fn answers_trim_javascript_space_and_normalize_line_breaks() {
    assert_eq!(check_answer_rule(&text_ask("\u{00A0}\u{FEFF}\u{3000}hi\u{2028}")), Ok("hi".to_owned()));
    assert_eq!(check_answer_rule(&text_ask("\u{0085}hi")), Ok("\u{0085}hi".to_owned()));
    assert_eq!(check_answer_rule(&text_ask("  \r\n a\r\nb\rc\r ")), Ok("a\nb\nc".to_owned()));
}

#[test]
fn empty_answers_are_left_out_unless_required() {
    assert_eq!(check_answer_rule(&text_ask(" \r\n ")), Err(Bad::Missing));
    let mut optional = text_ask("\u{00A0}\r\n");
    optional.required = false;
    assert_eq!(check_answer_rule(&optional), Ok(String::new()));
    let many = answer_ask(Kind::Many, true, 100, vec![], vec!["A", "B"]);
    assert_eq!(check_answer_rule(&many), Err(Bad::Missing));
    let optional_many = answer_ask(Kind::Many, false, 100, vec![], vec!["A", "B"]);
    assert_eq!(check_answer_rule(&optional_many), Ok(String::new()));
}

#[test]
fn answers_are_measured_in_utf16_units() {
    let fits = "😀".repeat(100);
    assert_eq!(check_answer_rule(&text_ask(&fits)), Ok(fits));
    assert_eq!(check_answer_rule(&text_ask(&"😀".repeat(101))), Err(Bad::TooLong));
}

#[test]
fn answers_refuse_control_characters_after_length() {
    assert_eq!(check_answer_rule(&text_ask("a\tb\nc")), Ok("a\tb\nc".to_owned()));
    for c in ['\u{0000}', '\u{0008}', '\u{000B}', '\u{001F}', '\u{007F}'] {
        assert_eq!(check_answer_rule(&text_ask(&format!("a{c}b"))), Err(Bad::Characters), "{c:?}");
    }
    let too_long = format!("{}\u{0007}", "a".repeat(200));
    assert_eq!(check_answer_rule(&text_ask(&too_long)), Err(Bad::TooLong));
    let bad_phone = phone_ask("+1 2345\u{0007}");
    assert_eq!(check_answer_rule(&bad_phone), Err(Bad::Characters));
}

#[test]
fn phone_answers_need_five_digits_and_at_most_thirty_characters_after_plus() {
    assert_eq!(check_answer_rule(&phone_ask("1234")), Err(Bad::Phone));
    assert_eq!(check_answer_rule(&phone_ask("(1234)")), Err(Bad::Phone));
    assert_eq!(check_answer_rule(&phone_ask("12345")), Ok("12345".to_owned()));
    let thirty = format!("+{}", "1".repeat(30));
    let thirty_one = format!("+{}", "1".repeat(31));
    assert_eq!(check_answer_rule(&phone_ask(&thirty)), Ok(thirty));
    assert_eq!(check_answer_rule(&phone_ask(&thirty_one)), Err(Bad::Phone));
    assert_eq!(check_answer_rule(&phone_ask("+1\u{00A0}415 555 0123")), Ok("+1\u{00A0}415 555 0123".to_owned()));
    assert_eq!(check_answer_rule(&phone_ask("+1\u{FEFF}2345")), Ok("+1\u{FEFF}2345".to_owned()));
    assert_eq!(check_answer_rule(&phone_ask("+1\u{0085}2345")), Err(Bad::Phone));
    assert_eq!(check_answer_rule(&phone_ask("٠١٢٣٤٥")), Err(Bad::Phone));
    assert_eq!(check_answer_rule(&phone_ask("+1+2345")), Err(Bad::Phone));
}

#[test]
fn choice_answers_must_equal_an_option_after_trim() {
    let options = vec!["1", "2 to 10", "11+"];
    let good = answer_ask(Kind::Choice, true, 100, vec![" 11+ "], options.clone());
    assert_eq!(check_answer_rule(&good), Ok("11+".to_owned()));
    let bad = answer_ask(Kind::Choice, true, 100, vec!["50"], options);
    assert_eq!(check_answer_rule(&bad), Err(Bad::Choice));
}

#[test]
fn number_answers_use_plain_decimal_notation() {
    for good in ["-0.5", "007", "0", "-0", "1234567890.123"] {
        assert_eq!(check_answer_rule(&number_ask(good, None, None)), Ok(good.to_owned()), "{good}");
    }
    for bad in ["1e3", "1.", ".5", "+1", "١", "-", "1..2", "1.2.3", "1 2", "1a"] {
        assert_eq!(check_answer_rule(&number_ask(bad, None, None)), Err(Bad::Number), "{bad}");
    }
}

#[test]
fn number_answers_compare_with_fractional_bounds() {
    assert_eq!(check_answer_rule(&number_ask("1.5", Some(1.5), Some(2.5))), Ok("1.5".to_owned()));
    assert_eq!(check_answer_rule(&number_ask("2.5", Some(1.5), Some(2.5))), Ok("2.5".to_owned()));
    assert_eq!(check_answer_rule(&number_ask("1.49", Some(1.5), Some(2.5))), Err(Bad::Range));
    assert_eq!(check_answer_rule(&number_ask("2.51", Some(1.5), Some(2.5))), Err(Bad::Range));
    assert_eq!(check_answer_rule(&number_ask("1.49", Some(1.5), None)), Err(Bad::Range));
    assert_eq!(check_answer_rule(&number_ask("99", Some(1.5), None)), Ok("99".to_owned()));
    assert_eq!(check_answer_rule(&number_ask("2.51", None, Some(2.5))), Err(Bad::Range));
    assert_eq!(check_answer_rule(&number_ask("-99", None, Some(2.5))), Ok("-99".to_owned()));
    assert_eq!(check_answer_rule(&number_ask("lots", Some(1.5), Some(2.5))), Err(Bad::Number));
}

#[test]
fn many_answers_keep_offered_order_and_refuse_other_choices() {
    let options = vec!["Design", "Code", "Hiring"];
    let picked = answer_ask(Kind::Many, true, 100, vec!["Hiring", "Design", "Hiring"], options.clone());
    assert_eq!(check_answer_rule(&picked), Ok("Design, Hiring".to_owned()));
    let bad = answer_ask(Kind::Many, false, 100, vec!["Sales"], options);
    assert_eq!(check_answer_rule(&bad), Err(Bad::Choice));
}

#[allow(clippy::cast_precision_loss)]
fn answer_numbers(kind: i64, required: bool, longest: i64, min: f64, max: f64, given: &[usize], options: &[usize]) -> Vec<f64> {
    let mut v = vec![VERSION as f64, 0.0, kind as f64, if required { 1.0 } else { 0.0 }, longest as f64, min, max];
    v.push(given.len() as f64);
    v.extend(given.iter().map(|&n| n as f64));
    v.push(options.len() as f64);
    v.extend(options.iter().map(|&n| n as f64));
    v[1] = v.len() as f64;
    v
}

#[test]
#[allow(clippy::float_cmp)]
fn answer_layout_reads_texts_options_and_fractional_bounds() {
    let buf = answer_numbers(2, true, 12, 1.5, 2.5, &[5], &[6, 5]);
    let ask = read_answer(&buf, b"helloDesignOther").unwrap();
    assert_eq!(ask.kind, Kind::Choice);
    assert!(ask.required);
    assert_eq!(ask.longest, 12);
    assert_eq!((ask.min, ask.max), (Some(1.5), Some(2.5)));
    assert_eq!(ask.given, vec!["hello"]);
    assert_eq!(ask.options, vec!["Design", "Other"]);
    let none = answer_numbers(3, false, 100, f64::NAN, f64::NAN, &[], &[2]);
    let ask = read_answer(&none, b"AB").unwrap();
    assert_eq!(ask.kind, Kind::Many);
    assert!(!ask.required);
    assert_eq!((ask.min, ask.max), (None, None));
    assert_eq!(ask.options, vec!["AB"]);
}

#[test]
fn answer_layout_refuses_bad_text_lengths_leftovers_and_cut_characters() {
    let wrong = answer_numbers(0, true, 10, f64::NAN, f64::NAN, &[5], &[]);
    assert_eq!(read_answer(&wrong, b"hi").unwrap_err(), Refused::Length);
    let leftover = answer_numbers(0, true, 10, f64::NAN, f64::NAN, &[2], &[]);
    assert_eq!(read_answer(&leftover, b"hi!").unwrap_err(), Refused::Length);
    let cut = answer_numbers(0, true, 10, f64::NAN, f64::NAN, &[1], &[2]);
    assert_eq!(read_answer(&cut, "éx".as_bytes()).unwrap_err(), Refused::Length);
    let bad_utf8 = answer_numbers(0, true, 10, f64::NAN, f64::NAN, &[1], &[]);
    assert_eq!(read_answer(&bad_utf8, &[0xFF]).unwrap_err(), Refused::Range);
}

#[test]
fn answer_layout_needs_one_given_unless_many() {
    let none = answer_numbers(0, true, 10, f64::NAN, f64::NAN, &[], &[]);
    assert_eq!(read_answer(&none, b"").unwrap_err(), Refused::Range);
    let two = answer_numbers(0, true, 10, f64::NAN, f64::NAN, &[1, 1], &[]);
    assert_eq!(read_answer(&two, b"ab").unwrap_err(), Refused::Range);
    let many = answer_numbers(3, true, 10, f64::NAN, f64::NAN, &[1, 1], &[1, 1]);
    let ask = read_answer(&many, b"abAB").unwrap();
    assert_eq!(ask.kind, Kind::Many);
    assert_eq!(ask.given, vec!["a", "b"]);
    assert_eq!(ask.options, vec!["A", "B"]);
}
