// The owner's profile: name, link handle, photo, welcome message, timezone and time format.
import { UserError, need, type Env, type User } from "../bookings/booking.ts";
import { strangersJoin } from "../mail/email.ts";
import { isColor } from "../pages/brand.ts";
import { isLang, LANGS } from "../pages/words.ts";

export const MAX_PHOTO = 2 * 1024 * 1024;
// First path parts the app itself uses, so no handle can shadow them. The last line is names a guest could take for a page of ours.
const RESERVED = new Set(["login", "auth", "app", "manage", "logout", "dashboard", "api", "oauth", "mcp", "photos", "settings", "account", "admin", "help", "about", "static", "assets", "www", "privacy", "terms", "once", "embed", "email", "poll", "waitlist", "recap", "team", "join", "botcheck", "form", "sms",
  "pay", "stripe", "paypal", "billing", "pack", "ask"]);
const HANDLE = /^[a-z0-9](?:[a-z0-9-]{1,28})[a-z0-9]$/;


export function checkHandle(input: unknown): string {
  const h = String(input ?? "").trim().toLowerCase();
  need(HANDLE.test(h), "Handle must be 3 to 30 lowercase letters, digits or dashes, starting and ending with a letter or digit");
  need(!RESERVED.has(h), "That handle is reserved. Pick another.");
  return h;
}

export function checkTimezone(tz: unknown): string {
  try { new Intl.DateTimeFormat("en-US", { timeZone: String(tz) }); } catch { throw new UserError("Unknown timezone"); }
  return String(tz);
}

/** The image type from the file's first bytes, never from what the uploader claims. */
export function sniffImage(b: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  const ascii = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "image/webp";
  return null;
}

export const photoUrl = (u: User) => (u.photo_key ? "/photos/" + u.photo_key : null);

export function profileOf(u: User) {
  return { name: u.name, handle: u.handle, email: u.email, timezone: u.timezone, welcome: u.welcome, time_format: u.hour12 ? "12h" : "24h", photo_url: photoUrl(u),
    logo_url: u.logo_key ? "/photos/" + u.logo_key : null, brand_color: u.brand_color ?? null, open_color: u.open_color ?? null, hide_app_name: !!u.hide_app_name, guest_lang: u.guest_lang ?? null,
    remind_24h: !!u.remind_24h, remind_1h: !!u.remind_1h, notify_minutes: u.notify_minutes ?? 0, setup_step: u.setup_step ?? 2 };
}

/** A deleted account's handle, still held so its old links don't go to someone new. */
export async function handleHeld(db: D1Database, handle: string) {
  return Boolean(await db.prepare("SELECT 1 FROM held_handles WHERE handle = ? AND until > ?").bind(handle, Date.now()).first());
}

/** Whose link this is, under their handle or an old one. ?1: the handle. */
export const BY_HANDLE = "handle = ?1 OR id = (SELECT user_id FROM old_handles WHERE handle = ?1)";

/** Finds a user by their handle or by one they used before, so old links keep working. */
export async function userByHandle(db: D1Database, handle: string) {
  return db.prepare("SELECT * FROM users WHERE " + BY_HANDLE).bind(handle).first<User>();
}

/** Minutes before a meeting the dashboard can notify the owner. 0 is off. */
export const NOTIFY_MINUTES = [0, 5, 10, 15, 30];

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const flag = (v: unknown, cur: number, label: string) => {
  if (v === undefined) return cur;
  need(typeof v === "boolean", label + " must be true or false");
  return v ? 1 : 0;
};

/** A colour as #rrggbb, or null to go back to the usual one. */
const color = (v: unknown, cur: string | null | undefined, label: string) => {
  if (v === undefined) return cur ?? null;
  if (v === null || v === "") return null;
  const c = String(v).trim().toLowerCase();
  need(isColor(c), label + " must look like #14597a");
  return c;
};

/** Handles an owner can leave behind, each still redirecting to them. */
const MAX_OLD_HANDLES = 10;

export async function updateProfile(env: Env, user: User, a: { name?: unknown; handle?: unknown; welcome?: unknown; timezone?: unknown; time_format?: unknown;
  email?: unknown; remind_24h?: unknown; remind_1h?: unknown; notify_minutes?: unknown; brand_color?: unknown; open_color?: unknown; hide_app_name?: unknown; guest_lang?: unknown }) {
  const email = a.email === undefined ? user.email : String(a.email).trim().toLowerCase();
  need(email === "" || EMAIL.test(email), "Email looks wrong");
  // Every email to an owner goes here, so where strangers can sign up it must be an address they proved is theirs.
  need(email === "" || email === user.email?.toLowerCase() || !strangersJoin(env) || await env.DB.prepare("SELECT 1 FROM identities WHERE user_id = ? AND email = ? COLLATE NOCASE AND email_verified = 1").bind(user.id, email).first(),
    "Use an email you sign in with");
  const remind_24h = flag(a.remind_24h, user.remind_24h, "remind_24h");
  const remind_1h = flag(a.remind_1h, user.remind_1h, "remind_1h");
  const brand_color = color(a.brand_color, user.brand_color, "Button colour"), open_color = color(a.open_color, user.open_color, "Open times colour");
  const hide_app_name = flag(a.hide_app_name, user.hide_app_name ?? 0, "hide_app_name");
  const guest_lang = a.guest_lang === undefined ? user.guest_lang ?? null : a.guest_lang as string | null;
  need(guest_lang === null || isLang(guest_lang), `Guest language must be one of ${Object.keys(LANGS).join(", ")}, or null for each guest's own`);
  const notify_minutes = a.notify_minutes === undefined ? user.notify_minutes ?? 0 : a.notify_minutes as number;
  need(NOTIFY_MINUTES.includes(notify_minutes), "notify_minutes must be 0 (off), 5, 10, 15 or 30");
  const name = a.name === undefined ? user.name : String(a.name).trim();
  need(name && name.length <= 100, "Name is required, up to 100 characters");
  need(!/[\x00-\x1f\x7f]/.test(name), "Name looks wrong");
  const welcome = a.welcome === undefined ? user.welcome : String(a.welcome).trim();
  need(welcome.length <= 500, "Welcome message can be up to 500 characters");
  const timezone = a.timezone === undefined ? user.timezone : checkTimezone(a.timezone);
  need(a.time_format === undefined || a.time_format === "12h" || a.time_format === "24h", "Time format must be 12h or 24h");
  const hour12 = a.time_format === undefined ? user.hour12 : a.time_format === "12h" ? 1 : 0;
  // Only a new handle is checked: one taken before its name was reserved must not stop its owner saving anything else.
  const handle = a.handle === undefined || a.handle === user.handle ? user.handle : checkHandle(a.handle);
  const steps = [env.DB.prepare("UPDATE users SET name = ?, handle = ?, welcome = ?, timezone = ?, hour12 = ?, email = ?, remind_24h = ?, remind_1h = ?, notify_minutes = ?, brand_color = ?, open_color = ?, hide_app_name = ?, guest_lang = ? WHERE id = ?")
    .bind(name, handle, welcome, timezone, hour12, email, remind_24h, remind_1h, notify_minutes, brand_color, open_color, hide_app_name, guest_lang, user.id)];
  if (handle !== user.handle) {
    const taken = await env.DB.prepare(`SELECT 1 FROM users WHERE handle = ?1 AND id != ?2 UNION SELECT 1 FROM old_handles WHERE handle = ?1 AND user_id != ?2
      UNION SELECT 1 FROM held_handles WHERE handle = ?1 AND until > ?3`).bind(handle, user.id, Date.now()).first();
    need(!taken, "That handle is taken. Pick another.");
    // On the owner's own web address it would open their front page instead (needOpens in bookings/event-types.ts).
    need(!await env.DB.prepare("SELECT 1 FROM event_types WHERE user_id = ? AND slug = ? AND active = 1").bind(user.id, handle).first(),
      "One of your booking links ends in that. Pick another handle, or change that link first.");
    // Refused rather than dropping the oldest: a dropped handle's links would break, and someone else could take it.
    const old = (await env.DB.prepare("SELECT handle FROM old_handles WHERE user_id = ?").bind(user.id).all<{ handle: string }>()).results;
    need(old.length < MAX_OLD_HANDLES || old.some((o) => o.handle === handle), "You've changed your handle too many times. Keep this one, or go back to one you had before.");
    // The old handle stays this owner's, so old links redirect and nobody else can claim it.
    steps.unshift(
      env.DB.prepare("DELETE FROM old_handles WHERE handle = ?").bind(handle),
      env.DB.prepare("INSERT OR IGNORE INTO old_handles (handle, user_id) VALUES (?, ?)").bind(user.handle, user.id),
    );
  }
  try {
    await env.DB.batch(steps);
  } catch (e) {
    if (String(e).includes("UNIQUE")) throw new UserError("That handle is taken. Pick another.");
    throw e;
  }
  return profileOf({ ...user, name, handle, welcome, timezone, hour12, email, remind_24h, remind_1h, notify_minutes, brand_color, open_color, hide_app_name, guest_lang });
}

/** The two pictures an owner has. Each has its own folder, so clearing one leaves the other. */
const PICTURES = { photo: { column: "photo_key", folder: "", word: "Photo" }, logo: { column: "logo_key", folder: "logo-", word: "Logo" } } as const;
type Picture = keyof typeof PICTURES;

/** Decodes and checks a base64 picture, so a bad one is refused before anything is saved. */
export function checkPhoto(bucket: R2Bucket | undefined, b64: unknown, which: Picture = "photo") {
  const { word } = PICTURES[which];
  need(bucket, word + "s are off on this server");
  // Refuse an oversized photo by its length, before decoding all of it.
  need(String(b64).length <= Math.ceil(MAX_PHOTO * 4 / 3) + 100, word + " must be up to 2 MB");
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(String(b64).replace(/^data:[^,]*,/, "")), (c) => c.charCodeAt(0)); } catch { throw new UserError(word + " must be base64 encoded"); }
  need(bytes.byteLength > 0 && bytes.byteLength <= MAX_PHOTO, word + " must be up to 2 MB");
  const type = sniffImage(bytes);
  // Some mail apps don't show WebP, and the logo goes in emails.
  if (which === "logo") need(type && type !== "image/webp", "Logo must be a PNG or JPEG image");
  need(type, "Photo must be a JPEG, PNG or WebP image");
  return bytes;
}

/** Stores a picture checked by checkPhoto and drops the old one. */
export async function setPhoto(db: D1Database, bucket: R2Bucket, user: User, bytes: Uint8Array, which: Picture = "photo") {
  const { column, folder } = PICTURES[which], old = user[column] ?? null;
  const type = sniffImage(bytes)!;
  const key = `${folder}${user.id}/${crypto.randomUUID()}`;
  await bucket.put(key, bytes, { httpMetadata: { contentType: type, cacheControl: "public, max-age=31536000, immutable" } });
  // Two uploads at once: the one that isn't kept takes its file with it.
  const kept = await db.prepare(`UPDATE users SET ${column} = ? WHERE id = ? AND ${column} IS ?`).bind(key, user.id, old).run();
  if (kept.meta.changes !== 1) {
    await bucket.delete(key);
    throw new UserError(`Your ${which} was changed at the same time. Try again.`, 409);
  }
  if (old) await bucket.delete(old);
  return profileOf({ ...user, [column]: key });
}

export async function removePhoto(db: D1Database, bucket: R2Bucket | undefined, user: User, which: Picture = "photo") {
  const { column, folder } = PICTURES[which];
  await db.prepare(`UPDATE users SET ${column} = NULL WHERE id = ?`).bind(user.id).run();
  // Everything under the owner's prefix, so nothing an earlier version left behind stays.
  for (let more = Boolean(bucket); more;) {
    const l = await bucket!.list({ prefix: `${folder}${user.id}/` });
    if (l.objects.length) await bucket!.delete(l.objects.map((o) => o.key));
    more = l.truncated;
  }
  return profileOf({ ...user, [column]: null });
}
