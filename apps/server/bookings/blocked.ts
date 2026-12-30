// Who an owner won't take bookings from. The guest is never told they're blocked.
import { need, UserError, type Env, type User } from "./booking.ts";

/** An address or a domain, as it's kept. */
function value(typed: unknown) {
  const v = String(typed ?? "").trim().toLowerCase().replace(/^@/, "");
  need(v.length <= 254 && /^([^@\s]+@)?[^@\s.]+(\.[^@\s.]+)+$/.test(v), "Enter an email address or a domain");
  return v;
}

export async function blockGuest(env: Env, user: User, typed: unknown) {
  const v = value(typed);
  await env.DB.prepare("INSERT OR IGNORE INTO blocked_guests (user_id, value, created_at) VALUES (?, ?, ?)").bind(user.id, v, Date.now()).run();
  return { blocked: v };
}

export async function unblockGuest(env: Env, user: User, typed: unknown) {
  const v = value(typed), res = await env.DB.prepare("DELETE FROM blocked_guests WHERE user_id = ? AND value = ?").bind(user.id, v).run();
  need(res.meta.changes === 1, "That isn't blocked", 404);
  return { unblocked: v };
}

export const blockedList = async (env: Env, user: User) => (await env.DB.prepare("SELECT value, created_at FROM blocked_guests WHERE user_id = ? ORDER BY value").bind(user.id).all<{ value: string; created_at: number }>()).results;

/** The code names what to do, never why, since a guest can read the answer.
 * owners: every host who'd be there, and whose event type it is. */
export async function refuseBlocked(db: D1Database, owners: string[], email: string, name: string) {
  if (await isBlocked(db, owners, email)) throw new UserError(`We couldn't make this booking. Contact ${name} another way.`, 403, undefined, "contact_host");
}

export const isBlocked = async (db: D1Database, owners: string[], email: string) => Boolean(await db.prepare("SELECT 1 FROM blocked_guests WHERE user_id IN (SELECT value FROM json_each(?)) AND value IN (?, ?)")
  .bind(JSON.stringify(owners), email, email.slice(email.lastIndexOf("@") + 1)).first());
