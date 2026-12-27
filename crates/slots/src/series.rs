use crate::{Broken, DAY, Limits, Zone, limit_broken, local_day, zoned_to_utc};

pub const NEAR: i64 = 3;
pub const OTHERS: usize = 24;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Why {
    Taken,
    Soon,
    Ahead,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Planned {
    pub start: i64,
    pub open: bool,
    pub why: Option<Why>,
    pub others: Vec<i64>,
}

/// Starts of a repeating event at the same wall-clock time, even across clock changes.
#[must_use]
pub fn run_starts(z: &impl Zone, start: i64, every_weeks: i64, count: usize) -> Vec<i64> {
    let wall = start + z.offset(start);
    (0..count).map(|i| zoned_to_utc(z, wall + i64::try_from(i).unwrap_or(i64::MAX) * every_weeks * 7 * DAY)).collect()
}

/// Says whether each date of a run is open, or why not and which nearby times are open instead.
#[must_use]
pub fn plan_dates(z: &impl Zone, starts: &[i64], open: &[i64], now: i64, limits: &Limits) -> Vec<Planned> {
    let mut open_times = open.to_vec();
    open_times.sort_unstable();
    open_times.dedup();
    // Each date is asked of the platform once, not once for every date of the run.
    let mut days = Vec::new();
    starts
        .iter()
        .map(|&start| {
            if open_times.binary_search(&start).is_ok() {
                return Planned { start, open: true, why: None, others: Vec::new() };
            }
            let why = match limit_broken(z, start, now, limits) {
                Some(Broken::Ahead) => Why::Ahead,
                Some(Broken::Notice) => Why::Soon,
                None => Why::Taken,
            };
            let day = local_day(z, start);
            if days.is_empty() {
                days = open_times.iter().map(|&other| local_day(z, other)).collect();
            }
            let mut others: Vec<i64> = open_times.iter().zip(&days).filter(|&(_, &d)| (d - day).abs() <= NEAR * DAY).map(|(&other, _)| other).collect();
            others.sort_unstable_by_key(|&other| (other.abs_diff(start), other));
            others.truncate(OTHERS);
            others.sort_unstable();
            Planned { start, open: false, why: Some(why), others }
        })
        .collect()
}

/// Why the dates picked can't be one run.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Fault {
    /// A date isn't in its own week of the run, or is over `NEAR` days from that week's date.
    NotARun = 1,
    TooClose = 2,
}

/// How many dates of the run the picked `starts` reach over. Each belongs to its own week, so a run can't take many times on one
/// day, and `apart` (a meeting and its buffers) is the least between two of them.
///
/// # Errors
/// The first thing wrong with the dates.
pub fn run_length(z: &impl Zone, start: i64, starts: &[i64], every_weeks: i64, max: i64, apart: i64) -> Result<i64, Fault> {
    let (first, step) = (local_day(z, start), every_weeks * 7 * DAY);
    let mut last = -1;
    for &s in starts {
        let since = local_day(z, s) - first;
        let place = (since + step / 2).div_euclid(step);
        if place <= last || place >= max || (since - place * step).abs() > NEAR * DAY {
            return Err(Fault::NotARun);
        }
        last = place;
    }
    if starts.windows(2).any(|w| w[1] < w[0] + apart) {
        return Err(Fault::TooClose);
    }
    Ok(last + 1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::MIN;

    struct Utc;
    impl Zone for Utc {
        fn offset(&self, _: i64) -> i64 {
            0
        }
    }

    const H: i64 = 3_600_000;
    const SPRING: i64 = 1_805_007_600_000;
    const FALL: i64 = 1_825_567_200_000;
    struct NewYork;
    impl Zone for NewYork {
        fn offset(&self, ms: i64) -> i64 {
            if (SPRING..FALL).contains(&ms) { -4 * H } else { -5 * H }
        }
    }

    const MON: i64 = 1_797_206_400_000;

    #[test]
    fn picked_dates_make_a_run_only_in_their_own_weeks_and_apart() {
        let at = |day: i64| MON + day * DAY + 10 * H;
        let run = |days: &[i64], every, apart| run_length(&Utc, at(0), &days.iter().map(|&d| at(d)).collect::<Vec<_>>(), every, 4, apart);
        assert_eq!(run(&[0, 7, 14], 1, H), Ok(3));
        // One left out and one moved by three days.
        assert_eq!(run(&[0, 17], 1, H), Ok(3));
        assert_eq!(run(&[0, 28], 2, H), Ok(3));
        assert_eq!(run(&[0, 18], 2, H), Err(Fault::NotARun), "four days off its week");
        assert_eq!(run(&[0, 1], 1, H), Err(Fault::NotARun), "twice in one week");
        assert_eq!(run(&[7, 0], 1, H), Err(Fault::NotARun));
        assert_eq!(run(&[-7, 0], 1, H), Err(Fault::NotARun));
        assert_eq!(run(&[0, 28], 1, H), Err(Fault::NotARun), "past the most");
        assert_eq!(run(&[0, 7], 2, H), Err(Fault::NotARun), "half way between two dates");
        assert_eq!(run(&[3, 7], 1, 5 * DAY), Err(Fault::TooClose));
    }

    #[test]
    fn weekly_runs_keep_their_wall_clock_time_across_clock_changes() {
        let spring = SPRING - 7 * DAY + 8 * H;
        assert_eq!(run_starts(&NewYork, spring, 1, 3), vec![spring, SPRING + 7 * H, SPRING + 7 * DAY + 7 * H]);
        let fall = FALL - 7 * DAY + 8 * H;
        assert_eq!(run_starts(&NewYork, fall, 1, 3), vec![fall, FALL + 9 * H, FALL + 7 * DAY + 9 * H]);
    }

    #[test]
    fn weekly_and_fortnightly_runs_cross_new_year() {
        let start = MON + 14 * DAY + 10 * H;
        assert_eq!(run_starts(&Utc, start, 1, 3), vec![start, MON + 21 * DAY + 10 * H, MON + 28 * DAY + 10 * H]);
        assert_eq!(run_starts(&Utc, start, 2, 3), vec![start, MON + 28 * DAY + 10 * H, MON + 42 * DAY + 10 * H]);
    }

    #[test]
    fn a_taken_date_offers_only_open_times_within_three_local_days() {
        let start = MON + 10 * DAY + 12 * H;
        let before = MON + 7 * DAY + 9 * H;
        let after = MON + 13 * DAY + 23 * H;
        let too_far = MON + 14 * DAY;
        let open = [after, too_far, before, before];
        assert_eq!(
            plan_dates(&Utc, &[start], &open, MON, &Limits::default()),
            vec![Planned { start, open: false, why: Some(Why::Taken), others: vec![before, after] }]
        );
    }

    #[test]
    fn soon_ahead_and_open_dates_follow_limits_and_open_times() {
        let limits = Limits { min_notice: 60, max_days_ahead: 7, ..Limits::default() };
        let soon = MON + 30 * MIN;
        let ahead = MON + 8 * DAY;
        let live = MON + 20 * DAY;
        assert_eq!(
            plan_dates(&Utc, &[soon, ahead, live], &[live], MON, &limits),
            vec![
                Planned { start: soon, open: false, why: Some(Why::Soon), others: vec![] },
                Planned { start: ahead, open: false, why: Some(Why::Ahead), others: vec![] },
                Planned { start: live, open: true, why: None, others: vec![] },
            ]
        );
    }

    #[test]
    fn thirty_nearby_open_times_keep_the_nearest_twenty_four_with_earlier_on_a_tie() {
        let start = MON + 20 * DAY + 12 * H;
        let mut open = Vec::new();
        for i in 1..=12 {
            open.push(start - i * MIN);
        }
        for i in 1..=11 {
            open.push(start + i * MIN);
        }
        let early = start - 30 * MIN;
        let late = start + 30 * MIN;
        open.push(late);
        open.push(early);
        for i in 40..=44 {
            open.push(start + i * MIN);
        }
        assert_eq!(open.len(), 30);

        let planned = plan_dates(&Utc, &[start], &open, MON, &Limits::default());
        let mut expected: Vec<i64> = (1..=12).map(|i| start - i * MIN).collect();
        expected.extend((1..=11).map(|i| start + i * MIN));
        expected.push(early);
        expected.sort_unstable();
        assert_eq!(planned.len(), 1);
        assert_eq!(planned[0].start, start);
        assert!(!planned[0].open);
        assert_eq!(planned[0].why, Some(Why::Taken));
        assert_eq!(planned[0].others.len(), OTHERS);
        assert_eq!(planned[0].others, expected);
        assert!(!planned[0].others.contains(&late));
    }
}
