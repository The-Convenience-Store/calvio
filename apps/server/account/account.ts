// An owner's own data: export all of it, or delete the account.
import type { Env, User } from "../bookings/booking.ts";
import { cancelBooking, EMAIL_DELIVERY, slugOf, UserError } from "../bookings/booking.ts";
import { disconnect } from "../calendar/google.ts";
import { listCalendars, ownerCalendar } from "../calendar/calendar.ts";
import { rows } from "../calendar/connections.ts";
import { disconnectZoom, zoomStatus } from "../calendar/zoom.ts";
import { notify, told } from "../mail/email.ts";
import { profileOf, removePhoto } from "./profile.ts";
import { hosted, listTokens } from "../auth/auth.ts";
import { signInMethods } from "../auth/signin.ts";
import { forgetDomain, getDomain } from "../domains/domains.ts";
import { getSetup, textsOf } from "../texts/texts.ts";
import { allNotes } from "../assistant/notes.ts";
import { allPolls } from "../polls/polls.ts";
import { listWaitlist } from "../bookings/waitlist.ts";
import { allForms } from "../forms/forms.ts";
import { listWorkflows } from "../workflows/workflows.ts";
import { dropRules, ownedWithOthers } from "../teams/teams.ts";

import { takeBack } from "../teams/managed.ts";
import { forgetInLogs } from "../teams/log-names.ts";
import { visitExport } from "../insights/visits.ts";
import { listHours } from "../events/hours.ts";
export const HOLD_DAYS = 30;

const all = async (env: Env, sql: string, id: string) => (await env.DB.prepare(sql).bind(id).all()).results;
const json = (rows: any[], ...cols: string[]) => rows.map((r) => ({ ...r, ...Object.fromEntries(cols.map((c) => [c, r[c] == null ? null : JSON.parse(r[c])])) }));

/** Everything the owner has, as plain JSON. Secrets (token hashes, calendar keys, guests' link keys) stay out. */
export async function exportData(env: Env, owner: User) {
  return {
    exported_at: new Date().toISOString(),
    profile: profileOf(owner),
    link_copied_at: owner.shared_at ?? null,
    old_handles: (await all(env, "SELECT handle FROM old_handles WHERE user_id = ?", owner.id)).map((r: any) => r.handle),
    event_types: json((await all(env, "SELECT * FROM event_types WHERE user_id = ? ORDER BY rowid", owner.id)).map((e: any) => e.team_id ? { ...e, slug: e.slug.split("~")[0] } : e), "questions", "location", "after_booking", "write_calendar", "repeats", "lengths"),
    hour_sets: await listHours(env.DB, owner),
    availability: await all(env, "SELECT COALESCE(set_id, 'first') AS set_id, weekday, start_min, end_min FROM availability WHERE user_id = ? ORDER BY set_id, weekday, start_min", owner.id),
    date_overrides: await all(env, "SELECT COALESCE(set_id, 'first') AS set_id, date, start_min, end_min FROM date_overrides WHERE user_id = ? ORDER BY set_id, date, start_min", owner.id),
    bookings: json(await all(env, `SELECT id, event_type_id, start_utc, end_utc, guest_name, guest_email, guest_tz, guest_lang, answers, location, meet_url,
      status, cancelled_by, cancel_reason, created_at, confirmed_for, no_show_at, poll_id, series_id, series_no, change_hours, moves_left, utm, ${EMAIL_DELIVERY} FROM bookings b WHERE user_id = ? ORDER BY start_utc`, owner.id), "answers", "location", "utm"),
    repeating_bookings: await all(env, "SELECT id, event_type_id, every_weeks, count, created_at FROM booking_series WHERE user_id = ? ORDER BY created_at", owner.id),
    waitlist: await listWaitlist(env, owner),
    visits: await visitExport(env.DB, owner.id),
    meeting_notes: await allNotes(env, owner),
    polls: await allPolls(env, owner),
    ...(await allForms(env, owner)),
    single_use_links: await all(env, "SELECT token, event_type_id, created_at, used_at, booking_id FROM once_links WHERE user_id = ? ORDER BY created_at", owner.id),
    webhooks: await all(env, "SELECT id, url, events, created_at FROM webhooks WHERE user_id = ? ORDER BY created_at", owner.id),
    own_emails: (await listWorkflows(env, owner)).workflows,
    teams: await all(env, "SELECT t.name, m.role, m.joined_at FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.user_id = ? ORDER BY m.joined_at", owner.id),
    team_changes: await all(env, "SELECT at, via AS with_ai, action, target, detail FROM team_log WHERE actor_id = ? ORDER BY id", owner.id),
    team_events_given: json(await all(env, "SELECT id, fields, locked, created_at FROM managed_types WHERE user_id = ? ORDER BY created_at", owner.id), "fields", "locked"),
    team_events_hosted: await all(env, `SELECT e.title, ${slugOf("e")} AS slug FROM event_type_hosts h JOIN event_types e ON e.id = h.event_type_id WHERE h.user_id = ? AND e.active = 1 ORDER BY e.rowid`, owner.id),
    team_bookings_joined: await all(env, "SELECT b.start_utc, b.end_utc, b.status, b.guest_name, b.guest_email, e.title FROM booking_hosts h JOIN bookings b ON b.id = h.booking_id JOIN event_types e ON e.id = b.event_type_id WHERE h.user_id = ? ORDER BY b.start_utc", owner.id),
    agent_tokens: await listTokens(env, owner),
    sign_in: (await signInMethods(env, owner)).methods,
    product_updates: await all(env, "SELECT email, consented_at, withdrawn_at FROM update_emails WHERE user_id = ?", owner.id),
    calendars: (await listCalendars(env, owner)).calendars,
    zoom: await zoomStatus(env, owner),
    custom_domain: (await getDomain(env, owner)).domain ?? null,
    text_reminders: { setup: await getSetup(env, owner), ...await textsOf(env, owner) },
    blocked_guests: await all(env, "SELECT value, created_at FROM blocked_guests WHERE user_id = ? ORDER BY value", owner.id),
    booking_guests: await all(env, "SELECT g.booking_id, g.email FROM booking_guests g JOIN bookings b ON b.id = g.booking_id WHERE b.user_id = ? ORDER BY g.booking_id, g.email", owner.id),
    guests_deleted: await all(env, "SELECT bookings, at FROM guest_erasures WHERE user_id = ? ORDER BY at", owner.id),
  };
}

/** A name short enough to sit in a sentence on the delete page. Never splits an emoji in two. */
const cut = (name: string) => (name.length > 60 ? name.slice(0, 59).replace(/[\uD800-\uDBFF]$/, "") + "…" : name);

/** Refuses what only the owner can sort out first, and changes nothing. Asked before a deletion starts anywhere: once Platform starts one, they can't sign in to fix it. */
export async function mayDelete(env: Env, owner: User) {
  const team = await ownedWithOthers(env, owner);
  if (team) throw new UserError(`Other people are in your team ${team.name}. Remove them or delete the team first, then delete your account.`, 409,
    `Other people are in your ${env.APP_NAME} team ${cut(team.name)}. In ${env.APP_NAME}, remove them or delete the team first.`);
}

const OWNED = "SELECT id FROM teams WHERE owner_id = ?1 UNION SELECT team_id FROM team_pages WHERE owner_id = ?1";
/** Each takes up to 15 calls and as many queries, for the calendar, Zoom, mail and webhooks. A Worker on the free plan may make 50 of each a request. */
const ROUND = 2;
/** Cancels upcoming bookings (guests are told), disconnects the calendar, and removes everything. Handles stay held for a while.
 * Not deleted yet while remaining is over 0: call again. patient: also waits, about a day, for meetings that couldn't be taken off a calendar or Zoom. */
export async function deleteAccount(env: Env, owner: User, patient = false) {
  const cal = ownerCalendar(env);
  await mayDelete(env, owner);
  // Their own web address goes too, so it isn't left at Cloudflare and someone else can have it.
  await forgetDomain(env, owner.id);
  // Close the booking pages first, so nobody books a time while the list below is being cancelled.
  const handles = [owner.handle, ...(await all(env, "SELECT handle FROM old_handles WHERE user_id = ?", owner.id)).map((r: any) => r.handle)];
  // A team's event goes on without them, or its guests would be booked with someone who is leaving. Hosting is also how their name is found in that team's log, so it's cleared with it.
  await env.DB.batch([
    env.DB.prepare("UPDATE event_types SET active = 0 WHERE user_id = ?").bind(owner.id),
    ...await forgetInLogs(env, owner, handles),
    env.DB.prepare("DELETE FROM event_type_hosts WHERE user_id = ?").bind(owner.id),
    // A handover may still name their calendar, which is often their email address, on another host's booking.
    env.DB.prepare("UPDATE bookings SET handed_from = NULL WHERE handed_from IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(handed_from) WHERE json_extract(value, '$.user') = ?)").bind(owner.id),
  ]);
  // Read again each time: a guest who was already booking can still get in while the others are cancelled.
  const open = async () => (await env.DB.prepare("SELECT id FROM bookings WHERE user_id = ? AND status IN ('confirmed', 'pending') AND end_utc > ?")
    .bind(owner.id, Date.now()).all<{ id: string }>()).results;
  let cancelled = 0;
  const ended: string[] = [];
  let list = await open();
  for (let i = 0; i < ROUND && list.length; i++, list = await open()) {
    const { id } = list[0];
    try {
      await cancelBooking(env.DB, cal, owner, id, "owner", "Account closed");
    } catch (e) {
      // It ended or the guest cancelled since the list was read: nothing left to undo.
      if (e instanceof UserError) continue;
      throw e;
    }
    cancelled++;
    await notify(env, "cancelled", id, { by: "owner", closed: true });
    ended.push(id);
  }
  // Marked only when the account stays: the last round has no query to spare, and takes its rows with it.
  const mark = () => ended.length ? told(env, ended, "cancelled") : null;
  if (list.length) return await mark(), { deleted: false as const, cancelled_bookings: cancelled, remaining: list.length };
  const left = await env.DB.prepare("SELECT COUNT(*) AS n, COUNT(calendar_retry_at) AS due FROM bookings WHERE user_id = ? AND status IN ('cancelled', 'declined') AND calendar_tries NOT IN (0, -1) AND end_utc > ?")
    .bind(owner.id, Date.now()).first<{ n: number; due: number }>();
  if (patient && left?.due) return await mark(), { deleted: false as const, cancelled_bookings: cancelled, remaining: 0 };
  for (const c of await rows<{ id: string }>(env, "google", owner.id)) await disconnect(env, owner, c.id);
  await disconnectZoom(env, owner);
  await removePhoto(env.DB, env.PHOTOS, owner);
  await removePhoto(env.DB, env.PHOTOS, owner, "logo");
  const until = Date.now() + HOLD_DAYS * 86_400_000;
  const inLogs = await forgetInLogs(env, owner, handles);
  // Children first: D1 enforces foreign keys.
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO gone_subs (sub, store) SELECT account_sub, 0 FROM users WHERE id = ? AND account_sub IS NOT NULL").bind(owner.id),
    ...handles.map((h) => env.DB.prepare("INSERT OR REPLACE INTO held_handles (handle, until) VALUES (?, ?)").bind(h, until)),
    // Mail about this owner's bookings goes too, except cancellations still to send: flush() drops those once sent.
    env.DB.prepare("DELETE FROM emails WHERE booking_id IN (SELECT id FROM bookings WHERE user_id = ?) AND NOT (status IN ('pending', 'sending') AND id LIKE 'cancelled:%')").bind(owner.id),
    env.DB.prepare("DELETE FROM booking_guests WHERE booking_id IN (SELECT id FROM bookings WHERE user_id = ?)").bind(owner.id),
    // Whoever had a team's booking before may have left notes on it.
    env.DB.prepare("DELETE FROM meeting_notes WHERE booking_id IN (SELECT id FROM bookings WHERE user_id = ?)").bind(owner.id),
    ...["poll_votes", "poll_options"].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE poll_id IN (SELECT id FROM polls WHERE user_id = ?)`).bind(owner.id)),
    // On the hosted app the team lives on without this owner, so what holds for it does too.
    ...(hosted(env) ? [] : [...["team_log", "team_suspended"].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE team_id IN (${OWNED})`).bind(owner.id)), dropRules(env, OWNED, owner.id)]),
    ...["team_invites", "team_members"].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE team_id IN (SELECT id FROM teams WHERE owner_id = ?)`).bind(owner.id)),
    env.DB.prepare("DELETE FROM team_invites WHERE invited_by = ?").bind(owner.id),
    env.DB.prepare("DELETE FROM teams WHERE owner_id = ?").bind(owner.id),
    env.DB.prepare("INSERT OR REPLACE INTO held_handles (handle, until) SELECT 'team/' || handle, ? FROM team_pages WHERE owner_id = ?").bind(until, owner.id),
    env.DB.prepare("DELETE FROM team_pages WHERE owner_id = ?").bind(owner.id),
    // On the hosted app they are still in the team, and signing in again makes a new account: a suspension stays, or this would lift it.
    ...(hosted(env) ? [] : [env.DB.prepare("DELETE FROM team_suspended WHERE member IN (SELECT account_sub FROM users WHERE id = ?1 UNION SELECT ?1)").bind(owner.id)]),
    // A team's log still says what was done, but no longer who did it or who it was done to.
    ...inLogs,
    // Members lose what they were given by a team this owner has.
    ...takeBack(env, "managed_id IN (SELECT id FROM managed_types WHERE user_id = ?)", owner.id),
    env.DB.prepare("DELETE FROM managed_types WHERE user_id = ?").bind(owner.id),
    // A team event type someone else has bookings for goes to that person, closed, as their bookings stay theirs. It stays the team's, whose rule on guests' details still holds.
    env.DB.prepare(`UPDATE event_types SET user_id = (SELECT b.user_id FROM bookings b WHERE b.event_type_id = event_types.id AND b.user_id <> ?1 LIMIT 1), mode = NULL, hours_id = NULL, active = 0, slug = id || '~' || team_id
      WHERE user_id = ?1 AND team_id IS NOT NULL AND EXISTS (SELECT 1 FROM bookings b WHERE b.event_type_id = event_types.id AND b.user_id <> ?1)`).bind(owner.id),
    env.DB.prepare("DELETE FROM visits WHERE event_type_id IN (SELECT id FROM event_types WHERE user_id = ?)").bind(owner.id),
    ...["blocked_guests", "team_members", "event_type_hosts", "booking_hosts", "waitlist_entries", "custom_domains", "text_messages", "text_consents", "sms_stops", "sms_connections", "outlook_connections", "caldav_connections", "webhook_deliveries", "webhooks", "workflows", "once_links", "sessions", "mcp_tokens", "desktop_codes", "auth_states", "passkeys", "passwords", "identities", "old_handles", "date_overrides", "availability", "meeting_notes", "form_responses", "forms", "bookings", "booking_series", "polls", "event_types", "hour_sets", "guest_erasures"]
      .map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(owner.id)),
    // A yes to product updates becomes a withdrawal, so the next install report tells the receiver to delete the email.
    env.DB.prepare("UPDATE update_emails SET withdrawn_at = ? WHERE user_id = ? AND withdrawn_at IS NULL").bind(Date.now(), owner.id),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(owner.id),
  ]);
  return { deleted: true as const, cancelled_bookings: cancelled, left_behind: left?.n ?? 0, handle_free_on: new Date(until).toISOString().slice(0, 10) };
}
