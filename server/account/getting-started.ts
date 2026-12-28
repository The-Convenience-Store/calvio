// The getting started list on Today: which rows there are and which are done, all read from the database. The screen only draws them.
import type { Env, User } from "../bookings/booking.ts";
import { listCalendars } from "../calendar/calendar.ts";
import { aDay, visitReport } from "../insights/visits.ts";
import { localDay } from "../slots/slots.ts";

/** A connected calendar ticks the row, whichever it is. One that needs a new sign-in unticks it, as guests see no times until then. With none, the row offers the first one this server is set up for. */
async function calendarRow(env: Env, owner: User) {
  const { calendars, can_connect } = await listCalendars(env, owner);
  const broken = calendars.find((c) => c.needs_reconnect), one = broken ?? calendars[0];
  const provider = one?.provider ?? (["google", "outlook", "caldav"] as const).find((p) => can_connect[p]);
  return provider ? { provider, connected: !!one && !broken, reconnect: !!broken } : null;
}

/** Tomorrow until the next day where the owner is, then the visits since. Null: no row, rather than a zero that may not be true. */
async function visitsRow(env: Env, owner: User, started: number, seenAt: number | null) {
  const most = aDay(env), from = localDay(started, owner.timezone), to = localDay(Date.now(), owner.timezone);
  if (most === 0) return null;
  if (to <= from) return { tomorrow: true as const };
  const types = (await env.DB.prepare("SELECT id, min_notice FROM event_types WHERE user_id = ? AND team_id IS NULL").bind(owner.id).all<{ id: string; min_notice: number }>()).results;
  const { all, stopped } = await visitReport(env.DB, types, from, to, most);
  return all.total || !stopped.length ? { total: all.total, picked: all.picked_time, seen: !!seenAt } : null;
}

/**
 * The rows, or null for no list. On a copy running on this computer the screen also shows that links only work here, a row that is never done.
 * A list with everything done is given this once and then not again.
 */
export async function gettingStarted(env: Env, owner: User, a: { hide?: unknown; seen_visits?: unknown }) {
  const end = () => env.DB.prepare("UPDATE users SET started_at = NULL WHERE id = ?").bind(owner.id).run();
  if (!owner.started_at) return null;
  if (a.hide === true) { await end(); return null; }
  const calendar = await calendarRow(env, owner), copied = !!owner.shared_at;
  const visits = await visitsRow(env, owner, owner.started_at, owner.visits_seen_at ?? null);
  if (a.seen_visits === true && visits && "total" in visits && visits.total && !visits.seen) {
    await env.DB.prepare("UPDATE users SET visits_seen_at = ? WHERE id = ?").bind(Date.now(), owner.id).run();
    visits.seen = true;
  }
  const visitsDone = visits ? "seen" in visits && visits.seen : aDay(env) === 0;
  if (!env.local && calendar?.connected !== false && copied && visitsDone) await end();
  return { calendar, copied, visits };
}
