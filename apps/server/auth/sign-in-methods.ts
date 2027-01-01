// Settings: the owner's ways to sign in.
import { type Env, type User, UserError } from "../bookings/booking.ts";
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
  // Keep a way in that this server still offers. A magic link needs it to send email.
  const on = methods(env);
  const kinds = JSON.stringify(Object.entries({ password: true, email: on.magic, google: on.google, github: on.github, oidc: on.company, cloudflare: on.cloudflare }).flatMap(([kind, offered]) => (offered ? [kind] : [])));
  // Asked inside the delete itself, so removals at the same moment each see what the other left.
  const another = `(EXISTS (SELECT 1 FROM identities WHERE user_id = ?1 AND provider IN (SELECT value FROM json_each(?2)) AND provider || ':' || subject != ?3)
    OR EXISTS (SELECT 1 FROM passkeys WHERE user_id = ?1 AND 'passkey:' || id != ?3))`;
  const [kind, ...rest] = target.id.split(":"), subject = rest.join(":");
  const [gone] = await env.DB.batch(kind === "passkey" ? [env.DB.prepare(`DELETE FROM passkeys WHERE user_id = ?1 AND id = ?4 AND ${another}`).bind(user.id, kinds, target.id, subject)] : [
    env.DB.prepare(`DELETE FROM identities WHERE user_id = ?1 AND provider = ?4 AND subject = ?5 AND ${another}`).bind(user.id, kinds, target.id, kind, subject),
    // What follows a removal happens only if the way in is really gone.
    kind === "password"
      ? env.DB.prepare("DELETE FROM passwords WHERE user_id = ?1 AND NOT EXISTS (SELECT 1 FROM identities WHERE provider = 'password' AND subject = ?2)").bind(user.id, subject)
      : env.DB.prepare("INSERT OR REPLACE INTO unlinked_identities (provider, subject, user_id) SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM identities WHERE provider = ?1 AND subject = ?2)").bind(kind, subject, user.id),
  ]);
  if (!gone!.meta.changes) throw new UserError("Keep at least one way to sign in. Add another first.", 409);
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
