// Sign-in on a self-hosted server: real accounts, several owners, each with their own data.
// Every method shows only when it's configured; email and password always work. The hosted version uses its account service instead.
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { Env, User } from "../bookings/booking.ts";
import { UserError, hashToken, overLimit } from "../bookings/booking.ts";
import { b64url, challengeOf, COOKIE, desktopCode, freeHandle, randomToken, readCookie, same, secure, sessionCookie, SESSION_DAYS, startSession, STATE } from "./auth.ts";
import { checkHandle, userByHandle } from "../account/profile.ts";
import { emailOn, resend, signup } from "../mail/email.ts";
import { esc } from "../pages/theme.ts";
import * as G from "../calendar/google.ts";
import { setUpdates, telemetryOn } from "../telemetry/telemetry.ts";

const enc = new TextEncoder();
const MINUTE = 60_000;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const MAGIC_COOKIE = "magic_browser";
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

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
const SET_UP = "SELECT 1 FROM identities UNION ALL SELECT 1 FROM passkeys";
export const needsSetup = async (env: Env) => !(await env.DB.prepare(SET_UP + " LIMIT 1").first());

function checkEmail(input: unknown) {
  const e = String(input ?? "").trim().toLowerCase();
  if (!EMAIL.test(e)) throw new UserError("Enter a valid email address");
  return e;
}

function checkNewPassword(input: unknown) {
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
function mayCreate(env: Env, email: string, verified: boolean) {
  if (signupOpen(env)) return true;
  const list = (env.ALLOWED_EMAILS ?? "").toLowerCase().split(/[\s,]+/).filter(Boolean);
  return list.some((a) => a === email || (verified && a.startsWith("@") && email.endsWith(a)));
}

const refused = (email: string) => new UserError(`${email} has no account here, and this server doesn't make new ones for it. Ask whoever runs it to add you.`);

/** The account a proven email already reaches, if any. An unproven password account never counts. */
const verifiedOwnerOf = (env: Env, email: string) =>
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

async function newOwner(env: Env, name: string, email: string, handle?: string): Promise<User> {
  const n = (name || email.split("@")[0]).slice(0, 100);
  let h: string;
  try { h = checkHandle(handle ?? ""); } catch { h = await freeHandle(env.DB, n); }
  const id = "u_" + crypto.randomUUID();
  await env.DB.prepare("INSERT INTO users (id, handle, name, email, timezone) VALUES (?, ?, ?, ?, 'UTC') ON CONFLICT DO NOTHING").bind(id, h, n, email).run();
  const made = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<User>();
  if (!made) throw new UserError("Sign-in didn't finish. Try again."); // lost a race for the handle
  return made;
}

const addIdentity = (env: Env, provider: string, subject: string, userId: string, email: string, verified: boolean) =>
  env.DB.prepare("INSERT INTO identities (provider, subject, user_id, email, email_verified, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(provider, subject, userId, email, verified ? 1 : 0, Date.now());

// `weak`: the provider doesn't vouch that the person still holds the email (a trusted company login, or Google for a
// domain it doesn't host). It may make an account, never join one.
type Proof = { provider: "google" | "github" | "oidc" | "cloudflare" | "email"; subject: string; email: string; name?: string; weak?: boolean };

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
async function linkIdentity(env: Env, userId: string, p: Proof) {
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

async function putState(env: Env, kind: string, key: string, data: Record<string, unknown>, minutes: number, userId: string | null = null) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM auth_states WHERE expires_at < ?").bind(Date.now()),
    env.DB.prepare("INSERT INTO auth_states (id_hash, kind, user_id, data, expires_at) VALUES (?, ?, ?, ?, ?)")
      .bind(await hashToken(key), kind, userId, JSON.stringify(data), Date.now() + minutes * MINUTE),
  ]);
}

async function takeState(env: Env, kind: string, key: string) {
  if (!key) return null;
  const row = await env.DB.prepare("DELETE FROM auth_states WHERE id_hash = ? AND kind = ? RETURNING user_id, data, expires_at")
    .bind(await hashToken(key), kind).first<{ user_id: string | null; data: string; expires_at: number }>();
  return row && row.expires_at > Date.now() ? { user_id: row.user_id, data: JSON.parse(row.data) as Record<string, any> } : null;
}

/* Passwords: PBKDF2-SHA256 through WebCrypto. 100,000 rounds is the most Workers allow. */

const ROUNDS = 100_000;
// Checked against when there's no such account, so a wrong email takes as long as a wrong password.
const DUMMY = `pbkdf2-sha256$${ROUNDS}$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;

async function pbkdf2(password: string, salt: Uint8Array, rounds: number) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, key, 256));
}

export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2-sha256$${ROUNDS}$${b64url(salt)}$${b64url(await pbkdf2(password, salt, ROUNDS))}`;
}

async function passwordMatches(password: string, stored: string) {
  const [kind, rounds, salt, hash] = stored.split("$");
  if (kind !== "pbkdf2-sha256" || !Number(rounds) || Number(rounds) > ROUNDS) return false;
  return same(b64url(await pbkdf2(password, fromB64url(salt), Number(rounds))), hash);
}

/** Counts a try against the address and the email both, so neither many emails from one place nor one email from many gets far. */
async function throttle(env: Env, kind: string, ip: string, email: string, perIp: number, perEmail: number, minutes: number) {
  const [a, b] = await Promise.all([overLimit(env.DB, `${kind}:${ip}`, perIp, minutes), overLimit(env.DB, `${kind}:${await hashToken(email)}`, perEmail, minutes)]);
  if (a || b) throw new UserError("Too many tries. Wait a few minutes and try again.", 429);
}

const DEVICE_COOKIE = "known_device", DEVICE_DAYS = 90;

export async function passwordSignIn(req: Request, env: Env, ip: string, emailIn: unknown, passwordIn: unknown): Promise<{ userId: string; device?: string }> {
  const email = String(emailIn ?? "").trim().toLowerCase();
  const password = typeof passwordIn === "string" ? passwordIn.slice(0, 200) : "";
  // Per address, per email from that address, and a higher ceiling per email from anywhere. A browser that signed in to
  // this email before skips the ceiling, so guesses from many places can't lock the owner out of their own browser.
  const device = readCookie(req, DEVICE_COOKIE) ?? "";
  const known = device && (await env.DB.prepare("SELECT data FROM auth_states WHERE id_hash = ? AND kind = 'device' AND expires_at > ?").bind(await hashToken(device), Date.now()).first<{ data: string }>());
  const row = await env.DB.prepare(`SELECT p.user_id, p.hash, p.updated_at FROM identities i JOIN passwords p ON p.user_id = i.user_id
    WHERE i.provider = 'password' AND i.subject = ?`).bind(email).first<{ user_id: string; hash: string; updated_at: number }>();
  // Tied to the password it signed in with, so a changed or removed password ends what an old cookie skips.
  const knownHere = Boolean(known && row && JSON.parse(known.data).email === email && JSON.parse(known.data).pw === row.updated_at);
  const id = await hashToken(email), mine = [`password:${id}:${ip}`, `password:${id}`];
  const over = await Promise.all([overLimit(env.DB, `password:${ip}`, 20, 15), overLimit(env.DB, mine[0], 10, 15), knownHere ? false : overLimit(env.DB, mine[1], 100, 15)]);
  if (over.some(Boolean)) throw new UserError("Too many tries. Wait a few minutes and try again.", 429);
  const ok = await passwordMatches(password, row?.hash ?? DUMMY);
  if (!row || !ok) throw new UserError("That email and password don't match.");
  await env.DB.prepare("UPDATE rate_limits SET n = n - 1 WHERE key IN (?, ?)").bind(...mine).run();
  if (knownHere) return { userId: row.user_id };
  const token = randomToken();
  await putState(env, "device", token, { email, pw: row.updated_at }, DEVICE_DAYS * 24 * 60, row.user_id);
  return { userId: row.user_id, device: `${DEVICE_COOKIE}=${token}; Path=/auth/password; HttpOnly; SameSite=Strict; Max-Age=${DEVICE_DAYS * 86_400}${secure(req)}` };
}

/**
 * A new account with a password. Where this server sends email, the account is made only once the link in it is
 * opened, which proves the address. Without email, only an address listed one by one in ALLOWED_EMAILS may sign up,
 * and it stays unproven: it never joins or blocks an account that proved the same email.
 */
export async function passwordSignUp(req: Request, env: Env, ip: string, body: Record<string, unknown>, desktop: string | null): Promise<{ userId?: string; cookie?: string }> {
  const email = checkEmail(body.email), password = checkNewPassword(body.password);
  if (await needsSetup(env)) throw new UserError("This server isn't set up yet. Whoever runs it sets it up first.");
  // Before the password hash, so going over the limit costs no work.
  if (await overLimit(env.DB, "signup:" + ip, 10, 15)) throw new UserError("Too many tries. Wait a few minutes and try again.", 429);
  if (emailOn(env)) return { cookie: await sendMagicLink(req, env, ip, email, desktop, { password: await hashPassword(password), name: String(body.name ?? "").slice(0, 100), updates: body.updates === true }) };
  // One answer for "not listed" and "taken", so the form doesn't show who is on the list or has an account.
  if (!mayCreate(env, email, false) || (await env.DB.prepare("SELECT 1 FROM identities WHERE email = ? AND (email_verified = 1 OR provider = 'password')").bind(email).first()))
    throw new UserError("You can't make an account with that email here. If you have one, sign in. Otherwise ask whoever runs this server.");
  const user = await newOwner(env, String(body.name ?? ""), email);
  await env.DB.batch([
    addIdentity(env, "password", email, user.id, email, false),
    env.DB.prepare("INSERT INTO passwords (user_id, hash, updated_at) VALUES (?, ?, ?)").bind(user.id, await hashPassword(password), Date.now()),
  ]);
  if (body.updates === true) await setUpdates(env, user.id, email, true);
  return { userId: user.id };
}

/**
 * First run: the setup code (OWNER_TOKEN) makes the first account, once. A local server needs no code. It takes over the owner from before sign-in
 * methods existed, so their data stays. Its email stays unproven until a link or a provider added in Settings proves it,
 * so a mistyped address never hands this account to whoever really owns it.
 */
export async function setUp(env: Env, ip: string, body: Record<string, unknown>): Promise<string> {
  if (!(await needsSetup(env))) throw new UserError("This server is already set up. Sign in instead.", 409);
  if (await overLimit(env.DB, "setup:" + ip, 5, 15)) throw new UserError("Too many tries. Wait a few minutes and try again.", 429);
  if (!setupOpen(env) && (!env.OWNER_TOKEN || !same(String(body.code ?? "").trim(), env.OWNER_TOKEN))) throw new UserError("That setup code didn't work. It's OWNER_TOKEN in the server's settings.");
  const email = checkEmail(body.email), hash = await hashPassword(checkNewPassword(body.password));
  let user = (await userByHandle(env.DB, env.OWNER_HANDLE ?? "")) ?? (await env.DB.prepare("SELECT * FROM users ORDER BY rowid LIMIT 1").first<User>());
  if (!user) user = await newOwner(env, String(body.name ?? ""), email, env.OWNER_HANDLE);
  else if (!user.email) await env.DB.prepare("UPDATE users SET email = ? WHERE id = ?").bind(email, user.id).run();
  // Only while there's still no identity, so two setups at once can't both win.
  const r = await env.DB.prepare(`INSERT INTO identities (provider, subject, user_id, email, email_verified, created_at, setup)
    SELECT 'password', ?1, ?2, ?1, 0, ?3, 1 WHERE NOT EXISTS (${SET_UP})`).bind(email, user.id, Date.now()).run();
  if (!r.meta.changes) throw new UserError("This server is already set up. Sign in instead.", 409);
  await env.DB.prepare("INSERT OR REPLACE INTO passwords (user_id, hash, updated_at) VALUES (?, ?, ?)").bind(user.id, hash, Date.now()).run();
  if (body.updates === true) await setUpdates(env, user.id, email, true);
  return user.id;
}

/* Magic links: single-use, 15 minutes, stored as a hash, and good only in the browser that asked for them. */

/** Sends after the answer, so how long the form takes doesn't tell whether the address has an account. */
const send = (env: Env, job: Promise<unknown>) => {
  const done = job.catch((e) => console.error(e));
  if (env.waitUntil) env.waitUntil(done);
}

/**
 * Emails a sign-in link when the address has an account or may make one, and answers the same either way, so the
 * form doesn't tell who has an account. Returns the cookie that ties the link to this browser.
 */
export async function sendMagicLink(req: Request, env: Env, ip: string, emailIn: unknown, desktop: string | null,
  extra: { password?: string; name?: string; userId?: string; updates?: boolean } = {}): Promise<string> {
  if (!emailOn(env)) throw new UserError("This server doesn't send email.", 404);
  const email = checkEmail(emailIn), id = await hashToken(email);
  // Per address, per email from that address, and a higher ceiling per email from anywhere, so a stranger's requests
  // can't use up the owner's own. A signed-in owner confirming their email counts on their account instead.
  const limits: [string, number][] = extra.userId ? [[`confirm:${extra.userId}`, 5]] : [[`magic:${ip}`, 10], [`magic:${id}:${ip}`, 3], [`magic:${id}`, 20]];
  if ((await Promise.all(limits.map(([k, n]) => overLimit(env.DB, k, n, 15)))).some(Boolean)) throw new UserError("Too many tries. Wait a few minutes and try again.", 429);
  if (await needsSetup(env)) throw new UserError("This server isn't set up yet. Whoever runs it sets it up first.");
  const browser = readCookie(req, MAGIC_COOKIE) || randomToken();
  const known = Boolean(extra.userId) || Boolean(await verifiedOwnerOf(env, email));
  // Addresses with no account share a ceiling. The answer is the same either way, so it doesn't show who has an account.
  const sends = (known || (mayCreate(env, email, true) && !(await overLimit(env.DB, "magic:all", 60, 60)))) && (extra.userId || !(await emailLinksOff(env, email)));
  if (sends) send(env, (async () => {
    const token = randomToken();
    await putState(env, "magic", token, { email, desktop, browser: await hashToken(browser), password: extra.password ?? null, name: extra.name ?? "", updates: extra.updates ?? false }, 15, extra.userId ?? null);
    // APP_URL, where set, so a server reached directly (locally, in Docker) can't be made to mail a link to another host.
    const link = `${(env.APP_URL || new URL(req.url).origin).replace(/\/+$/, "")}/auth/magic?t=${token}`;
    const what = extra.userId ? "confirm your email" : "sign in";
    await resend(env)({
      to: email, subject: `Your link to ${what} to ${env.APP_NAME}`,
      text: `Open this link to ${what} to ${env.APP_NAME}. It works once, for 15 minutes, in the browser you asked from.\n\n${link}\n\nDidn't ask for it? Ignore this email.`,
      html: `<p>Open this link to ${what} to ${esc(env.APP_NAME)}. It works once, for 15 minutes, in the browser you asked from.</p><p><a href="${esc(link)}">${esc(link)}</a></p><p>Didn't ask for it? Ignore this email.</p>`,
    }, "magic:" + (await hashToken(token)));
  })());
  return `${MAGIC_COOKIE}=${browser}; Path=/auth; HttpOnly; SameSite=Strict; Max-Age=900${secure(req)}`;
}

/** Email links the owner removed in Settings: none are sent or opened for that address. */
const emailLinksOff = (env: Env, email: string) => env.DB.prepare("SELECT 1 FROM unlinked_identities WHERE provider = 'email' AND subject = ?").bind(email).first();

/** Opens a magic link: signs in, makes the account it was for, or confirms the email of the account that asked. */
export async function redeemMagicLink(req: Request, env: Env, token: string): Promise<{ userId: string; desktop: string | null }> {
  // Checks the browser before using the link up, so a scanner or another device that opens it doesn't spend it.
  const peek = token ? await env.DB.prepare("SELECT data FROM auth_states WHERE id_hash = ? AND kind = 'magic'").bind(await hashToken(token)).first<{ data: string }>() : null;
  const browser = readCookie(req, MAGIC_COOKIE);
  if (peek && (!browser || !same(await hashToken(browser), JSON.parse(peek.data).browser))) throw new UserError("Open the link in the same browser you asked for it from.");
  const s = await takeState(env, "magic", token);
  if (!s) throw new UserError("That link has expired or was already used. Ask for a new one.");
  const email = s.data.email as string, desktop = (s.data.desktop as string | null) ?? null;
  if (s.user_id) {
    const other = await verifiedOwnerOf(env, email);
    if (other && other.id !== s.user_id) throw new UserError("Another account already uses that email.", 409);
    await env.DB.prepare("UPDATE identities SET email_verified = 1 WHERE user_id = ? AND provider = 'password' AND subject = ?").bind(s.user_id, email).run();
    return { userId: s.user_id, desktop };
  }
  if (await emailLinksOff(env, email)) throw new UserError("Email links are turned off for this account. Sign in another way.");
  const existing = await verifiedOwnerOf(env, email);
  const user = existing ?? (await ownerForIdentity(env, { provider: "email", subject: email, email, name: s.data.name }));
  await addIdentity(env, "email", email, user.id, email, true).run();
  // A sign-up's password is set on the account it made; a link never changes an existing account's password.
  if (!existing && s.data.password) {
    // The link proved the email, so an unproven password account that claimed it lets go, as when setting a password.
    const squatter = await env.DB.prepare("SELECT user_id FROM identities WHERE provider = 'password' AND subject = ? AND email_verified = 0 AND setup = 0 AND user_id != ?").bind(email, user.id).first<{ user_id: string }>();
    await env.DB.batch([
      ...(squatter ? [env.DB.prepare("DELETE FROM identities WHERE provider = 'password' AND subject = ? AND setup = 0").bind(email), env.DB.prepare("DELETE FROM passwords WHERE user_id = ?").bind(squatter.user_id)] : []),
      addIdentity(env, "password", email, user.id, email, true),
      env.DB.prepare("INSERT OR IGNORE INTO passwords (user_id, hash, updated_at) VALUES (?, ?, ?)").bind(user.id, s.data.password, Date.now()),
    ]);
    if (s.data.updates === true) await setUpdates(env, user.id, email, true);
  }
  return { userId: user.id, desktop };
}

/* Google, GitHub and a company's own OpenID Connect provider: a code flow with state, PKCE and, where there's an ID token, a nonce. */

type OAuth = { auth: string; token: string; id: string; secret: string; scope: string; person(t: Record<string, any>, nonce: string): Promise<Proof> };

const unproven = (who: string) => new UserError(`Your ${who} email isn't verified. Verify it there, then try again.`);
const getJson = async (url: string, init?: RequestInit) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000), ...init });
  if (!res.ok) throw new UserError("Sign-in didn't finish. Try again.");
  return res.json() as Promise<any>;
};

/** The company provider's published settings, read once in a while. Its issuer must be the one configured. */
let discovered: { at: number; issuer: string; doc: Record<string, any> } | null = null;
async function discover(env: Env) {
  const issuer = env.OIDC_ISSUER!.replace(/\/+$/, "");
  if (discovered && discovered.issuer === issuer && Date.now() - discovered.at < 60 * MINUTE) return discovered.doc;
  const doc = await getJson(issuer + "/.well-known/openid-configuration");
  if (String(doc.issuer).replace(/\/+$/, "") !== issuer || !doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri) throw new UserError("The company sign-in isn't set up right.");
  discovered = { at: Date.now(), issuer, doc };
  return doc;
}

async function provider(env: Env, name: string): Promise<OAuth | null> {
  const m = methods(env);
  if (name === "google" && m.google) return {
    auth: G.authUrl(env), token: G.tokenUrl(env), id: env.GOOGLE_CLIENT_ID!, secret: env.GOOGLE_CLIENT_SECRET!, scope: "openid email profile",
    async person(t) {
      const u = await getJson(G.apiUrl(env) + "/oauth2/v3/userinfo", { headers: { authorization: "Bearer " + t.access_token } });
      if (u.email_verified !== true && u.email_verified !== "true") throw unproven("Google");
      // Google vouches for an address at another domain only when it hosts that domain (hd). Otherwise the person may
      // have lost that mailbox since, so it never joins an account or matches a domain entry.
      const email = String(u.email ?? "").toLowerCase(), domain = email.split("@")[1];
      const weak = !["gmail.com", "googlemail.com"].includes(domain) && u.hd !== domain;
      return { provider: "google", subject: String(u.sub ?? ""), email, name: u.name, weak };
    },
  };
  if (name === "github" && m.github) return {
    auth: "https://github.com/login/oauth/authorize", token: "https://github.com/login/oauth/access_token",
    id: env.GITHUB_CLIENT_ID!, secret: env.GITHUB_CLIENT_SECRET!, scope: "read:user user:email",
    async person(t) {
      const headers = { authorization: "Bearer " + t.access_token, accept: "application/vnd.github+json", "user-agent": env.APP_NAME };
      const [u, emails] = await Promise.all([getJson("https://api.github.com/user", { headers }), getJson("https://api.github.com/user/emails", { headers })]);
      const primary = Array.isArray(emails) ? emails.find((e: any) => e.primary) : null;
      if (!primary?.verified) throw unproven("GitHub");
      return { provider: "github", subject: String(u.id ?? ""), email: String(primary.email), name: u.name || u.login };
    },
  };
  if (name === "oidc" && m.company) {
    const doc = await discover(env);
    return {
      auth: doc.authorization_endpoint, token: doc.token_endpoint, id: env.OIDC_CLIENT_ID!, secret: env.OIDC_CLIENT_SECRET!, scope: "openid email profile",
      async person(t, nonce) {
        const c = await verifyJwt(String(t.id_token ?? ""), doc.jwks_uri, doc.issuer, env.OIDC_CLIENT_ID!);
        if (Array.isArray(c.aud) && c.aud.length > 1 && c.azp !== env.OIDC_CLIENT_ID) throw new UserError("Sign-in didn't finish. Try again.");
        if (typeof c.nonce !== "string" || !same(c.nonce, nonce)) throw new UserError("Sign-in didn't finish. Start again in the same browser.");
        // Some company providers (Microsoft Entra ID, ADFS) never send email_verified; OIDC_TRUST_EMAIL says theirs is proven.
        // Entra ID's xms_edov says when the domain behind its email is unproven.
        const weak = c.email_verified === undefined && Boolean(env.OIDC_TRUST_EMAIL) && c.xms_edov !== false;
        if (c.email_verified !== true && !weak) throw unproven("company");
        // Scoped to the issuer, so pointing OIDC_ISSUER at another provider never matches its people to old accounts.
        return { provider: "oidc", subject: c.sub ? `${doc.issuer}|${c.sub}` : "", email: String(c.email ?? ""), name: c.name, weak };
      },
    };
  }
  return null;
}

/** Where a provider's sign-in starts, with the cookie that ties its answer to this browser. */
/** With `linkTo`, a signed-in owner adds this provider in Settings instead of signing in. */
export async function startOAuth(req: Request, env: Env, name: string, desktop: string | null, linkTo: string | null = null) {
  const p = await provider(env, name);
  if (!p) throw new UserError("That sign-in isn't set up on this server.", 404);
  const state = randomToken(), verifier = randomToken(), nonce = randomToken();
  // A link remembers the session that asked, so it can't finish once that session has ended.
  const session = linkTo ? await hashToken(readCookie(req, COOKIE) ?? "") : null;
  await putState(env, "oauth", state, { provider: name, verifier, nonce, desktop: linkTo ? null : desktop, session }, 10, linkTo);
  const to = new URL(p.auth);
  const q = { client_id: p.id, redirect_uri: `${new URL(req.url).origin}/auth/${name}/callback`, response_type: "code", scope: p.scope, state,
    code_challenge: await challengeOf(verifier), code_challenge_method: "S256", ...(name === "github" ? {} : { nonce }), ...(name === "google" ? { prompt: "select_account" } : {}) };
  for (const [k, v] of Object.entries(q)) to.searchParams.set(k, v);
  return { to: to.toString(), cookie: `${STATE}=${state}; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=600${secure(req)}` };
}

/** A provider's callback: the state must be this browser's and one this server started; then the code is swapped for the person. */
export async function finishOAuth(req: Request, env: Env, name: string): Promise<{ userId: string; desktop: string | null; linked?: boolean }> {
  const url = new URL(req.url);
  const state = url.searchParams.get("state") ?? "", cookie = readCookie(req, STATE) ?? "";
  if (!cookie || !same(cookie, state)) throw new UserError("Sign-in didn't finish. Start again in the same browser.");
  const s = await takeState(env, "oauth", state);
  if (!s || s.data.provider !== name) throw new UserError("Sign-in didn't finish. Start again in the same browser.");
  try {
    return await finishWith(req, env, name, s);
  } catch (e) {
    // The sign-in page that shows the error keeps the desktop app's request, so trying again still finishes there.
    if (e instanceof UserError) Object.assign(e, { desktop: s.data.desktop ?? null });
    throw e;
  }
}

async function finishWith(req: Request, env: Env, name: string, s: { user_id: string | null; data: Record<string, any> }): Promise<{ userId: string; desktop: string | null; linked?: boolean }> {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  if (!code) throw new UserError("Sign-in was cancelled.");
  const p = await provider(env, name);
  if (!p) throw new UserError("That sign-in isn't set up on this server.", 404);
  const t = await getJson(p.token, {
    method: "POST", headers: { accept: "application/json" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: `${url.origin}/auth/${name}/callback`, client_id: p.id, client_secret: p.secret, code_verifier: s.data.verifier }),
  });
  if (!t?.access_token && !t?.id_token) throw new UserError("Sign-in didn't finish. Try again.");
  const proof = await p.person(t, s.data.nonce);
  if (!proof.subject || !EMAIL.test(proof.email)) throw new UserError("Sign-in didn't finish. Try again.");
  if (s.user_id) {
    const live = await env.DB.prepare("SELECT 1 FROM sessions WHERE id_hash = ? AND user_id = ? AND expires_at > ?").bind(s.data.session ?? "", s.user_id, Date.now()).first();
    if (!live) throw new UserError("You were signed out before that finished. Sign in, then add it again in Settings.");
    await linkIdentity(env, s.user_id, proof);
    return { userId: s.user_id, desktop: null, linked: true };
  }
  return { userId: (await ownerForIdentity(env, proof)).id, desktop: s.data.desktop ?? null };
}

/* Signed tokens from a company provider and Cloudflare Access, checked against the issuer's published keys. */

const keySets = new Map<string, { at: number; keys: JsonWebKey[] }>();
async function publicKeys(url: string, fresh: boolean) {
  const hit = keySets.get(url);
  // A token with an unknown key reads the keys again at most once a minute, so forged tokens can't make every request fetch.
  if (hit && (!fresh || Date.now() - hit.at < MINUTE) && Date.now() - hit.at < 10 * MINUTE) return hit.keys;
  const keys = ((await getJson(url)).keys ?? []) as JsonWebKey[];
  keySets.set(url, { at: Date.now(), keys });
  return keys;
}

const ALGS: Record<string, { kty: string; imp: Parameters<typeof crypto.subtle.importKey>[2]; sig: Parameters<typeof crypto.subtle.verify>[0] }> = {
  RS256: { kty: "RSA", imp: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, sig: "RSASSA-PKCS1-v1_5" },
  ES256: { kty: "EC", imp: { name: "ECDSA", namedCurve: "P-256" }, sig: { name: "ECDSA", hash: "SHA-256" } },
};

/** A JWT's claims once its signature, issuer, audience and time check out; else it throws. */
export async function verifyJwt(token: string, jwksUrl: string, iss: string, aud: string): Promise<Record<string, any>> {
  const bad = new UserError("Sign-in didn't finish. Try again.");
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) throw bad;
  let header: any, claims: any, sig: Uint8Array;
  try { header = JSON.parse(new TextDecoder().decode(fromB64url(h))); claims = JSON.parse(new TextDecoder().decode(fromB64url(p))); sig = fromB64url(s); } catch { throw bad; }
  const alg = ALGS[header?.alg];
  if (!alg) throw bad;
  const pick = (keys: JsonWebKey[]) => keys.filter((k: any) => k.kty === alg.kty && (!header.kid || k.kid === header.kid));
  let keys = pick(await publicKeys(jwksUrl, false));
  if (!keys.length) keys = pick(await publicKeys(jwksUrl, true)); // keys were rotated since the last read
  let ok = false;
  for (const k of keys) {
    const jwk = alg.kty === "RSA" ? { kty: "RSA", n: k.n, e: k.e } : { kty: "EC", crv: k.crv, x: k.x, y: k.y };
    const key = await crypto.subtle.importKey("jwk", jwk, alg.imp, false, ["verify"]).catch(() => null);
    if (key && (await crypto.subtle.verify(alg.sig, key, sig, enc.encode(h + "." + p)))) { ok = true; break; }
  }
  const now = Date.now() / 1000;
  if (!ok || claims.iss !== iss || !(Array.isArray(claims.aud) ? claims.aud.includes(aud) : claims.aud === aud)) throw bad;
  if (typeof claims.exp !== "number" || claims.exp < now - 60 || (typeof claims.nbf === "number" && claims.nbf > now + 60)) throw bad;
  return claims;
}

/** The person Cloudflare Access let through, from its signed header. The plain email header alone is never trusted. */
async function cloudflareProof(req: Request, env: Env): Promise<Proof> {
  const jwt = req.headers.get("Cf-Access-Jwt-Assertion");
  if (!methods(env).cloudflare || !jwt) throw new UserError("Cloudflare Access didn't sign you in. Open this site through Access.");
  const team = "https://" + env.CF_ACCESS_TEAM_DOMAIN!.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const c = await verifyJwt(jwt, team + "/cdn-cgi/access/certs", team, env.CF_ACCESS_AUD!);
  if (!c.sub || typeof c.email !== "string" || !EMAIL.test(c.email)) throw new UserError("Cloudflare Access didn't give an email for this sign-in.");
  return { provider: "cloudflare", subject: `${team}|${c.sub}`, email: c.email };
}

export const cloudflareSignIn = async (req: Request, env: Env) => (await ownerForIdentity(env, await cloudflareProof(req, env))).id;
/** Adds the Access identity to a signed-in owner, so one removed in Settings can come back. */
export const cloudflareLink = async (req: Request, env: Env, userId: string) => linkIdentity(env, userId, await cloudflareProof(req, env));

/* Passkeys: added in Settings by a signed-in owner, then used on the sign-in page. Challenges are single-use, 5 minutes. */

const site = (req: Request) => { const u = new URL(req.url); return { origin: u.origin, rpID: u.hostname }; };

export async function passkeyOptions(req: Request, env: Env, user: User) {
  const keys = (await env.DB.prepare("SELECT id, transports FROM passkeys WHERE user_id = ?").bind(user.id).all<{ id: string; transports: string }>()).results;
  const opts = await generateRegistrationOptions({
    rpName: env.APP_NAME, rpID: site(req).rpID, userName: user.email || user.handle, userDisplayName: user.name, userID: enc.encode(user.id),
    attestationType: "none", excludeCredentials: keys.map((k) => ({ id: k.id, transports: JSON.parse(k.transports) })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  await putState(env, "passkey_add", opts.challenge, {}, 5, user.id);
  return opts;
}

export async function addPasskey(req: Request, env: Env, user: User, response: unknown, nameIn: unknown) {
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?").bind(user.id).first<{ n: number }>();
  if ((count?.n ?? 0) >= 20) throw new UserError("You have 20 passkeys. Remove one first.");
  const { origin, rpID } = site(req);
  const v = await verifyRegistrationResponse({
    response: response as any, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
    expectedChallenge: async (c) => (await takeState(env, "passkey_add", c))?.user_id === user.id,
  }).catch(() => null);
  if (!v?.verified) throw new UserError("That passkey wasn't added. Try again.");
  const { credential } = v.registrationInfo;
  const name = (typeof nameIn === "string" && nameIn.trim().slice(0, 60)) || "Passkey";
  const r = await env.DB.prepare("INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(credential.id, user.id, b64url(credential.publicKey), credential.counter, JSON.stringify(credential.transports ?? []), name, Date.now()).run();
  if (!r.meta.changes) throw new UserError("That passkey is already added.", 409);
  return { id: "passkey:" + credential.id, name };
}

export async function passkeySignInOptions(req: Request, env: Env, desktop: string | null) {
  const opts = await generateAuthenticationOptions({ rpID: site(req).rpID, userVerification: "required" });
  await putState(env, "passkey", opts.challenge, { desktop }, 5);
  return opts;
}

export async function passkeySignIn(req: Request, env: Env, response: any): Promise<{ userId: string; desktop: string | null }> {
  const fail = new UserError("That passkey didn't work. Try again or use another way.");
  const pk = await env.DB.prepare("SELECT * FROM passkeys WHERE id = ?").bind(String(response?.id ?? "")).first<{ id: string; user_id: string; public_key: string; counter: number; transports: string }>();
  if (!pk) throw fail;
  let desktop: string | null = null;
  const { origin, rpID } = site(req);
  // The library refuses a counter that didn't go up (unless the authenticator keeps none), which catches a copied key.
  const v = await verifyAuthenticationResponse({
    response, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
    credential: { id: pk.id, publicKey: fromB64url(pk.public_key), counter: pk.counter, transports: JSON.parse(pk.transports) },
    expectedChallenge: async (c) => { const s = await takeState(env, "passkey", c); desktop = s?.data.desktop ?? null; return Boolean(s); },
  }).catch(() => null);
  if (!v?.verified) throw fail;
  await env.DB.prepare("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?").bind(v.authenticationInfo.newCounter, Date.now(), pk.id).run();
  return { userId: pk.user_id, desktop };
}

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
