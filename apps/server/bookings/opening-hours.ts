// Weekly hours and special dates.
import { checkHours, localDay, zonedToUtc, type Window } from "../slots/slots.ts";
import { checkTimezone } from "../account/profile.ts";
import { datesInAll, hoursId, openElsewhere } from "../events/hours.ts";
import { type User, UserError, DAY, need, MAX_OVERRIDE_DAYS } from "./base.ts";

export async function getAvailability(db: D1Database, user: User, hoursIdArg?: unknown) {
  const setId = await hoursId(db, user, hoursIdArg);
  const rows = (await db.prepare("SELECT weekday, start_min AS startMin, end_min AS endMin FROM availability WHERE user_id = ? AND set_id IS ? ORDER BY weekday, start_min")
    .bind(user.id, setId).all<Window>()).results;
  return { timezone: user.timezone, windows: rows };
}

type DayHours = { startMin: number; endMin: number };
const HOURS_BAD = {
  weekday: "Weekday must be 0 (Sunday) to 6",
  window: "Each window needs startMin before endMin, in minutes from 0 to 1440",
  overlap: "Hours on the same day can't overlap",
};

/** Hours the engine accepts, or why not. */
function checkSavedHours(windows: Window[]) {
  const bad = checkHours(windows);
  if (bad) throw new UserError(HOURS_BAD[bad]);
}

export async function setAvailability(db: D1Database, user: User, a: { timezone?: string; windows: Window[]; hours_id?: unknown }) {
  const setId = await hoursId(db, user, a.hours_id);
  const tz = checkTimezone(a.timezone ?? user.timezone);
  need(Array.isArray(a.windows) && a.windows.length <= 50, "Windows must be a list of up to 50");
  checkSavedHours(a.windows);
  await db.batch([
    db.prepare("UPDATE users SET timezone = ? WHERE id = ?").bind(tz, user.id),
    db.prepare("DELETE FROM availability WHERE user_id = ? AND set_id IS ?").bind(user.id, setId),
    ...a.windows.map((w) => db.prepare("INSERT INTO availability (user_id, set_id, weekday, start_min, end_min) VALUES (?, ?, ?, ?, ?)")
      .bind(user.id, setId, w.weekday, w.startMin, w.endMin)),
  ]);
  return { timezone: tz, windows: a.windows };
}

export type OverrideRow = { date: string; startMin: number | null; endMin: number | null };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const isoDay = (dayMs: number) => new Date(dayMs).toISOString().slice(0, 10);
const todayIn = (tz: string) => isoDay(localDay(Date.now(), tz));

export function groupOverrides(rows: OverrideRow[]) {
  const out = new Map<string, DayHours[]>();
  for (const r of rows) {
    if (!out.has(r.date)) out.set(r.date, []);
    if (r.startMin != null && r.endMin != null) out.get(r.date)!.push({ startMin: r.startMin, endMin: r.endMin });
  }
  return out;
}

/** Upcoming dates whose hours replace the weekly hours, soonest first. Past dates are left out. */
export async function listDateOverrides(db: D1Database, user: User, hoursIdArg?: unknown) {
  const setId = await hoursId(db, user, hoursIdArg);
  const [rows, inAll, openIn] = await Promise.all([
    db.prepare("SELECT date, start_min AS startMin, end_min AS endMin FROM date_overrides WHERE user_id = ? AND set_id IS ? AND date >= ? ORDER BY date, start_min")
      .bind(user.id, setId, todayIn(user.timezone)).all<OverrideRow>().then((r) => r.results),
    datesInAll(db, user),
    openElsewhere(db, user, setId),
  ]);
  return [...groupOverrides(rows)].map(([date, windows]) => ({ date, day_off: windows.length === 0, windows, in_all_hours: inAll.has(date), open_in: windows.length ? [] : openIn(date) }));
}

/** Replace one date's hours. No windows means a day off. Bookings already on that date are kept and reported. */
export async function setDateOverride(db: D1Database, user: User, a: { date: string; windows?: DayHours[]; hours_id?: unknown; all_hours?: unknown }) {
  const setId = await hoursId(db, user, a.hours_id);
  const allHours = a.all_hours === true;
  const date = String(a.date ?? "");
  need(DATE.test(date) && isoDay(Date.parse(date + "T00:00:00Z") || 0) === date, "Date must be a real date written as YYYY-MM-DD");
  need(date >= todayIn(user.timezone), "Date must be today or later");
  need(date <= isoDay(Date.now() + MAX_OVERRIDE_DAYS * DAY), "Date must be within five years");
  const windows = a.windows ?? [];
  need(Array.isArray(windows) && windows.length <= 10, "Windows must be a list of up to 10");
  checkSavedHours(windows.map((w) => ({ weekday: 0, startMin: w.startMin, endMin: w.endMin })));
  // Which sets there are is asked inside the batch: one added while this is being saved gets the day too.
  const values = windows.length ? windows.map((w) => [w.startMin, w.endMin]) : [[null, null]];
  await db.batch([
    allHours
      ? db.prepare("DELETE FROM date_overrides WHERE user_id = ? AND date = ?").bind(user.id, date)
      : db.prepare("DELETE FROM date_overrides WHERE user_id = ? AND set_id IS ? AND date = ?").bind(user.id, setId, date),
    ...values.flatMap(([from, to]) => [
      db.prepare("INSERT INTO date_overrides (user_id, set_id, date, start_min, end_min) VALUES (?, ?, ?, ?, ?)").bind(user.id, allHours ? null : setId, date, from, to),
      ...(allHours ? [db.prepare("INSERT INTO date_overrides (user_id, set_id, date, start_min, end_min) SELECT user_id, id, ?, ?, ? FROM hour_sets WHERE user_id = ?").bind(date, from, to, user.id)] : []),
    ]),
  ]);
  const day = Date.parse(date + "T00:00:00Z"), tz = user.timezone, at = (m: number) => zonedToUtc(day + m * 60_000, tz);
  const bySet = allHours ? "" : ` AND ((e.team_id IS NOT NULL AND ? IS NULL) OR (e.team_id IS NULL AND e.hours_id IS ?))`;
  const onDate = (await db.prepare(`SELECT b.id, b.start_utc, b.end_utc, b.guest_name, e.title AS event_title FROM bookings b JOIN event_types e ON e.id = b.event_type_id
    WHERE b.user_id = ? AND b.status IN ('confirmed', 'pending') AND b.start_utc >= ? AND b.start_utc < ?${bySet} ORDER BY b.start_utc`)
    .bind(...(allHours ? [user.id, at(0), at(1440)] : [user.id, at(0), at(1440), setId, setId])).all<{ id: string; start_utc: number; end_utc: number; guest_name: string; event_title: string }>()).results;
  const bookings_outside = onDate.filter((b) => !windows.some((w) => b.start_utc >= at(w.startMin) && b.end_utc <= at(w.endMin)));
  return { date, day_off: windows.length === 0, windows, bookings_outside };
}

export async function removeDateOverride(db: D1Database, user: User, date: string, hoursIdArg?: unknown) {
  const setId = await hoursId(db, user, hoursIdArg);
  const d = String(date ?? ""), inAll = (await datesInAll(db, user)).has(d);
  const res = inAll
    ? await db.prepare("DELETE FROM date_overrides WHERE user_id = ? AND date = ?").bind(user.id, d).run()
    : await db.prepare("DELETE FROM date_overrides WHERE user_id = ? AND set_id IS ? AND date = ?").bind(user.id, setId, d).run();
  need(res.meta.changes > 0, "No override on that date");
  return { date: d, removed: true };
}
