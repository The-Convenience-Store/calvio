// A Zoom meeting that couldn't be made when the guest booked. A confirmed Zoom booking without one is the note that it's
// owed, so nothing else is written down for it.
import { parsed, typeById, typeFor, type Booking, type Calendar, type User } from "./booking.ts";
import { calendarInvites } from "../mail/email.ts";

const MIN = 60_000, DAY = 24 * 60 * MIN;
/** Each costs a few outgoing calls, and what waits to be sent needs the rest of the run's. */
const A_RUN = 3;
/** Between two tries at one meeting, so one that always fails doesn't keep the others out. */
const APART = 30 * MIN;
const OWED = "status = 'confirmed' AND json_extract(location, '$.kind') = 'zoom' AND json_extract(location, '$.meeting_id') IS NULL";

/** Makes the meetings still owed, writes the link into each calendar entry and tells the guests the calendar doesn't.
 * shortcut: when Zoom makes a meeting and its answer is lost, the next try makes another, left in the host's Zoom.
 * shortcut: when adding the calendar entry failed too, its retry makes the meeting, and a guest no calendar invites isn't mailed.
 * shortcut: a run cut off between saving a link and writing its mark leaves that guest untold.
 * A repeating booking's one mail waits while any of its meetings is still owed. */
export async function linkZoomMeetings(db: D1Database, cal: Calendar, now = Date.now()) {
  if (!cal.zoom) return;
  // One a session, whatever its size. Not one the calendar retry will make, nor one whose request may still be at it.
  const due = (await db.prepare(`SELECT b.*, 'zoom:' || b.event_type_id || ':' || CASE WHEN e.seats > 1 THEN b.start_utc ELSE b.id END AS lock, e.seats AS seats
    FROM zoom_connections z CROSS JOIN bookings b ON b.user_id = z.user_id JOIN event_types e ON e.id = b.event_type_id
    LEFT JOIN meeting_locks l ON l.key = 'zoom:' || b.event_type_id || ':' || CASE WHEN e.seats > 1 THEN b.start_utc ELSE b.id END
    WHERE z.broken_at IS NULL AND +b.status = 'confirmed' AND json_extract(b.location, '$.kind') = 'zoom' AND json_extract(b.location, '$.meeting_id') IS NULL
      AND b.start_utc > ?1 - ${DAY} AND b.end_utc > ?1 AND b.calendar_retry_at IS NULL AND b.scheduled_at <= ?2 AND (l.at IS NULL OR l.at <= ?3)
    GROUP BY lock ORDER BY l.at IS NOT NULL, l.at, b.start_utc LIMIT ${A_RUN}`).bind(now, now - 10 * MIN, now - APART).all<Booking & { lock: string; seats: number }>()).results;
  let failed: unknown;
  for (const row of due) {
    const claim = await db.prepare("INSERT INTO meeting_locks (key, at) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET at = excluded.at WHERE at <= ?").bind(row.lock, now, now - APART).run();
    if (claim.meta.changes !== 1) continue;
    try {
      await link(db, cal, parsed(row), row.seats > 1, now);
    } catch (e) {
      console.error("zoom link not given", row.id, e);
      failed = e;
    }
  }
  // A mark is a guest no calendar told of a saved link. It stays until their mail is queued.
  for (const { key, at } of (await db.prepare("SELECT key, at FROM meeting_locks WHERE key LIKE 'tell:%'").all<{ key: string; at: number }>()).results) {
    const { results } = await db.prepare(`SELECT id, (${OWED}) AS owed FROM bookings WHERE (series_id = ?1 OR id = ?1) AND status = 'confirmed' AND end_utc > ?2 ORDER BY start_utc`)
      .bind(key.slice("tell:".length), now).all<{ id: string; owed: number }>();
    if (results.some((r) => r.owed)) continue;
    try {
      if (results.length) await cal.tellLink?.(results.map((r) => r.id), at);
      await db.prepare("DELETE FROM meeting_locks WHERE key = ?").bind(key).run();
    } catch (e) {
      console.error("zoom link mail not queued", key, e);
      failed = e;
    }
  }
  // Old claims have done their spacing.
  await db.prepare("DELETE FROM meeting_locks WHERE key LIKE 'zoom:%' AND at < ?").bind(now - DAY).run();
  if (failed) throw failed;
}

async function link(db: D1Database, cal: Calendar, b: Booking, shared: boolean, now: number) {
  const [et, user] = await Promise.all([typeById(db, b.event_type_id), db.prepare("SELECT * FROM users WHERE id = ?").bind(b.user_id).first<User>()]);
  if (!et || !user) return;
  // A guest joining right now waits on the session's own lock, as addMeeting does, so hold it until the link is saved.
  const lock = shared ? `${b.event_type_id}:${b.start_utc}` : null, at = Date.now();
  if (lock && (await db.prepare("INSERT INTO meeting_locks (key, at) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET at = excluded.at WHERE at < ?").bind(lock, at, at - 30_000).run()).meta.changes !== 1) return;
  const made = await save(db, cal, user, et, b, shared).finally(async () => {
    if (lock) await db.prepare("DELETE FROM meeting_locks WHERE key = ? AND at = ?").bind(lock, at).run().catch((e) => console.error("meeting lock not released", lock, e));
  });
  if (!made) return;
  const { z, got } = made;
  // Only the place is written, so what the host added to the entry stays. One write does for a session's shared entry.
  const wrote = new Map<string, boolean>();
  for (const { calendar_event_id: id } of got) if (id && !wrote.has(id))
    wrote.set(id, await (async () => await cal.setGuests?.(user, id, undefined, false, false, { where: z.url }) !== "gone")().catch((e) => { console.error("zoom link not written to the calendar", id, e); return false; }));
  for (const row of got) {
    if (calendarInvites(row) && wrote.get(row.calendar_event_id!)) continue;
    await db.prepare("INSERT OR IGNORE INTO meeting_locks (key, at) VALUES (?, ?)").bind("tell:" + (row.series_id ?? row.id), now).run();
  }
}

/** Gets the meeting and saves its link on the bookings it's still for. Null when there are none left. */
async function save(db: D1Database, cal: Calendar, user: User, et: NonNullable<Awaited<ReturnType<typeof typeById>>>, b: Booking, shared: boolean) {
  // Everyone in a group session has one meeting.
  const same = shared ? "event_type_id = ?1 AND start_utc = ?2" : "id = ?1 AND ?2 IS NOT NULL", of = [shared ? b.event_type_id : b.id, b.start_utc];
  const had = shared ? await db.prepare(`SELECT location FROM bookings WHERE ${same} AND status = 'confirmed' AND json_extract(location, '$.meeting_id') IS NOT NULL LIMIT 1`).bind(...of).first<{ location: string }>() : null;
  const known = had ? JSON.parse(had.location) as { meeting_id: string; join_url: string } : null;
  const z = known ? { id: known.meeting_id, url: known.join_url } : await cal.zoom!.create(user, typeFor(et, b), b);
  // Only on bookings as they were read: one may have been cancelled, moved or handed over while the meeting was being made.
  const got = (await db.prepare(`UPDATE bookings SET location = json_set(location, '$.meeting_id', ?3, '$.join_url', ?4), meet_url = ?4 WHERE ${same} AND user_id = ?5 AND start_utc = ?2 AND ${OWED}
    RETURNING id, calendar_event_id, series_id`).bind(...of, z.id, z.url, user.id).all<{ id: string; calendar_event_id: string | null; series_id: string | null }>()).results;
  if (got.length) return { z, got };
  if (!known) await cal.zoom!.remove(user, z.id);
  return null;
}
