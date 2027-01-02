// What a team's admins decide for its shared work: where it meets and how long guests' details stay. Also counts who hosted what.
// All of it is about bookings made through the team's shared links. Members' own, and the copies on their own pages, are never deleted from or counted.
import { need, type Env, type User } from "../bookings/booking.ts";
import { hosted } from "../auth/auth.ts";
import { blank } from "../account/erase.ts";
import { KINDS } from "../events/location.ts";
import { NEEDS_OK } from "../assistant/shapes.ts";
import { localDay, zonedToUtc } from "../slots/slots.ts";
import { peopleOf, rulesOf, teamFor } from "./teams.ts";
import { queueGuestDeleted } from "../hooks/webhooks.ts";

const DAY = 86_400_000, MIN_DAYS = 30, MAX_DAYS = 3650, BATCH = 50;
/** Bookings whose guest's details are due to go. */
const DUE = "b.erased_at IS NULL";

function checkPlaces(v: unknown): string[] | null {
  if (v === null) return null;
  const ok = KINDS.filter((k) => k !== "none");
  need(Array.isArray(v) && v.length && v.every((k) => ok.includes(k)), "places is a list with at least one of " + ok.join(", ") + ", or null for any");
  return ok.filter((k) => v.includes(k));
}
function checkDays(v: unknown): number | null {
  if (v === null) return null;
  need(Number.isInteger(v) && (v as number) >= MIN_DAYS && (v as number) <= MAX_DAYS, `Keep guest details for ${MIN_DAYS} to ${MAX_DAYS} days`);
  return v as number;
}

/** Changes the rules. Deleting sooner can't be undone, so it also needs the number of days a second time, even from the dashboard. */
export async function setTeamRules(env: Env, user: User, a: { team_id?: unknown; places?: unknown; keep_days?: unknown; keep_days_again?: unknown }, confirmed: boolean) {
  const t = await teamFor(env, user, a.team_id, true), cur = await rulesOf(env, t.id);
  const next = { places: a.places === undefined ? cur.places : checkPlaces(a.places), keep_days: a.keep_days === undefined ? cur.keep_days : checkDays(a.keep_days) };
  if (JSON.stringify(next) === JSON.stringify(cur)) return { ...next, changed: false };
  const sooner = next.keep_days !== null && (cur.keep_days === null || next.keep_days < cur.keep_days);
  need(!sooner || a.keep_days_again === undefined || a.keep_days_again === next.keep_days, "The two numbers of days don't match");
  // Chosen before the rule. They keep working, and only a new place has to follow it.
  const elsewhere = next.places ? (await env.DB.prepare(`SELECT e.title || CASE WHEN e.managed_id IS NULL THEN '' ELSE ' with ' || u.name END AS name FROM event_types e JOIN users u ON u.id = e.user_id
    WHERE e.active = 1 AND (e.team_id = ?1 OR e.managed_id IN (SELECT id FROM managed_types WHERE team_id = ?1)) AND COALESCE(json_extract(e.location, '$.kind'), 'none') NOT IN (SELECT value FROM json_each(?2)) ORDER BY 1`)
    .bind(t.id, JSON.stringify(next.places)).all<{ name: string }>()).results.map((r) => r.name) : [];
  const said = { team: t.name, ...next, ...(elsewhere.length && { still_elsewhere: elsewhere }) };
  if (!confirmed || (sooner && a.keep_days_again === undefined)) {
    const now = sooner && await env.DB.prepare(`SELECT COUNT(*) AS n FROM bookings b JOIN event_types e ON e.id = b.event_type_id WHERE e.team_id = ? AND ${DUE} AND b.end_utc < ?`).bind(t.id, Date.now() - next.keep_days! * DAY).first<{ n: number }>();
    return { status: NEEDS_OK, ...said, ...(now && { cannot_be_undone: true, bookings_losing_details_now: now.n, then: "Ask the user to type the number of days again, and send it as keep_days_again" }) };
  }
  await env.DB.prepare("INSERT INTO team_rules (team_id, places, keep_days) VALUES (?, ?, ?) ON CONFLICT (team_id) DO UPDATE SET places = excluded.places, keep_days = excluded.keep_days")
    .bind(t.id, next.places && JSON.stringify(next.places), next.keep_days).run();
  return said;
}

/** Takes guests' details off team bookings that are older than their team keeps them. Hosts' calendars, inboxes and Zoom aren't touched. */
export async function tidyTeamGuests(env: Env, until = Date.now() + 60_000, now = Date.now()) {
  for (;;) {
    const rows = (await env.DB.prepare(`SELECT b.id, b.user_id FROM team_rules r JOIN event_types e ON e.team_id = r.team_id JOIN bookings b ON b.event_type_id = e.id
      WHERE r.keep_days IS NOT NULL AND ${DUE} AND b.end_utc < ?1 - r.keep_days * ${DAY} LIMIT ${BATCH}`).bind(now).all<{ id: string; user_id: string }>()).results;
    if (!rows.length) return;
    await env.DB.batch(blank(env, rows.map((r) => r.id)));
    for (const host of new Set(rows.map((r) => r.user_id))) await queueGuestDeleted(env, host, rows.filter((r) => r.user_id === host).map((r) => r.id));
    if (rows.length < BATCH || Date.now() > until) return;
  }
}

/** How many team bookings each person hosted, by when the meeting starts. One that everyone joins counts for each of them, and once in the total. */
export async function teamReport(env: Env, user: User, a: { team_id?: unknown; days?: unknown }, now = Date.now()) {
  const days = a.days === undefined ? 30 : a.days as number;
  need(Number.isInteger(days) && days >= 1 && days <= 366, "days is 1 to 366");
  const t = await teamFor(env, user, a.team_id, true), today = localDay(now, user.timezone);
  type Counts = { bookings: number; cancelled: number; no_shows: number };
  const [{ members }, rows] = await Promise.all([peopleOf(env, user, t), env.DB.prepare(`WITH held AS (SELECT b.id, b.user_id AS host, b.status = 'cancelled' AS off, b.status = 'confirmed' AND b.no_show_at IS NOT NULL AS missed
      FROM event_types e JOIN bookings b ON b.event_type_id = e.id WHERE e.team_id = ?1 AND b.start_utc >= ?2 AND b.start_utc < ?3 AND b.status IN ('confirmed', 'cancelled')),
    hosted AS (SELECT host, off, missed FROM held UNION ALL SELECT j.user_id, off, missed FROM held JOIN booking_hosts j ON j.booking_id = held.id AND j.user_id <> held.host)
    SELECT u.id, u.account_sub, u.name, COUNT(*) AS bookings, SUM(off) AS cancelled, SUM(missed) AS no_shows FROM hosted JOIN users u ON u.id = hosted.host GROUP BY u.id
    UNION ALL SELECT NULL, NULL, NULL, COUNT(*), COALESCE(SUM(off), 0), COALESCE(SUM(missed), 0) FROM held`)
    .bind(t.id, zonedToUtc(today - (days - 1) * DAY, user.timezone), zonedToUtc(today + DAY, user.timezone)).all<Counts & { id: string | null; account_sub: string | null; name: string }>()]);
  const none = { bookings: 0, cancelled: 0, no_shows: 0 }, pick = ({ bookings, cancelled, no_shows }: Counts) => ({ bookings, cancelled, no_shows });
  const of = new Map(rows.results.map((r) => [hosted(env) && r.id ? r.account_sub ?? r.id : r.id, r]));
  return {
    days, total: pick(of.get(null)!),
    members: [...members.map((m) => ({ id: m.id, name: m.name, ...pick(of.get(m.id) ?? none) })),
      // The bookings of someone who left are still the team's.
      ...[...of].filter(([id]) => id && !members.some((m) => m.id === id)).map(([id, r]) => ({ id: id!, name: r.name, left: true, ...pick(r) }))]
      .sort((x, y) => y.bookings - x.bookings || x.name.localeCompare(y.name)),
  };
}
