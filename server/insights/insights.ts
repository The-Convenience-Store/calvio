// Counts of the owner's bookings, worked out from the bookings themselves, and the visits to their booking pages from the daily totals.
import { isoDay, need, type User } from "../bookings/booking.ts";
import { localDay, tzOffset, zonedToUtc } from "../slots/slots.ts";
import { visitReport } from "./visits.ts";

const DAY = 86_400_000, QUARTER = 900_000, MAX_DAYS = 366, RATE_FROM = 5; // a rate from fewer meetings says nothing

function dayOf(v: unknown): number {
  const ms = typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) ? Date.parse(v + "T00:00:00Z") : NaN;
  need(!Number.isNaN(ms) && isoDay(ms) === v, "Dates look like 2027-01-31");
  return ms;
}

/** Whole days in the owner's timezone, both ends included, matched on when each meeting starts. The last 30 days unless told otherwise. */
export async function insights(db: D1Database, user: User, a: { from?: unknown; to?: unknown; event_type_id?: unknown }, now = Date.now(), visitsADay = Infinity) {
  const tz = user.timezone;
  const to = a.to == null ? (a.from == null ? localDay(now, tz) : Math.max(localDay(now, tz), dayOf(a.from))) : dayOf(a.to);
  const from = a.from == null ? to - 29 * DAY : dayOf(a.from);
  need(from <= to, "The first day must be on or before the last day");
  need((to - from) / DAY < MAX_DAYS, `Choose ${MAX_DAYS} days or fewer`);

  const one = a.event_type_id == null ? null : String(a.event_type_id);
  const types = (await db.prepare("SELECT id, title, active, min_notice FROM event_types WHERE ((user_id = ?1 AND (team_id IS NULL OR mode IS NULL)) OR id IN (SELECT event_type_id FROM event_type_hosts WHERE user_id = ?1)) AND (?2 IS NULL OR id = ?2)").bind(user.id, one).all<{ id: string; title: string; active: number; min_notice: number }>()).results;
  need(one === null || types.length, "No event type with that id", 404);

  // The named index keeps both counts to this owner's rows in these dates, however many bookings the server holds.
  const count = <T>(cols: string, statuses: string, group: string, ...more: number[]) => db.prepare(`SELECT ${cols}, COUNT(*) AS n FROM bookings INDEXED BY bookings_user_time
    WHERE user_id = ?1 AND start_utc >= ?2 AND start_utc < ?3 AND (?4 IS NULL OR event_type_id = ?4) AND status IN (${statuses}) GROUP BY ${group}`)
    .bind(user.id, zonedToUtc(from, tz), zonedToUtc(to + DAY, tz), one, ...more).all<T & { n: number }>().then((r) => r.results);
  const [rows, quarters, visits] = await Promise.all([
    count<{ event_type_id: string; status: string; cancelled_by: string | null; over: number; missed: number }>("event_type_id, status, cancelled_by, end_utc <= ?5 AS over, no_show_at IS NOT NULL AS missed", "'confirmed', 'cancelled', 'declined'", "event_type_id, status, cancelled_by, over, missed", now),
    count<{ q: number }>(`start_utc / ${QUARTER} AS q`, "'confirmed'", "q"),
    visitReport(db, types, from, to, visitsADay),
  ]);

  const sum = (keep: (r: (typeof rows)[number]) => boolean) => rows.reduce((t, r) => t + (keep(r) ? r.n : 0), 0);
  const cancelled = (r: (typeof rows)[number]) => r.status === "cancelled", booked = (r: (typeof rows)[number]) => r.status !== "declined";
  const held = (r: (typeof rows)[number]) => r.status === "confirmed" && !!r.over, missed = (r: (typeof rows)[number]) => held(r) && !!r.missed;
  const over = sum(held), noShows = sum(missed);

  const times = new Map<number, number>();
  for (const { q, n } of quarters) {
    const wall = new Date(q * QUARTER + tzOffset(q * QUARTER, tz)), k = wall.getUTCDay() * 24 + wall.getUTCHours();
    times.set(k, (times.get(k) ?? 0) + n);
  }

  return {
    from: isoDay(from), to: isoDay(to), timezone: tz,
    bookings: sum(booked),
    cancelled: { total: sum(cancelled), by_you: sum((r) => cancelled(r) && r.cancelled_by === "owner"), by_guests: sum((r) => cancelled(r) && r.cancelled_by === "guest"), unconfirmed: sum((r) => cancelled(r) && r.cancelled_by === "unconfirmed") },
    declined: sum((r) => !booked(r)),
    no_shows: { total: noShows, meetings_over: over, percent: over < RATE_FROM ? null : Math.round((100 * noShows) / over) },
    visits: { ...visits.all, stopped_days: visits.stopped },
    popular_times: [...times].map(([k, meetings]) => ({ weekday: Math.floor(k / 24), hour: k % 24, meetings })).sort((x, y) => y.meetings - x.meetings || x.weekday - y.weekday || x.hour - y.hour),
    // Ones nobody booked are listed too, unless they're deleted.
    event_types: types.map((t) => ({ id: t.id, title: t.title, deleted: !t.active, bookings: sum((r) => r.event_type_id === t.id && booked(r)), cancelled: sum((r) => r.event_type_id === t.id && cancelled(r)), no_shows: sum((r) => r.event_type_id === t.id && missed(r)), visits: visits.of(t.id) }))
      .filter((t) => !t.deleted || t.bookings || t.visits.total).sort((x, y) => y.bookings - x.bookings || x.title.localeCompare(y.title)),
  };
}
