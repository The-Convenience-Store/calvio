// Frees the time of guests who never confirmed, for owners who turned that on. It cancels real meetings, so any doubt keeps the meeting.
import * as B from "./booking.ts";
import { ownerCalendar } from "../calendar/calendar.ts";
import { emailOn, notify } from "../mail/email.ts";

const MIN = 60_000, HOUR = 60 * MIN;
/** The last notice goes out this long before the deadline, which leaves time for it to be delivered an hour before. */
const NOTICE = 90 * MIN;
/** A run later than this after the deadline means the job was down, so everyone gets a new notice and deadline. */
const LATE = 30 * MIN;
const PAGE = 25, MAX = 100;

/** Sends last notices that are due and frees times whose deadline passed. `until` is when to stop; the rest wait for the next run. */
export async function releaseUnconfirmed(env: B.Env, until = Date.now() + MIN) {
  // Without delivery results nobody knows the guest was warned, so no time is freed through the EMAIL binding.
  if (!emailOn(env) || env.EMAIL) return;
  for (let done = 0; done < MAX;) {
    const now = Date.now();
    // The + keeps it on the deadline index. A deadline is at most 70 hours before its start, which is still ahead, so older
    // ones are left behind: cancelled and freed bookings keep theirs.
    const rows = (await env.DB.prepare(`SELECT b.id, b.user_id, b.start_utc, b.release_at,
        EXISTS (SELECT 1 FROM emails m WHERE m.id = ${B.NOTICE_MAIL}) AS noticed, ${B.RELEASABLE} AS ok,
        EXISTS (SELECT 1 FROM emails m WHERE m.id = ${B.CONFIRM_MAIL} AND (m.status = 'failed' OR m.delivery IN ('bounced', 'blocked'))) AS told
      FROM bookings b WHERE b.release_at <= ? AND b.release_at > ? AND +b.status = 'confirmed' AND b.confirmed_for IS NOT b.start_utc AND +b.start_utc > ?
        AND (b.release_at <= ? OR NOT EXISTS (SELECT 1 FROM emails m WHERE m.id = ${B.NOTICE_MAIL}))
      ORDER BY b.release_at LIMIT ${PAGE}`).bind(now + NOTICE, now - 72 * HOUR, now, now).all<{ id: string; user_id: string; start_utc: number; release_at: number; noticed: number; ok: number; told: number }>()).results;
    for (const r of rows) {
      if (Date.now() > until) return;
      const late = now > r.release_at + LATE;
      if (r.ok && r.noticed && !late) {
        const user = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(r.user_id).first<B.User>();
        if (user && await B.releaseBooking(env.DB, ownerCalendar(env), user, r.id, r.release_at)) {
          await notify(env, "cancelled", r.id, { by: "unconfirmed" });
          continue;
        }
      } else if (r.ok) {
        // A notice that's going out late moves the deadline, so the guest always gets the full time. Too close to the start, the meeting stays.
        const at = r.release_at - now < NOTICE - 15 * MIN ? now + NOTICE : r.release_at;
        if (at <= r.start_utc - HOUR) {
          if (await B.setRelease(env.DB, r.id, r.release_at, at)) await notify(env, "release", r.id);
          continue;
        }
      }
      // The owner already heard if the confirm email itself never arrived.
      if (await B.setRelease(env.DB, r.id, r.release_at, null) && !r.told) await notify(env, "kept", r.id);
    }
    if (rows.length < PAGE) return;
    done += rows.length;
  }
}
