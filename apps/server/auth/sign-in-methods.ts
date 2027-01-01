// Settings: the owner's ways to sign in.
import { type Env, type User, UserError } from "../bookings/booking.ts";
import { emailOn } from "../mail/email.ts";
import { telemetryOn } from "../telemetry/telemetry.ts";
import { methods, checkEmail, checkNewPassword, addIdentity, throttle } from "./signin-shared.ts";
import { hashPassword, passwordMatches } from "./passwords.ts";
import { sendMagicLink } from "./email-links.ts";

/* Settings: the owner's ways to sign in. */

/** Adding or removing a way in, or a first password, needs a recent sign-in, so a copied session can't keep the account. */
export const again = () => new UserError("Sign in again to change how you sign in.", 403);

export async function signInMethods(env: Env, user: User) {
  const ids = (await env.DB.prepare("SELECT provider, subject, email, email_verified, created_at FROM identities WHERE user_id = ? ORDER BY created_at")
    .bind(user.id).all<{ provider: string; subject: string; email: string; email_verified: number; created_at: number }>()).results;
  const keys = (await env.DB.prepare("SELECT id, name, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY created_at")
    .bind(user.id).all<{ id: string; name: string; created_at: number; last_used_at: number | null }>()).results;
  return {
    methods: [
      ...ids.map((i) => ({ id: `${i.provider}:${i.subject}`, kind: i.provider, email: i.email, verified: Boolean(i.email_verified), created_at: i.created_at })),
      ...keys.map((k) => ({ id: "passkey:" + k.id, kind: "passkey", name: k.name, created_at: k.created_at, last_used_at: k.last_used_at })),
    ],
    available: methods(env),
    // Product-update emails: whether this owner said yes, and whether this server reports at all.
    updates: Boolean(await env.DB.prepare("SELECT 1 FROM update_emails WHERE user_id = ? AND withdrawn_at IS NULL").bind(user.id).first()),
    telemetry: telemetryOn(env),
  };
}

/** Removes one way in, never the last one that still works. */
export async function removeMethod(env: Env, user: User, id: unknown) {
  const { methods: all } = await signInMethods(env, user);
  const target = all.find((m) => m.id === id);
  if (!target) throw new UserError("No such sign-in method", 404);
  // A magic link only works while this server sends email.
  const works = all.filter((m) => m.id !== target.id && (m.kind !== "email" || emailOn(env)));
  if (!works.length) throw new UserError("Keep at least one way to sign in. Add another first.", 409);
  const [kind, ...rest] = target.id.split(":"), subject = rest.join(":");
  if (kind === "passkey") await env.DB.prepare("DELETE FROM passkeys WHERE id = ? AND user_id = ?").bind(subject, user.id).run();
  else await env.DB.batch([
    env.DB.prepare("DELETE FROM identities WHERE provider = ? AND subject = ? AND user_id = ?").bind(kind, subject, user.id),
    ...(kind === "password" ? [env.DB.prepare("DELETE FROM passwords WHERE user_id = ?").bind(user.id)] : []),
    ...(kind === "password" ? [] : [env.DB.prepare("INSERT OR REPLACE INTO unlinked_identities (provider, subject, user_id) VALUES (?, ?, ?)").bind(kind, subject, user.id)]),
  ]);
  return { removed: true };
}

/**
 * Sets or changes the password. Changing needs the current one. A new one signs in with an email this account has
 * proven, and takes that email from any unproven password account that claimed it.
 */
export async function setPassword(env: Env, ip: string, user: User, body: Record<string, unknown>, fresh: boolean) {
  const password = checkNewPassword(body.password);
  const cur = await env.DB.prepare(`SELECT i.subject, p.hash FROM identities i JOIN passwords p ON p.user_id = i.user_id
    WHERE i.provider = 'password' AND i.user_id = ?`).bind(user.id).first<{ subject: string; hash: string }>();
  if (cur) {
    await throttle(env, "change", ip, user.id, 20, 10, 15);
    if (!(await passwordMatches(typeof body.current === "string" ? body.current.slice(0, 200) : "", cur.hash))) throw new UserError("Your current password isn't right.");
    await env.DB.prepare("UPDATE passwords SET hash = ?, updated_at = ? WHERE user_id = ?").bind(await hashPassword(password), Date.now(), user.id).run();
    return { changed: true };
  }
  if (!fresh) throw again();
  const email = body.email === undefined ? null : checkEmail(body.email);
  const proven = await env.DB.prepare(`SELECT email FROM identities WHERE user_id = ? AND email_verified = 1 AND (?2 IS NULL OR email = ?2) ORDER BY created_at LIMIT 1`)
    .bind(user.id, email).first<{ email: string }>();
  if (!proven) throw new UserError("Use an email you've signed in with, such as through Google or a link.");
  const squatter = await env.DB.prepare("SELECT user_id FROM identities WHERE provider = 'password' AND subject = ? AND email_verified = 0 AND setup = 0").bind(proven.email).first<{ user_id: string }>();
  await env.DB.batch([
    ...(squatter ? [env.DB.prepare("DELETE FROM identities WHERE provider = 'password' AND subject = ? AND setup = 0").bind(proven.email), env.DB.prepare("DELETE FROM passwords WHERE user_id = ?").bind(squatter.user_id)] : []),
    addIdentity(env, "password", proven.email, user.id, proven.email, true),
    env.DB.prepare("INSERT OR REPLACE INTO passwords (user_id, hash, updated_at) VALUES (?, ?, ?)").bind(user.id, await hashPassword(password), Date.now()),
  ]);
  const set = await env.DB.prepare("SELECT 1 FROM identities WHERE provider = 'password' AND subject = ? AND user_id = ?").bind(proven.email, user.id).first();
  if (!set) throw new UserError("Another account already has a password for that email.", 409);
  return { set: true, email: proven.email };
}

/** Sends a link that proves the email of this account's password, so other methods with that email can join it. */
export async function confirmEmail(req: Request, env: Env, ip: string, user: User) {
  const pw = await env.DB.prepare("SELECT subject FROM identities WHERE provider = 'password' AND user_id = ? AND email_verified = 0").bind(user.id).first<{ subject: string }>();
  if (!pw) throw new UserError("There's no unconfirmed email on this account.");
  return sendMagicLink(req, env, ip, pw.subject, null, { userId: user.id });
}
