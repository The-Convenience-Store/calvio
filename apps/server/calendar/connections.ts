// The calendar accounts an owner connected, as stored rows. An owner can have several of each kind, so everything here goes by the
// connection's id, and every id is looked up among the owner's own rows.
import { retryGivenUp, UserError, type Booking, type Calendar, type Env, type EventType, type Room, type User } from "../bookings/booking.ts";

export const TABLES = { google: "calendar_connections", outlook: "outlook_connections", caldav: "caldav_connections" } as const;
export type Kind = keyof typeof TABLES;
const BUSY = { google: "busy_ids", outlook: "busy_ids", caldav: "busy_urls" } as const;
const SAID = { google: "Google Calendar", outlook: "Outlook", caldav: "CalDAV" } as const;

/** The most accounts and busy calendars one owner can have on any server, so a lookup of open times stays within what one request may fetch. */
export const MAX_ACCOUNTS = 5;
const MAX_BUSY = 20;

/** What can be done with one connected account. New events go on the calendar named, one of the account's own. */
export type Account = Pick<Calendar, "busy" | "moveEvent" | "setGuests" | "deleteEvent"> & {
  /** By the id we would have given it. Not on Outlook, which names its own events. */
  forgetEvent?(b: Booking, calendar: string): Promise<void>;
  createEvent(user: User, et: EventType, b: Booking, calendar: string): Promise<{ id: string; meetUrl: string | null }>;
};

/** Thrown when a calendar certainly didn't take the event, so it's safe to add it to another one. */
export class Refused extends Error {}
/** An error for a service's refusal: the status and its own short code. The rest of a reply can repeat what we sent, such as a guest's email. */
export async function refusal(what: string, res: Response, code: (j: any) => unknown, Kind: new (message: string) => Error = Error) {
  let c: unknown;
  try { c = code(await res.json()); } catch { /* not JSON, so there's no code */ }
  return Object.assign(new Kind(`${what} ${res.status}${/^[\w.-]{1,60}$/.test(String(c ?? "")) ? " " + c : ""}`), { status: res.status });
}

export const RECONNECT = "No times can be shown right now because the calendar needs reconnecting. Try again later.";

/** The owner's accounts of one kind, oldest first. */
export const rows = async <T>(env: Env, kind: Kind, userId: string) =>
  (await env.DB.prepare(`SELECT * FROM ${TABLES[kind]} WHERE user_id = ? ORDER BY created_at, rowid`).bind(userId).all<T>()).results;

/** The account meant by a connection_id. Without one it's the owner's only account of that kind, or null when there's none. */
export async function pick<T extends { id: string }>(env: Env, user: User, kind: Kind, id: unknown): Promise<T | null> {
  const all = await rows<T & { account_email?: string | null; username?: string }>(env, kind, user.id);
  if (id != null) {
    const r = all.find((x) => x.id === id);
    if (!r) throw new UserError("No such calendar connection", 404);
    return r;
  }
  if (all.length > 1) throw new UserError(`More than one ${SAID[kind]} account is connected. Say which with connection_id, one of ${all.map((r) => `${r.id} (${r.account_email ?? r.username ?? "unknown account"})`).join(", ")}.`);
  return all[0] ?? null;
}

const COUNT = "(" + Object.values(TABLES).map((t) => `(SELECT COUNT(*) FROM ${t} WHERE user_id = ?)`).join(" + ") + ")";

/** Saves a connected account. `old` is the row it reconnects, which is always allowed. A new one is counted in the insert, so parallel connects can't pass the limit. */
export async function save(env: Env, kind: Kind, userId: string, old: { id: string } | undefined, key: string[], set: Record<string, string | number | null>, room?: Room) {
  const table = TABLES[kind], cols = Object.keys(set), vals = Object.values(set);
  if (old) {
    const res = await env.DB.prepare(`UPDATE ${table} SET ${cols.map((c) => c + " = ?").join(", ")}, broken_at = NULL WHERE id = ? AND user_id = ?`).bind(...vals, old.id, userId).run();
    if (res.meta.changes) return void await retryGivenUp(env.DB, userId);
  }
  const res = await env.DB.prepare(`INSERT INTO ${table} (user_id, created_at, ${cols.join(", ")}) SELECT ?, ?${", ?".repeat(cols.length)} WHERE ${COUNT} < ?
    ON CONFLICT (user_id, ${key.join(", ")}) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(", ")}, broken_at = NULL`)
    .bind(userId, Date.now(), ...vals, userId, userId, userId, room?.max ?? MAX_ACCOUNTS).run();
  if (!res.meta.changes) throw room?.full ?? tooMany();
  await retryGivenUp(env.DB, userId);
  // The only account of someone who had one: what was booked with none connected has no entry yet. Never for a first calendar, which would invite earlier guests.
  await env.DB.prepare(`UPDATE bookings SET calendar_tries = 0, calendar_retry_at = ?1 WHERE user_id = ?2 AND status = 'confirmed' AND end_utc > ?1 AND calendar_event_id IS NULL AND calendar_retry_at IS NULL
    AND erased_at IS NULL AND EXISTS (SELECT 1 FROM bookings WHERE user_id = ?2 AND calendar_event_id IS NOT NULL) AND ${COUNT.replaceAll("?", "?2")} = 1`).bind(Date.now(), userId).run();
}

export const tooMany = () => new UserError(`You can connect up to ${MAX_ACCOUNTS} calendar accounts. Disconnect one first.`, 409);

/** Refuses when an account checking `n` calendars would take the owner past the most that are checked for busy times. `id` is that account, when it's already connected. */
export async function needBusy(env: Env, userId: string, id: string | null, n: number) {
  const others = await env.DB.prepare(`SELECT ${(Object.keys(TABLES) as Kind[]).map((k) => `(SELECT COALESCE(SUM(json_array_length(${BUSY[k]})), 0) FROM ${TABLES[k]} WHERE user_id = ? AND id <> ?)`).join(" + ")} AS n`)
    .bind(...Array.from({ length: 3 }, () => [userId, id ?? ""]).flat()).first<{ n: number }>();
  const all = (others?.n ?? 0) + n;
  if (all > MAX_BUSY) throw new UserError(`Up to ${MAX_BUSY} calendars can be checked for busy times across all your accounts, and this would make ${all}.`);
}

/** Forgets an account, and every choice that sent bookings to it. */
export async function remove(env: Env, kind: Kind, userId: string, id: string) {
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM ${TABLES[kind]} WHERE id = ? AND user_id = ?`).bind(id, userId),
    env.DB.prepare("UPDATE users SET write_connection = NULL WHERE id = ? AND write_connection = ?").bind(userId, id),
    env.DB.prepare("UPDATE event_types SET write_calendar = NULL WHERE user_id = ? AND json_extract(write_calendar, '$.connection_id') = ?").bind(userId, id),
  ]);
}
