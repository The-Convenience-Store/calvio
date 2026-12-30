// First run: a working booking link in one step, then an optional calendar step.
import type { Env, User } from "../bookings/booking.ts";
import { UserError, siteOf, createEventType, listEventTypes, setAvailability } from "../bookings/booking.ts";
import { meetReady } from "../calendar/google.ts";
import { updateProfile } from "./profile.ts";

const WEEKDAYS_9_TO_5 = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMin: 540, endMin: 1020 }));

/** Confirms the handle and timezone, opens weekdays 9 to 5, and makes a 30 minute event type. Safe to run again until setup is done. */
export async function quickStart(env: Env, owner: User & { setup_step?: number }, a: { handle?: unknown; timezone?: unknown }) {
  if ((owner.setup_step ?? 0) >= 1) throw new UserError("Your link is already made. Change it in Settings.");
  const p = await updateProfile(env, owner, { handle: a.handle ?? owner.handle, timezone: a.timezone ?? owner.timezone });
  const me = { ...owner, handle: p.handle, timezone: p.timezone };
  await setAvailability(env.DB, me, { timezone: p.timezone, windows: WEEKDAYS_9_TO_5 });
  const et = (await listEventTypes(env.DB, me))[0] ?? await createEventType(env.DB, me, { slug: p.handle === "30min" ? "meeting" : "30min", title: "30 minute meeting", minutes: 30 }, await meetReady(env, me))
    // Asked twice at once, such as from two tabs: the other one made it.
    .catch(async (e) => (await listEventTypes(env.DB, me))[0] ?? Promise.reject(e));
  await env.DB.prepare("UPDATE users SET setup_step = 1, started_at = ?1 WHERE id = ?2").bind(Date.now(), owner.id).run();
  return { link: `${siteOf(env)}/${p.handle}/${et.slug}`, handle: p.handle, timezone: p.timezone, event_type: et.title, hours: "Monday to Friday, 9 to 5" };
}

/** The owner copied a link to their page, so search engines may list it from now on. Only the first time is kept. */
export async function markShared(env: Env, owner: User) {
  await env.DB.prepare("UPDATE users SET shared_at = ?1 WHERE id = ?2 AND shared_at IS NULL").bind(Date.now(), owner.id).run();
  return { shared: true };
}

/** Ends first-run setup, with or without the calendar step. */
export async function finishSetup(env: Env, owner: User) {
  // Someone who made their link before the getting started list existed, and finishes now, gets the list too.
  await env.DB.prepare("UPDATE users SET started_at = CASE WHEN setup_step < 2 THEN COALESCE(started_at, ?1) ELSE started_at END, setup_step = 2 WHERE id = ?2").bind(Date.now(), owner.id).run();
  return { setup: "done" };
}
