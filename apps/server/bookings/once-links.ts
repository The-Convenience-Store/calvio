// Single-use booking links.
import { picked } from "../events/lengths.ts";
import { type User, type EventType, parsed, type Calendar, type Room, MAX_ONCE_LINKS, need, newToken } from "./base.ts";
import { book } from "./booking.ts";

/* Single-use links: each books its event type once. */
export type OnceLink = { token: string; event_type_id: string; created_at: number; used_at: number | null; booking_id: string | null };

/** `ready` runs once the event type is known to be the owner's, and can refuse. */
export async function createOnceLink(db: D1Database, user: User, eventTypeId: string, ready = async () => {}) {
  const et = await db.prepare("SELECT id FROM event_types WHERE id = ? AND user_id = ? AND team_id IS NULL AND active = 1").bind(String(eventTypeId ?? ""), user.id).first();
  need(et, "No such event", 404);
  await ready();
  const link = { token: newToken(), event_type_id: String(eventTypeId), created_at: Date.now(), used_at: null, booking_id: null };
  const made = await db.prepare("INSERT INTO once_links (token, user_id, event_type_id, created_at) SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM once_links WHERE user_id = ? AND used_at IS NULL) < ?")
    .bind(link.token, user.id, link.event_type_id, link.created_at, user.id, MAX_ONCE_LINKS).run();
  need(made.meta.changes === 1, `You have ${MAX_ONCE_LINKS} unused links. Revoke some first.`);
  return link;
}

/** Newest first, with each link's event type. Links of deleted event types are left out, since they can't be used. */
export async function listOnceLinks(db: D1Database, user: User) {
  return (await db.prepare(`SELECT l.token, l.event_type_id, l.created_at, l.used_at, l.booking_id, e.title AS event_title FROM once_links l
    JOIN event_types e ON e.id = l.event_type_id WHERE l.user_id = ? AND e.active = 1 ORDER BY l.created_at DESC LIMIT 200`)
    .bind(user.id).all<OnceLink & { event_title: string }>()).results;
}

export async function revokeOnceLink(db: D1Database, user: User, token: string) {
  const res = await db.prepare("DELETE FROM once_links WHERE token = ? AND user_id = ?").bind(String(token ?? ""), user.id).run();
  need(res.meta.changes === 1, "No such link", 404);
  return { token, revoked: true };
}

/** The link, its owner and event type, or null when the link or its event type is gone. */
export async function findOnce(db: D1Database, token: string) {
  const link = await db.prepare("SELECT * FROM once_links WHERE token = ?").bind(String(token ?? "")).first<OnceLink & { user_id: string }>();
  if (!link) return null;
  const [et, user] = await Promise.all([
    db.prepare("SELECT * FROM event_types WHERE id = ? AND active = 1").bind(link.event_type_id).first<EventType>(),
    db.prepare("SELECT * FROM users WHERE id = ?").bind(link.user_id).first<User>(),
  ]);
  return et && user ? { link, et: parsed(et), user } : null;
}

/** Books through a single-use link. The link is claimed first, so two guests can't both use it, and released if the booking fails. */
/** `ready` runs once the owner is known, before the link is used up, so a refusal leaves the link as it was. */
export async function bookOnce(db: D1Database, cal: Calendar, token: string, a: Parameters<typeof book>[4], linkKey = "", ready: (owner: User, et: EventType) => Promise<Room | void> = async () => {}, guest = false, live = async (_owner: User, et: EventType) => et) {
  const found = await findOnce(db, token);
  need(found, "No such link", 404);
  const et = picked(await live(found.user, found.et), a), room = await ready(found.user, et);
  const claimed = await db.prepare("UPDATE once_links SET used_at = ? WHERE token = ? AND used_at IS NULL").bind(Date.now(), token).run();
  need(claimed.meta.changes === 1, "This link has already been used");
  try {
    const b = await book(db, cal, found.user, et, a, linkKey, guest, room || undefined);
    await db.prepare("UPDATE once_links SET booking_id = ? WHERE token = ?").bind(b.id, token).run();
    return { ...found, et, b };
  } catch (e) {
    await db.prepare("UPDATE once_links SET used_at = NULL WHERE token = ?").bind(token).run();
    throw e;
  }
}
