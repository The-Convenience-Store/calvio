// Asking a guest whether they're coming, and freeing the time if not.
import { type User, type EventType, type Booking, type Calendar, need, NOTICE_MAIL, MAY_RELEASE, RELEASABLE, OWED } from "./base.ts";
import { clearMeeting } from "./booking.ts";

/** Gives a guest who is about to be asked a deadline, when their booking may be freed. At least two hours away, and at least one before the start. */
export async function planRelease(db: D1Database, id: string, scheduled: number) {
  const H = 3_600_000;
  await db.prepare(`UPDATE bookings AS b SET release_at = MAX(b.start_utc - (SELECT release_hours FROM event_types WHERE id = b.event_type_id) * ${H}, ?1)
      WHERE b.id = ?2 AND b.scheduled_at = ?3 AND ?1 <= b.start_utc - ${H} AND ${MAY_RELEASE}`).bind(Date.now() + 2 * H, id, scheduled).run();
}

/** Moves or drops a deadline, unless it changed meanwhile. */
export async function setRelease(db: D1Database, id: string, from: number, to: number | null) {
  return (await db.prepare("UPDATE bookings SET release_at = ? WHERE id = ? AND release_at = ? AND status = 'confirmed' AND confirmed_for IS NOT start_utc").bind(to, id, from).run()).meta.changes === 1;
}

/** The owner keeps a meeting whose guest hasn't confirmed. Moving it asks the guest again, with a new deadline. */
export async function keepBooking(db: D1Database, user: User, id: string) {
  const res = await db.prepare("UPDATE bookings SET release_at = NULL WHERE id = ? AND user_id = ? AND status = 'confirmed' AND release_at IS NOT NULL").bind(id, user.id).run();
  need(res.meta.changes === 1, "No booking with that id is about to be freed", 404);
  return { id, kept: true };
}

/** Cancels an unconfirmed booking at its deadline. False if anything speaks against it. Every check is in the one statement, so a guest confirming at the same moment wins. */
export async function releaseBooking(db: D1Database, cal: Calendar, user: User, id: string, deadline: number) {
  const now = Date.now();
  const b = await db.prepare(`UPDATE bookings AS b SET status = 'cancelled', cancelled_by = 'unconfirmed', ics_seq = ics_seq + 1, ${OWED}
      WHERE b.id = ? AND b.user_id = ? AND b.release_at = ? AND b.release_at <= ? AND b.start_utc > ? AND ${RELEASABLE}
        AND EXISTS (SELECT 1 FROM emails m WHERE m.id = ${NOTICE_MAIL} AND m.delivery = 'delivered' AND m.delivery_at <= ?) RETURNING calendar_event_id, location`)
    .bind(id, user.id, deadline, now, now, now - 3_600_000).first<{ calendar_event_id: string | null; location: string | null }>();
  if (!b) return false;
  await clearMeeting(db, cal, user, id, b);
  return true;
}

/** Whether to ask this guest if they're coming: it's time to, they booked before then, and they haven't said yes. queueReminders asks by the same rule. */
export function asksGuest(b: Booking, et: EventType, now = Date.now()) {
  if (et.confirm_hours == null || b.status !== "confirmed" || b.confirmed_for === b.start_utc) return false;
  const due = b.start_utc - et.confirm_hours * 3_600_000;
  return now >= due && now < b.start_utc && (b.scheduled_at ?? b.created_at) < due;
}

/** The guest is coming. start is the time they were shown, so a move at the same moment isn't confirmed for them. */
export async function markComing(db: D1Database, id: string, userId: string, start: number | null = null) {
  const b = await db.prepare("UPDATE bookings SET confirmed_for = start_utc, release_at = NULL WHERE id = ? AND user_id = ? AND status = 'confirmed' AND end_utc > ? AND (? IS NULL OR start_utc = ?) RETURNING id, start_utc")
    .bind(id, userId, Date.now(), start, start).first<{ id: string; start_utc: number }>();
  need(b, start === null ? "No upcoming booking with that id" : "This meeting changed. Check its time, then confirm again.", start === null ? 404 : 409);
  return { id: b.id, attendance: "coming", start: new Date(b.start_utc).toISOString() };
}
