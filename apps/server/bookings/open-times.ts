// Which times are open.
import { limitBroken, localDay, openTimes, sharedPiece, sharedStarts, type Window } from "../slots/slots.ts";
import { capFull, inRoom } from "./caps.ts";
import { type User, type EventType, limitsOf, TAKES, takes, idsOf, type Calendar, UserError, DAY, MAX_DAYS, FAR, need, notice } from "./base.ts";
import { type OverrideRow, isoDay, groupOverrides } from "./opening-hours.ts";

/** Open times, the weeks and months that are full, and for a group event type the places left at each, keyed by start in UTC ms. excludeId: a booking being moved, so its own time counts as open. */
export async function openSlots(db: D1Database, cal: Calendar, user: User, et: EventType, fromMs: number, days: number, excludeId = "") {
  const [found] = await openSlotsOf(db, cal, [[user, et]], fromMs, days, excludeId);
  if (found.status === "rejected") throw found.reason;
  return found.value;
}

/** openSlots for several people, each with their own event type settings. Their rows come in one batch and their calendar accounts in
 * another, so a team stays far under the 50 queries D1's free plan gives a request. */
export async function openSlotsOf(db: D1Database, cal: Calendar, people: [User, EventType][], fromMs: number, days: number, excludeId = "") {
  need(Math.abs(fromMs - Date.now()) <= FAR, "From must be a date within ten years");
  days = Math.trunc(Number(days));
  need(Number.isFinite(days), "Days must be a whole number");
  const toMs = fromMs + Math.min(Math.max(1, days), MAX_DAYS) * DAY;
  // Look past both ends by the buffers, and a day either side so the daily cap sees whole days.
  const span = (et: EventType) => ({ lo: fromMs - et.buffer_before * 60_000 - DAY, hi: toMs + et.buffer_after * 60_000 + DAY });
  const reads = db.batch(people.flatMap(([user, et]) => {
    const { lo, hi } = span(et), setId = et.team_id ? null : et.hours_id ?? null;
    return [
      db.prepare("SELECT weekday, start_min AS startMin, end_min AS endMin FROM availability WHERE user_id = ? AND set_id IS ? ORDER BY weekday, start_min").bind(user.id, setId),
      db.prepare(`SELECT b.event_type_id AS et, b.start_utc AS start, b.end_utc AS end, e.buffer_before AS bb, e.buffer_after AS ba FROM bookings b JOIN event_types e ON e.id = b.event_type_id
        WHERE ${TAKES("b")} AND +b.status IN ('confirmed', 'pending') AND b.id <> ? AND b.start_utc < ? AND b.end_utc > ?`)
        .bind(...takes(idsOf([user]), lo, hi), excludeId, hi, lo),
      // The booking being moved still sits on the outside calendar; its time shouldn't count against itself.
      // Asked of that one booking: TAKES would list this person's whole history to find it.
      db.prepare(`SELECT b.start_utc AS start, b.end_utc AS "end" FROM bookings b WHERE b.id = ? AND (b.user_id = ? OR EXISTS (SELECT 1 FROM booking_hosts h WHERE h.booking_id = b.id AND h.user_id = ?))`)
        .bind(excludeId, user.id, user.id),
      db.prepare("SELECT date, start_min AS startMin, end_min AS endMin FROM date_overrides WHERE user_id = ? AND set_id IS ? AND date >= ? AND date <= ?")
        .bind(user.id, setId, isoDay(localDay(lo, user.timezone)), isoDay(localDay(hi, user.timezone))),
    ];
  }));
  // If this fails, each calendar check asks for its own accounts.
  const ready = cal.ready?.(people.map(([user]) => user)).catch((e) => console.error(e));
  return Promise.allSettled(people.map(async ([user, et], i) => {
    const { lo, hi } = span(et);
    const [all, busy] = await Promise.all([
      reads,
      Promise.resolve(ready).then(() => cal.busy(user, lo, hi)).catch((e) => {
        if (e instanceof UserError) throw e;
        console.error(e);
        throw Object.assign(new UserError("The calendar could not be checked. Try again in a moment.", 503), { cause: e });
      }),
    ]);
    const [windows, rows, [self = null], overrideRows] = all.slice(i * 4, i * 4 + 4).map((r) => r.results) as
      [Window[], { et: string; start: number; end: number; bb: number; ba: number }[], { start: number; end: number }[], OverrideRow[]];
    // Hours, limits, busy times, other bookings, group sessions and the daily cap are all weighed in the slot engine.
    const open = openTimes({
      windows, tz: user.timezone, minutes: et.minutes, step: et.start_every, fromMs, toMs, nowMs: Date.now(), busy, limits: limitsOf(et),
      overrides: groupOverrides(overrideRows), dailyCap: et.daily_cap, seats: et.seats, hole: self,
      // Another type's booking keeps its own buffers; this type's sessions get theirs in the engine.
      booked: rows.map((r) => r.et === et.id ? { sameType: true, start: r.start, end: r.end } : { sameType: false, start: r.start - r.bb * 60_000, end: r.end + r.ba * 60_000 }),
    });
    const places: Record<number, number> = et.seats > 1 ? Object.fromEntries(open.map((o) => [o.start, o.places])) : {};
    return { ...await inRoom(db, et, user.id, open.map((o) => o.start), user.timezone, fromMs, toMs, excludeId), places };
  }));
}

/** Times when all these people are free, on the first one's hours. The others' hours can start at other minutes or be half an hour off in
 * their timezone, so their time is read in small pieces and every piece of the meeting has to be open. */
export async function sharedSlots(db: D1Database, cal: Calendar, hosts: User[], et: EventType, fromMs: number, days: number, excludeId = "") {
  const [first, ...rest] = hosts;
  if (!rest.length) return openSlots(db, cal, first, et, fromMs, days, excludeId);
  const ids = idsOf(hosts);
  const marks = (await db.prepare(`SELECT start_min AS a, end_min AS b FROM availability WHERE user_id IN (SELECT value FROM json_each(?1)) AND set_id IS NULL
    UNION SELECT COALESCE(start_min, 0), COALESCE(end_min, 0) FROM date_overrides WHERE user_id IN (SELECT value FROM json_each(?1)) AND set_id IS NULL`).bind(ids).all<{ a: number; b: number }>()).results;
  const piece = sharedPiece(et.minutes, marks.flatMap((m) => [m.a, m.b]));
  const found = await openSlotsOf(db, cal, [[first, et], ...rest.map((u): [User, EventType] => [u, { ...et, minutes: piece, start_every: null }])], fromMs, days, excludeId);
  const [mine, ...theirs] = found.map((r) => { if (r.status === "rejected") throw r.reason; return r.value.slots; });
  return { slots: sharedStarts(mine, theirs, et.minutes, piece), places: {} as Record<number, number> };
}

/** The rules a new or moved booking must meet. excludeId is the booking being moved, and mates are the others who join it. */
export async function checkTime(db: D1Database, cal: Calendar, user: User, et: EventType, start: number, excludeId = "", mates: User[] = []) {
  need(Number.isFinite(start), "Start must be a date and time");
  need(Math.abs(start - Date.now()) <= FAR, "Start must be within ten years");
  // Clear reasons for the limits that don't depend on other bookings; the rest fall to "no longer open".
  const why = limitBroken(start, Date.now(), user.timezone, limitsOf(et));
  need(why !== "notice", et.min_notice ? `That time is too soon. Book at least ${notice(et.min_notice)} ahead.` : "That time has passed");
  need(why !== "ahead", `That date is too far ahead. Book within ${et.max_days_ahead} days.`);
  const full = await capFull(db, et, user.id, [start], user.timezone, excludeId);
  need(!full, full!);
  const { slots: open } = await sharedSlots(db, cal, [user, ...mates], et, start, 1, excludeId);
  need(open.includes(start), "That time is no longer open");
}
