// What the ways of signing in share: who may sign up, accounts and identities, single-use states and the try limit. It imports none of them.
import { type Env, type User, UserError, hashToken, overLimit } from "../bookings/booking.ts";
import { desktopCode, freeHandle, sessionCookie, SESSION_DAYS, startSession } from "./auth.ts";
import { checkHandle } from "../account/profile.ts";
import { emailOn, signup } from "../mail/email.ts";

export const enc = new TextEncoder();
export const MINUTE = 60_000;
export const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
export const MAGIC_COOKIE = "magic_browser";
export const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Which sign-in methods this server offers, for the sign-in page. A company login shows only as a small link. */
export const methods = (env: Env) => ({
  google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
  github: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
  password: true,
  passkey: true,
  magic: emailOn(env),
  company: env.OIDC_ISSUER && env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET ? env.OIDC_NAME || "Company sign-in" : null,
  cloudflare: Boolean(env.CF_ACCESS_TEAM_DOMAIN && env.CF_ACCESS_AUD),
});

/** A fresh server is set up once with its setup code before anyone can sign in. An owner with only passkeys counts. */
export const SET_UP = "SELECT 1 FROM identities UNION ALL SELECT 1 FROM passkeys";
export const needsSetup = async (env: Env) => !(await env.DB.prepare(SET_UP + " LIMIT 1").first());

export function checkEmail(input: unknown) {
  const e = String(input ?? "").trim().toLowerCase();
  if (!EMAIL.test(e)) throw new UserError("Enter a valid email address");
  return e;
}

export function checkNewPassword(input: unknown) {
  const p = typeof input === "string" ? input : "";
  if (p.length < 10 || p.length > 200) throw new UserError("Use a password of 10 to 200 characters");
  return p;
}

const LOOPBACK_HOST = /^(localhost|.+\.localhost|127(\.\d{1,3}){3}|\[::1\])$/;

/**
 * Whether this server runs on its operator's own machine, where anyone who reaches it may make an account. APP_URL must
 * say localhost: off Cloudflare's edge the caller sets the Host and CF-Connecting-IP headers, so a request alone proves
 * nothing. With a request, its own host must be loopback too: on the edge that is the real routed host, so a deployed
 * worker given a localhost APP_URL by mistake stays public. Without APP_URL a server is public.
 */
export function isLocal(env: Env, reqUrl?: string) {
  try {
    return Boolean(env.APP_URL) && LOOPBACK_HOST.test(new URL(env.APP_URL!).hostname) && (reqUrl === undefined || LOOPBACK_HOST.test(new URL(reqUrl).hostname));
  } catch { return false; }
}

/** First-run setup without the code: only on a local server that hasn't been told to keep to ALLOWED_EMAILS. */
export const setupOpen = (env: Env) => Boolean(env.local) && signup(env) !== "allowlist";

/** Anyone may sign up on a local server, only ALLOWED_EMAILS on a public one. SIGNUP=open or allowlist says otherwise. */
const signupOpen = (env: Env) => signup(env) === "open" || (signup(env) !== "allowlist" && Boolean(env.local));

/** Whether a new account may be made for this email. "@example.com" entries need the email proven, so nobody claims a colleague's address. */
export function mayCreate(env: Env, email: string, verified: boolean) {
  if (signupOpen(env)) return true;
  const list = (env.ALLOWED_EMAILS ?? "").toLowerCase().split(/[\s,]+/).filter(Boolean);
  return list.some((a) => a === email || (verified && a.startsWith("@") && email.endsWith(a)));
}

const refused = (email: string) => new UserError(`${email} has no account here, and this server doesn't make new ones for it. Ask whoever runs it to add you.`);

/** The account a proven email already reaches, if any. An unproven password account never counts. */
export const verifiedOwnerOf = (env: Env, email: string) =>
  env.DB.prepare(`SELECT u.* FROM identities i JOIN users u ON u.id = i.user_id WHERE i.email = ? AND i.email_verified = 1
    ORDER BY i.created_at LIMIT 1`).bind(email).first<User>();

/**
 * The setup account's claim on an email it hasn't proven yet. It holds that email: another account can't take it, and a
 * sign-in with it is refused with guidance instead of making a second, empty account beside the operator's.
 */
const setupClaim = (env: Env, email: string, exceptUser = "") =>
  env.DB.prepare("SELECT user_id FROM identities WHERE provider = 'password' AND subject = ? AND setup = 1 AND email_verified = 0 AND user_id != ?")
    .bind(email, exceptUser).first<{ user_id: string }>();
/** Whether an account other than this one has proven this email, or holds it as its setup email. */
const heldByOther = async (env: Env, email: string, userId: string) =>
  Boolean((await env.DB.prepare("SELECT 1 FROM identities WHERE email = ? AND email_verified = 1 AND user_id != ?").bind(email, userId).first()) || (await setupClaim(env, email, userId)));
// Without email this server can't send a confirm link, so the only way in is adding this sign-in from Settings.
const unconfirmed = (env: Env) => new UserError(emailOn(env)
  ? "An account here was made with this email and a password, and the email isn't confirmed yet. Sign in with the password, then confirm the email or add this sign-in under Settings, Sign-in methods."
  : "An account here was made with this email and a password. Sign in with the password, then add this sign-in under Settings, Sign-in methods, in a browser. That joins them into one account.", 409);

export async function newOwner(env: Env, name: string, email: string, handle?: string): Promise<User> {
  const n = (name || email.split("@")[0]).slice(0, 100);
  let h: string;
  try { h = checkHandle(handle ?? ""); } catch { h = await freeHandle(env.DB, n); }
  const id = "u_" + crypto.randomUUID();
  await env.DB.prepare("INSERT INTO users (id, handle, name, email, timezone) VALUES (?, ?, ?, ?, 'UTC') ON CONFLICT DO NOTHING").bind(id, h, n, email).run();
  const made = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<User>();
  if (!made) throw new UserError("Sign-in didn't finish. Try again."); // lost a race for the handle
  return made;
}

export const addIdentity = (env: Env, provider: string, subject: string, userId: string, email: string, verified: boolean) =>
  env.DB.prepare("INSERT INTO identities (provider, subject, user_id, email, email_verified, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(provider, subject, userId, email, verified ? 1 : 0, Date.now());

// `weak`: the provider doesn't vouch that the person still holds the email (a trusted company login, or Google for a
// domain it doesn't host). It may make an account, never join one.
export type Proof = { provider: "google" | "github" | "oidc" | "cloudflare" | "email"; subject: string; email: string; name?: string; weak?: boolean };

/**
 * The owner for an identity whose email the provider has proven: theirs, else the account that email already reaches
 * (so a second method joins the first), else a new account where this server allows one.
 */
export async function ownerForIdentity(env: Env, p: Proof): Promise<User> {
  if (await needsSetup(env)) throw new UserError("This server isn't set up yet. Whoever runs it sets it up first.");
  const email = p.email.trim().toLowerCase();
  const find = () => env.DB.prepare("SELECT u.* FROM identities i JOIN users u ON u.id = i.user_id WHERE i.provider = ? AND i.subject = ?").bind(p.provider, p.subject).first<User>();
  const own = await find();
  if (own) {
    // A provider can change the email it gives (a new GitHub primary). One another account holds isn't taken, as when linking.
    if (p.weak || !(await heldByOther(env, email, own.id)))
      await env.DB.prepare("UPDATE identities SET email = ?, email_verified = ? WHERE provider = ? AND subject = ?").bind(email, p.weak ? 0 : 1, p.provider, p.subject).run();
    return own;
  }
  // Removed in Settings: it doesn't come back by email, or whoever holds that provider account could still sign in.
  if (await env.DB.prepare("SELECT 1 FROM unlinked_identities WHERE provider = ? AND subject = ?").bind(p.provider, p.subject).first())
    throw new UserError("That sign-in was removed from its account here. Sign in another way, then add it again in Settings.");
  let user = await verifiedOwnerOf(env, email);
  if (user && p.weak) throw new UserError("An account here already uses this email. Sign in to it, then add this sign-in in Settings.", 409);
  if (!user) {
    if (await setupClaim(env, email)) throw unconfirmed(env);
    // Same rule for every method, Cloudflare Access too. A trusted company email may match a domain entry; an unproven Google one may not.
    if (!mayCreate(env, email, !p.weak || p.provider === "oidc")) throw refused(email);
    user = await newOwner(env, p.name ?? "", email);
  }
  await addIdentity(env, p.provider, p.subject, user.id, email, !p.weak).run();
  const linked = await find();
  if (!linked) throw new UserError("Sign-in didn't finish. Try again.");
  return linked;
}

/** Adds a provider account to a signed-in owner from Settings. It also proves this owner's password email when it's the same. */
export async function linkIdentity(env: Env, userId: string, p: Proof) {
  const email = p.email.trim().toLowerCase();
  const holder = await env.DB.prepare("SELECT user_id FROM identities WHERE provider = ? AND subject = ?").bind(p.provider, p.subject).first<{ user_id: string }>();
  if (holder && holder.user_id !== userId) throw new UserError("That account already signs in to another account here.", 409);
  if (await heldByOther(env, email, userId)) throw new UserError("Another account here already uses that email.", 409);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM unlinked_identities WHERE provider = ? AND subject = ?").bind(p.provider, p.subject),
    addIdentity(env, p.provider, p.subject, userId, email, !p.weak),
    ...(p.weak ? [] : [env.DB.prepare("UPDATE identities SET email_verified = 1 WHERE user_id = ? AND provider = 'password' AND subject = ?").bind(userId, email)]),
  ]);
}

/** Where a finished sign-in goes: the desktop app's loopback address, or the dashboard with a new session. */
export async function landing(req: Request, env: Env, userId: string, desktop: string | null): Promise<{ to: string; cookie?: string }> {
  if (desktop) return { to: await desktopCode(env, userId, desktop) };
  return { to: "/dashboard", cookie: sessionCookie(req, await startSession(env, userId), SESSION_DAYS * 86_400) };
}

/* Single-use steps, kept server-side under a hash: a provider's state, a passkey challenge, a magic link. */

export async function putState(env: Env, kind: string, key: string, data: Record<string, unknown>, minutes: number, userId: string | null = null) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM auth_states WHERE expires_at < ?").bind(Date.now()),
    env.DB.prepare("INSERT INTO auth_states (id_hash, kind, user_id, data, expires_at) VALUES (?, ?, ?, ?, ?)")
      .bind(await hashToken(key), kind, userId, JSON.stringify(data), Date.now() + minutes * MINUTE),
  ]);
}

export async function takeState(env: Env, kind: string, key: string) {
  if (!key) return null;
  const row = await env.DB.prepare("DELETE FROM auth_states WHERE id_hash = ? AND kind = ? RETURNING user_id, data, expires_at")
    .bind(await hashToken(key), kind).first<{ user_id: string | null; data: string; expires_at: number }>();
  return row && row.expires_at > Date.now() ? { user_id: row.user_id, data: JSON.parse(row.data) as Record<string, any> } : null;
}

/** Counts a try against the address and the email both, so neither many emails from one place nor one email from many gets far. */
export async function throttle(env: Env, kind: string, ip: string, email: string, perIp: number, perEmail: number, minutes: number) {
  const [a, b] = await Promise.all([overLimit(env.DB, `${kind}:${ip}`, perIp, minutes), overLimit(env.DB, `${kind}:${await hashToken(email)}`, perEmail, minutes)]);
  if (a || b) throw new UserError("Too many tries. Wait a few minutes and try again.", 429);
}
