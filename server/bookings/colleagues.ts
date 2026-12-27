// The colleagues a guest adds to their booking.
import { isBlocked } from "./blocked.ts";
import { EMAIL, hashToken, need, overLimit, type Env, type EventType, type User } from "./booking.ts";
import { emailOn } from "../mail/email.ts";
import type { Location } from "../events/location.ts";

const COLLEAGUES = 10, ADDED_PER_DAY = 5;

/** Guests can add colleagues here at all. Only where this server sends email, since that's how a colleague hears of it. */
export const colleaguesOn = (env: Env) => emailOn(env);

/** The event type for its booking page, with guests_off set whenever adding wouldn't work. With several places, the page leaves out phone calls itself. */
export const withAdding = (env: Env, et: EventType): EventType =>
  ({ ...et, guests_off: colleaguesOn(env) && !et.guests_off && et.seats <= 1 && (et.places || et.location?.kind !== "phone") ? 0 : 1 });

/** Who was really added to a booking, so nobody who was left out is shown as invited. */
export const addedTo = async (db: D1Database, bookingId: string) =>
  (await db.prepare("SELECT email FROM booking_guests WHERE booking_id = ? ORDER BY email").bind(bookingId).all<{ email: string }>()).results.map((r) => r.email);

/** The colleagues to add. One who's blocked, or was added too often today, is left out without saying, so the guest learns nothing about them. */
export async function colleagues(db: D1Database, hosts: User[], et: EventType, location: Location | null, booker: string, typed: unknown) {
  if (typed === undefined || typed === null) return [];
  need(Array.isArray(typed) && typed.length <= COLLEAGUES, "You can add up to 10 guests");
  const list = [...new Set(typed.map((e) => String(e).trim().toLowerCase()))].filter((e) => e && e !== booker);
  need(list.every((e) => e.length <= 254 && EMAIL.test(e)), "Email looks wrong");
  // A phone call has no room for more, and their news would carry the booker's number.
  need(!list.length || (!et.guests_off && et.seats <= 1 && location?.kind !== "phone"), "You can't add guests to this booking");
  const kept: string[] = [];
  for (const e of list) if (!await isBlocked(db, hosts.map((h) => h.id).concat(et.user_id), e) && !await overLimit(db, "added:" + await hashToken(e), ADDED_PER_DAY, 1440)) kept.push(e);
  return kept;
}
