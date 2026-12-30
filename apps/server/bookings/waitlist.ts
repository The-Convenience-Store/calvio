// Guests who found no time that suits them leave their email, and hear when one opens up. The time isn't held for them.
import { refuseBlocked } from "./blocked.ts";
import { EMAIL, guestSite, isoDay, need, oddName, openSlots, parsed, UserError, type Env, type EventType, type User } from "./booking.ts";
import { ownerCalendar } from "../calendar/calendar.ts";
import { brandOf, emailOn, linkKey, render, sendsAsOwner, waitToken, LEAVE, type Mail } from "../mail/email.ts";
import { guestRoom, needLive } from "../plan/plan.ts";
import { checkTimezone } from "../account/profile.ts";
import { localDay, zonedToUtc } from "../slots/slots.ts";
import { ampm, dated, inLang, keepLang, say, withLang } from "../pages/words.ts";

const DAY = 86_400_000, MAX_AHEAD = 60, MAX_WAITING = 100;
/** How long one person has before the next one hears about the same time. */
const TURN = 30 * 60_000;
/** Event types looked at and people told in one run. Each takes several queries and calls to the calendar; the rest go next run. */
const TYPES = 40, TELL = 25;

type Entry = { id: string; user_id: string; event_type_id: string; name: string; email: string; timezone: string; from_utc: number; to_utc: number; seen: string; guest_lang: string | null; offered_start: number | null; offered_at: number | null; origin: string; created_at: number };

/** Whether guests can join: turned on, on the owner's page, and this server can email them. */
export const takesWaiting = (env: Env, et: EventType) => Boolean(et.waitlist && !et.hidden && !et.team_id && emailOn(env) && linkKey(env));

/** Whoever booked or moved a meeting of the same kind since they joined isn't waiting any more. */
const DONE = `DELETE FROM waitlist_entries WHERE EXISTS (SELECT 1 FROM bookings b WHERE b.user_id = waitlist_entries.user_id AND lower(b.guest_email) = waitlist_entries.email
  AND b.event_type_id = waitlist_entries.event_type_id AND b.status = 'confirmed' AND MAX(b.created_at, COALESCE(b.scheduled_at, 0)) >= waitlist_entries.created_at)`;

function checkDay(v: unknown) {
  const day = String(v ?? "");
  need(/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && isoDay(Date.parse(day)) === day, "Choose the days that work for you");
  return Date.parse(day);
}

/** Puts a guest on the list, or adds these days when they're on it already. The answer is the same either way. Leaving takes the link in their email. */
export async function joinWaitlist(env: Env, user: User, et: EventType, a: { name?: unknown; email?: unknown; timezone?: unknown; from?: unknown; to?: unknown; guest_lang?: unknown }, origin: string, now = Date.now()) {
  need(takesWaiting(env, et), "There's no waitlist for this", 404);
  await needLive(env, user, et.id, true);
  const name = String(a.name ?? "").trim(), email = String(a.email ?? "").trim().toLowerCase();
  need(name && name.length <= 100, "Enter your name, up to 100 characters");
  need(!oddName(name), "Name looks wrong");
  need(EMAIL.test(email), "Enter a valid email address");
  await refuseBlocked(env.DB, [user.id, et.user_id], email, user.name);
  let tz = user.timezone;
  try { if (a.timezone) tz = checkTimezone(a.timezone); } catch { /* the owner's is used */ }
  const today = localDay(now, tz), asked = checkDay(a.from), from = Math.max(asked, today), to = checkDay(a.to);
  need(to >= asked, "The last day has to be on or after the first one");
  need(to >= today, "Those days have passed");
  need(to <= today + MAX_AHEAD * DAY, `Choose days within the next ${MAX_AHEAD} days`);
  // Booked since they last joined, so this is a new wait with its own days and a new place in the line. This clears everyone's in one go.
  await env.DB.prepare(`${DONE} AND event_type_id = ?`).bind(et.id).run();
  const had = await env.DB.prepare("SELECT from_utc, to_utc FROM waitlist_entries WHERE event_type_id = ? AND email = ? AND to_utc > ?").bind(et.id, email, now).first<{ from_utc: number; to_utc: number }>();
  const first = Math.min(zonedToUtc(from, tz), had?.from_utc ?? Infinity), start = Math.max(now, first), end = Math.max(zonedToUtc(to + DAY, tz), had?.to_utc ?? 0);
  // What's open now is on the page they came from, so it isn't news.
  const { slots } = await openSlots(env.DB, ownerCalendar(env), user, et, start, Math.ceil((end - start) / DAY));
  const res = await env.DB.prepare(`INSERT INTO waitlist_entries (id, user_id, event_type_id, name, email, timezone, from_utc, to_utc, seen, origin, created_at, guest_lang) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12
      WHERE (SELECT COUNT(*) FROM waitlist_entries WHERE event_type_id = ?3) < ${MAX_WAITING}
      ON CONFLICT (event_type_id, email) DO UPDATE SET from_utc = MIN(from_utc, excluded.from_utc), to_utc = MAX(to_utc, excluded.to_utc),
        seen = (SELECT json_group_array(value) FROM (SELECT value FROM json_each(waitlist_entries.seen) UNION SELECT value FROM json_each(excluded.seen) WHERE value < waitlist_entries.from_utc OR value >= waitlist_entries.to_utc))`)
      .bind("wait_" + crypto.randomUUID(), user.id, et.id, name, email, tz, first, end, JSON.stringify(slots.filter((s) => s < end)), origin, now, keepLang(user, a.guest_lang)).run();
  need(res.meta.changes === 1, "The waitlist is full right now. Try again another day.", 409);
}

const typeAndOwner = async (env: Env, id: string) => {
  const row = await env.DB.prepare("SELECT * FROM event_types WHERE id = ? AND active = 1").bind(id).first<EventType>();
  const user = row && await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(row.user_id).first<User>();
  return user && { et: parsed(row!), user };
};
/** The event type and its owner, if someone waiting for it could book it now. */
async function bookable(env: Env, id: string) {
  const found = await typeAndOwner(env, id);
  if (!found || !takesWaiting(env, found.et)) return null;
  try { await guestRoom(env, found.user, found.et); } catch (e) { if (e instanceof UserError) return null; throw e; }
  return found;
}

/** Finds times that opened up since each person last looked, and tells one person about each. Safe to run twice at once. */
export async function offerTimes(env: Env, until = Infinity, now = Date.now()) {
  await env.DB.batch([env.DB.prepare("DELETE FROM waitlist_entries WHERE to_utc <= ?").bind(now), env.DB.prepare(DONE)]);
  if (!emailOn(env) || !linkKey(env)) return;
  const types = (await env.DB.prepare(`SELECT w.event_type_id AS id, MIN(w.from_utc) AS a, MAX(w.to_utc) AS z FROM waitlist_entries w JOIN event_types e ON e.id = w.event_type_id AND e.active = 1 AND e.waitlist = 1 AND e.hidden = 0
    GROUP BY w.event_type_id ORDER BY MIN(w.checked_at) LIMIT ${TYPES}`).all<{ id: string; a: number; z: number }>()).results;
  let told = 0;
  for (const t of types) {
    if (told >= TELL || Date.now() >= until) return;
    await env.DB.prepare("UPDATE waitlist_entries SET checked_at = ? WHERE event_type_id = ?").bind(now, t.id).run();
    try {
      const found = await bookable(env, t.id);
      if (found) told += await offer(env, found.user, found.et, Math.max(now, t.a), t.z, TELL - told, now);
    } catch (e) {
      // Their calendar can't be read just now. Nothing counts as open or taken until it can.
      console.error("waitlist not checked", t.id, e);
    }
  }
}

async function offer(env: Env, user: User, et: EventType, from: number, to: number, most: number, now: number) {
  const { slots } = await openSlots(env.DB, ownerCalendar(env), user, et, from, Math.ceil((to - from) / DAY)), length = et.minutes * 60_000;
  const [{ results: people }, { results: recent }, { results: gone }] = await Promise.all([
    env.DB.prepare("SELECT * FROM waitlist_entries WHERE event_type_id = ? ORDER BY created_at, rowid").bind(et.id).all<Entry>(),
    env.DB.prepare("SELECT w.offered_start AS start, w.offered_start + e.minutes * 60000 AS stop FROM waitlist_entries w JOIN event_types e ON e.id = w.event_type_id WHERE w.user_id = ? AND w.offered_at > ?").bind(user.id, now - TURN).all<{ start: number; stop: number }>(),
    // A time they gave up themselves isn't offered back, and nobody hears while a booking of theirs waits for approval.
    env.DB.prepare(`SELECT lower(b.guest_email) AS email, b.start_utc AS start, b.end_utc AS stop, b.status FROM bookings b JOIN waitlist_entries w ON w.event_type_id = ?1 AND w.email = lower(b.guest_email)
      WHERE b.user_id = ?2 AND b.end_utc > ?3 AND (b.status = 'cancelled' OR (b.status = 'pending' AND b.event_type_id = ?1))`).bind(et.id, user.id, now).all<{ email: string; start: number; stop: number; status: string }>(),
  ]);
  const meets = (start: number) => (o: { start: number; stop: number }) => start < o.stop && o.start < start + length;
  const looked: D1PreparedStatement[] = [];
  let told = 0;
  for (const p of people) {
    const seen = new Set(JSON.parse(p.seen) as number[]), open = slots.filter((s) => s >= p.from_utc && s < p.to_utc);
    // One that was taken and opens again later is news once more.
    const kept = JSON.stringify(open.filter((s) => seen.has(s))), theirs = gone.filter((g) => g.email === p.email);
    const free = told < most && (p.offered_at === null || p.offered_at <= now - DAY) && !theirs.some((g) => g.status !== "cancelled");
    const start = free ? open.find((s) => !seen.has(s) && !recent.some(meets(s)) && !theirs.some(meets(s))) : undefined;
    if (start !== undefined && await claim(env, user, et, p, start, kept, now)) { recent.push({ start, stop: start + length }); told++; }
    // Unless they changed their days meanwhile.
    else if (kept !== p.seen) looked.push(env.DB.prepare("UPDATE waitlist_entries SET seen = ? WHERE id = ? AND seen = ?").bind(kept, p.id, p.seen));
  }
  if (looked.length) await env.DB.batch(looked);
  return told;
}

/** Gives this person their turn and queues the email, in one step. False when they or someone else had a turn meanwhile. */
async function claim(env: Env, user: User, et: EventType, p: Entry, start: number, kept: string, now: number) {
  const mail = await offerMail(env, user, et, p, start);
  const [res] = await env.DB.batch([
    env.DB.prepare(`UPDATE waitlist_entries SET offered_at = ?1, offered_start = ?2, seen = ?3 WHERE id = ?4 AND seen = ?5
      AND NOT EXISTS (SELECT 1 FROM waitlist_entries o WHERE o.email = waitlist_entries.email AND o.offered_at > ?1 - ${DAY})
      AND NOT EXISTS (SELECT 1 FROM waitlist_entries o JOIN event_types e ON e.id = o.event_type_id WHERE o.user_id = ?6 AND o.offered_at > ?1 - ${TURN} AND o.offered_start < ?2 + ?7 AND ?2 < o.offered_start + e.minutes * 60000)`)
      .bind(now, start, JSON.stringify([...JSON.parse(kept) as number[], start]), p.id, p.seen, user.id, et.minutes * 60_000),
    env.DB.prepare("INSERT OR IGNORE INTO emails (id, booking_id, to_addr, mail, next_at, created_at) SELECT ?1, id, email, ?2, ?3, ?3 FROM waitlist_entries WHERE id = ?4 AND offered_at = ?3 AND offered_start = ?5")
      .bind(`wait:${p.id}:${start}`, JSON.stringify(mail), now, p.id, start),
  ]);
  return res.meta.changes === 1;
}

async function offerMail(env: Env, user: User, et: EventType, p: Entry, start: number): Promise<Mail> {
  const asOwner = await sendsAsOwner(env, user);
  const at = { ...p, origin: await guestSite(env, user.id, p.origin) };
  return inLang(p.guest_lang, () => offerWords(user, et, at, start, asOwner));
}
function offerWords(user: User, et: EventType, p: Entry, start: number, asOwner: boolean): Mail {
  const f = (o: Intl.DateTimeFormatOptions) => dated(start, { timeZone: p.timezone, ...o });
  const day = f({ weekday: "long", month: "long", day: "numeric" }), time = f({ hour12: ampm(user), hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  return {
    to: p.email, subject: say("{day} opened up for {event}", { day, event: et.title }), replyTo: user.email || undefined, ...(asOwner ? { fromName: user.name } : {}),
    ...render(say("A time opened up"), say("Hi {guest}, you can now book {event} with {name} at this time.", { guest: p.name, event: et.title, name: user.name }), [
      { heading: `${day}, ${time}`, lines: [say("It isn't held for you, so someone else may book it first.")], link: { label: say("Book this time"), url: withLang(`${p.origin}/${user.handle}/${et.slug}?time=${start}`) } },
      { heading: say("Don't need it any more?"), lines: [say("You get this because you asked to hear when a time opens up.")], link: { label: say("Leave the waitlist"), url: withLang(`${p.origin}/waitlist/${p.id}/${LEAVE}`), quiet: true } },
    ], say("Sent for {name}. Reply to reach them.", { name: user.name }), brandOf(user, p.origin)),
  };
}

/** Looks once more just before an email goes out. When the time is gone it isn't sent, and they keep their turn for the next one. */
export async function offerStands(env: Env, id: string, start: number) {
  const p = await env.DB.prepare("SELECT * FROM waitlist_entries WHERE id = ? AND offered_start = ?").bind(id, start).first<Entry>();
  if (!p) return false;
  const found = await bookable(env, p.event_type_id);
  if (found && start > Date.now() && (await openSlots(env.DB, ownerCalendar(env), found.user, found.et, start, 1)).slots.includes(start)) return true;
  await env.DB.prepare("UPDATE waitlist_entries SET offered_at = NULL, offered_start = NULL WHERE id = ? AND offered_start = ?").bind(id, start).run();
  return false;
}

/** What a private leave link shows. Null when the link is wrong, and no event when they're off the list already. */
export async function viewWait(env: Env, id: string, token: string) {
  const key = linkKey(env);
  if (!key || token !== await waitToken(key, id)) return null;
  const p = await env.DB.prepare("SELECT event_type_id, guest_lang FROM waitlist_entries WHERE id = ?").bind(id).first<{ event_type_id: string; guest_lang: string | null }>();
  return { lang: p?.guest_lang, waiting: p && await typeAndOwner(env, p.event_type_id) };
}
export async function leaveWaitlist(env: Env, id: string, token: string) {
  need(await viewWait(env, id, token), "This link doesn't work", 404);
  await env.DB.prepare("DELETE FROM waitlist_entries WHERE id = ?").bind(id).run();
}

/** Who is waiting for the owner's times, first in line first. */
export async function listWaitlist(env: Env, owner: User, eventTypeId?: unknown, now = Date.now()) {
  const rows = (await env.DB.prepare(`SELECT w.*, e.title FROM waitlist_entries w JOIN event_types e ON e.id = w.event_type_id WHERE w.user_id = ?1 AND w.to_utc > ?2 AND (?3 IS NULL OR w.event_type_id = ?3) ORDER BY w.created_at, w.rowid`)
    .bind(owner.id, now, eventTypeId == null ? null : String(eventTypeId)).all<Entry & { title: string }>()).results;
  const iso = (ms: number | null) => ms === null ? null : new Date(ms).toISOString();
  return rows.map((w) => ({
    id: w.id, event_type_id: w.event_type_id, event_title: w.title, name: w.name, email: w.email, timezone: w.timezone,
    from: isoDay(localDay(w.from_utc, w.timezone)), to: isoDay(localDay(w.to_utc - 1, w.timezone)), joined: iso(w.created_at)!, last_told_at: iso(w.offered_at), last_told_about: iso(w.offered_start),
  }));
}

export async function removeWaiting(env: Env, owner: User, id: unknown, confirmed: boolean) {
  const p = await env.DB.prepare("SELECT id, name, email FROM waitlist_entries WHERE id = ? AND user_id = ?").bind(String(id ?? ""), owner.id).first<Pick<Entry, "id" | "name" | "email">>();
  need(p, "Nobody on the waitlist with that id", 404);
  if (!confirmed) return { remove: p, note: "They aren't told, and can join again." };
  await env.DB.prepare("DELETE FROM waitlist_entries WHERE id = ?").bind(p.id).run();
  return { id: p.id, removed: true };
}
