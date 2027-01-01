// Limits on what one visitor or guest can do, and what is kept about them.
import { type Env, GUEST_BOOKINGS_PER_DAY, need, hashToken, newToken } from "./base.ts";

// Today's secret, read once per running Worker so a visit doesn't cost a database trip.
const salts = new WeakMap<D1Database, { day: number; salt: string }>();

/** The rate-limit key for a client address: a hash keyed with today's secret, so the address itself is never stored. */
export async function ipKey(db: D1Database, ip: string) {
  const day = Math.floor(Date.now() / 86_400_000);
  let kept = salts.get(db);
  if (kept?.day !== day) {
    const read = () => db.prepare("SELECT salt FROM ip_salts WHERE day = ?").bind(day).first<{ salt: string }>();
    let row = await read();
    if (!row) {
      // Made here too, so a server whose background job doesn't run still forgets.
      await forgetAddresses(db);
      await db.prepare("INSERT OR IGNORE INTO ip_salts (day, salt) VALUES (?, ?)").bind(day, newToken()).run();
      row = await read();
    }
    salts.set(db, kept = { day, salt: row!.salt });
  }
  return (await hashToken(kept.salt + block(ip))).slice(0, 32);
}

/** Deletes earlier days' secrets and counts over a day old, so neither is kept for 48 hours. */
export async function forgetAddresses(db: D1Database) {
  const minute = Math.floor(Date.now() / 60_000);
  await db.batch([
    db.prepare("DELETE FROM ip_salts WHERE day < ?").bind(Math.floor(minute / 1440)),
    db.prepare("DELETE FROM rate_limits WHERE at < ?").bind(minute - 1440),
  ]);
}

/** Many home lines get a whole IPv6 /56, so it's counted by that: the first three groups and half of the fourth. */
function block(ip: string) {
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail = ""] = ip.split("::");
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const groups = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return groups.slice(0, 4).map((g, i) => (parseInt(g, 16) & (i === 3 ? 0xff00 : 0xffff)).toString(16)).join(":") + "::/56";
}

/** Counts a request against key and says whether it's over limit in the current window of `minutes`.
 * Once over, nothing is written, so no row comes back. */
export async function overLimit(db: D1Database, key: string, limit: number, minutes = 1, by = 1) {
  const minute = Math.floor(Date.now() / 60_000);
  const row = await db.prepare(`INSERT INTO rate_limits (key, n, at) VALUES (?1, ?2, ?3)
    ON CONFLICT(key) DO UPDATE SET n = CASE WHEN at = excluded.at THEN n + excluded.n ELSE excluded.n END, at = excluded.at WHERE at <> excluded.at OR n <= ?4 RETURNING n`)
    // D1 takes Infinity as nothing, which no count is under.
    .bind(key, by, minute - (minute % minutes), Math.min(limit, Number.MAX_SAFE_INTEGER)).first<{ n: number }>();
  if (Math.random() < 0.01) await db.prepare("DELETE FROM rate_limits WHERE at < ?").bind(minute - 1440).run();
  return !row || row.n > limit;
}

/** One booked time against its guest's day, for the batch that books it: nothing is counted unless the booking went in. */
export async function countGuest(db: D1Database, email: string, bookingId: string) {
  const minute = Math.floor(Date.now() / 60_000);
  return db.prepare(`INSERT INTO rate_limits (key, n, at) SELECT ?1, 1, ?2 FROM bookings WHERE id = ?3
    ON CONFLICT(key) DO UPDATE SET n = CASE WHEN at = excluded.at THEN n + 1 ELSE 1 END, at = excluded.at`).bind(await guestKey(email), minute - (minute % 1440), bookingId);
}
const guestKey = async (email: string) => "guest:" + await hashToken(email.toLowerCase());

/** Refuses a booking or move once the guest address has had its share today; `count` adds that many after it went through.
 * The address comes from a public form, so the count lives in rate_limits under its hash, which deleting an account leaves alone. */
export async function guestRoom(db: D1Database, email: string, count = 0) {
  const key = await guestKey(email);
  if (count) return void await overLimit(db, key, Infinity, 1440, count);
  const day = Math.floor(Date.now() / 60_000);
  const row = await db.prepare("SELECT n FROM rate_limits WHERE key = ? AND at = ?").bind(key, day - (day % 1440)).first<{ n: number }>();
  need((row?.n ?? 0) < GUEST_BOOKINGS_PER_DAY, "This booking can't be made right now. Try again later.", 429);
}

const UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;

/** Keeps the campaign tags the booking page sent. A stranger writes these, so only the five known ones, cut short. */
export async function keepUtm(env: Env, bookingId: string, given: unknown) {
  if (!given || typeof given !== "object") return;
  const utm = Object.fromEntries(UTM.flatMap((k) => { const v = (given as Record<string, unknown>)[k]; return typeof v === "string" && v.trim() ? [[k, v.trim().slice(0, 200)]] : []; }));
  if (Object.keys(utm).length) await env.DB.prepare("UPDATE bookings SET utm = ? WHERE id = ?").bind(JSON.stringify(utm), bookingId).run();
}
