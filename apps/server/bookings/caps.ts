// Limits on how many sessions of an event type fit in a day, a week (from Monday) and a calendar month of the owner's timezone.
import { periodsOf, roomLeft } from "../slots/slots.ts";

const DAY = 86_400_000;
export type Caps = { id: string; daily_cap: number; week_cap: number; month_cap: number; seats?: number };
const HELD = "('confirmed', 'pending')";

/** The day, week and month a start falls in, each with its limit and what to say when it's full. */
export function periods(et: Caps, start: number, tz: string) {
  const [day, week, month] = periodsOf(start, tz) as [[number, number], [number, number], [number, number]];
  return [
    { cap: et.daily_cap, from: day[0], to: day[1], full: "That day is fully booked for this event. Pick another day." },
    { cap: et.week_cap, from: week[0], to: week[1], full: "That week is fully booked for this event. Pick another week." },
    { cap: et.month_cap, from: month[0], to: month[1], full: "That month is fully booked for this event. Pick another month." },
  ];
}

/** For an insert or update, so two requests at once can't pass a limit. Joining a group session that exists takes no more of it. */
export function capSql(et: Caps, userId: string, start: number, tz: string, excludeId = "") {
  const list = periods(et, start, tz);
  return {
    sql: list.map(() => `(? = 0 OR (SELECT COUNT(DISTINCT start_utc) FROM bookings WHERE event_type_id = ? AND user_id = ? AND status IN ${HELD} AND id <> ? AND start_utc >= ? AND start_utc < ? AND start_utc <> ?) < ?)`).join(" AND "),
    binds: list.flatMap((p) => [p.cap, et.id, userId, excludeId, p.from, p.to, start, p.cap]),
  };
}

/** Why these new sessions don't fit, counted together, or null. */
export async function capFull(db: D1Database, et: Caps, userId: string, starts: number[], tz: string, excludeId = "") {
  for (const start of starts) for (const [i, p] of periods(et, start, tz).entries()) {
    if (!p.cap) continue;
    const mine = starts.filter((s) => s >= p.from && s < p.to);
    const n = await db.prepare(`SELECT COUNT(DISTINCT start_utc) AS n FROM bookings WHERE event_type_id = ? AND user_id = ? AND status IN ${HELD} AND id <> ? AND start_utc >= ? AND start_utc < ? AND start_utc NOT IN (SELECT value FROM json_each(?))`)
      .bind(et.id, userId, excludeId, p.from, p.to, JSON.stringify(mine)).first<{ n: number }>();
    if ((n?.n ?? 0) + mine.length > p.cap) return periods(et, start, tz)[i].full;
  }
  return null;
}

/** The weeks, by their Monday, and the months that take no more sessions, in the owner's timezone. */
export type Full = { weeks: string[]; months: string[] };

/** Takes the times in a full week or month off a list, and says which of them between from and to are full. The day's limit is the slot engine's. */
export async function inRoom(db: D1Database, et: Caps, userId: string, open: number[], tz: string, from: number, to: number, excludeId = ""): Promise<{ slots: number[]; full: Full }> {
  if (!et.week_cap && !et.month_cap) return { slots: open, full: { weeks: [], months: [] } };
  const taken = (await db.prepare(`SELECT DISTINCT start_utc AS s FROM bookings WHERE event_type_id = ? AND user_id = ? AND status IN ${HELD} AND id <> ? AND start_utc >= ? AND start_utc < ?`)
    .bind(et.id, userId, excludeId, from - 32 * DAY, to + 32 * DAY).all<{ s: number }>()).results.map((r) => r.s);
  const room = roomLeft({ weekCap: et.week_cap, monthCap: et.month_cap, seats: et.seats ?? 1, fromMs: from, toMs: to, nowMs: Date.now(), open, taken }, tz);
  const named = (days: number[], letters: number) => days.map((d) => new Date(d).toISOString().slice(0, letters));
  return { slots: room.open, full: { weeks: named(room.weeks, 10), months: named(room.months, 7) } };
}
