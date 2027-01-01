// Passwords, and first-run setup.
import { type Env, type User, UserError, hashToken, overLimit } from "../bookings/booking.ts";
import { b64url, randomToken, readCookie, same, secure } from "./auth.ts";
import { userByHandle } from "../account/profile.ts";
import { emailOn } from "../mail/email.ts";
import { setUpdates } from "../telemetry/telemetry.ts";
import { enc, fromB64url, SET_UP, needsSetup, checkEmail, checkNewPassword, setupOpen, mayCreate, newOwner, addIdentity, putState } from "./signin-shared.ts";
import { sendMagicLink } from "./email-links.ts";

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

export async function passwordMatches(password: string, stored: string) {
  const [kind, rounds, salt, hash] = stored.split("$");
  if (kind !== "pbkdf2-sha256" || !Number(rounds) || Number(rounds) > ROUNDS) return false;
  return same(b64url(await pbkdf2(password, fromB64url(salt), Number(rounds))), hash);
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
