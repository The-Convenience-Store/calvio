// Who's signed in. With ACCOUNT_URL set, owners sign in through the store's Platform (OAuth with PKCE, see platform.ts).
// Without it, a self-hosted server has its own accounts (see signin.ts).
// Either way each device gets its own session, and AI agents use MCP tokens made in Settings.
import type { Env, User } from "../bookings/booking.ts";
import { UserError, hashToken } from "../bookings/booking.ts";
import { checkHandle, handleHeld, userByHandle } from "../account/profile.ts";
import { inTime, personOf, tokenCall, verifyToken } from "../platform/platform.ts";
import { open, seal } from "../shared/seal.ts";

export const hosted = (env: Env) => Boolean(env.ACCOUNT_URL);

export const COOKIE = "owner_session";
export const STATE = "login_state";
const DAY = 86_400_000;
export const SESSION_DAYS = 30;
const enc = new TextEncoder();

/** Compares secrets without leaking where they differ. */
export function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const randomToken = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
export const challengeOf = async (verifier: string) => b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(verifier))));

export function readCookie(req: Request, name: string) {
  return req.headers.get("Cookie")?.match(new RegExp(`(?:^|; )${name}=([^;]*)`))?.[1] ?? null;
}

export const secure = (req: Request) => (new URL(req.url).protocol === "https:" ? "; Secure" : "");

/** The owner's session cookie. Without maxAge it ends with the browser, as the desktop app's does: its keychain keeps the session. */
export const sessionCookie = (req: Request, token: string, maxAge?: number) =>
  `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict${maxAge === undefined ? "" : `; Max-Age=${maxAge}`}${secure(req)}`;
export const clearSession = (req: Request) => sessionCookie(req, "", 0);

/** Owner from an MCP bearer token or a session cookie. */
export async function getOwner(req: Request, env: Env): Promise<User | null> {
  const bearer = req.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1];
  return bearer ? ownerFromBearer(bearer, env) : ownerFromSession(req, env);
}

/** Only a signed-in person, never an MCP token: for sessions and tokens themselves, so a token can't mint another. */
export async function ownerFromSession(req: Request, env: Env): Promise<User | null> {
  const token = readCookie(req, COOKIE);
  if (!token) return null;
  return env.DB.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ? AND s.expires_at > ?")
    .bind(await hashToken(token), Date.now()).first<User>();
}

async function ownerFromBearer(bearer: string, env: Env): Promise<User | null> {
  const hash = await hashToken(bearer);
  const user = await env.DB.prepare("SELECT u.*, t.name AS token_name FROM mcp_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND t.scope = 'full'").bind(hash).first<User>();
  if (user) await env.DB.prepare("UPDATE mcp_tokens SET last_used_at = ? WHERE token_hash = ?").bind(Date.now(), hash).run();
  return user;
}

/** Whose Zapier key this is. It works on /api/zapier alone, and an agent's token doesn't work there. */
export async function keyOwner(req: Request, env: Env) {
  const key = req.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!key) return null;
  const user = await env.DB.prepare("SELECT u.*, t.name AS token_name, t.id AS token_id FROM mcp_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND t.scope = 'zapier'").bind(await hashToken(key)).first<User & { token_id: string }>();
  if (user) await env.DB.prepare("UPDATE mcp_tokens SET last_used_at = ? WHERE id = ?").bind(Date.now(), user.token_id).run();
  return user;
}

/** The Platform sign-in a session came from, so a sign-out there ends it here. */
export type From = { sub: string; sid?: string; iat: number; refresh: string };

/** Starts a session on one device and returns its token. */
export async function startSession(env: Env, userId: string, from?: From) {
  const token = randomToken(), hash = await hashToken(token);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(Date.now()),
    env.DB.prepare("INSERT INTO sessions (id_hash, user_id, expires_at, platform_sid, platform_iat, platform_refresh) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(hash, userId, Date.now() + SESSION_DAYS * DAY, from?.sid ?? null, from?.iat ?? null, from?.refresh ?? null),
  ]);
  // Asked after saving: Platform records a sign-out before it tells us, so one that landed in between shows here.
  const said = from && await inTime(env.PLATFORM!.checkSession({ sub: from.sub, sid: from.sid, iat: from.iat }), 5_000).then((r) => (r.ok ? "ok" : "refused"), () => "no answer");
  if (said && said !== "ok") {
    console.error("sign-in failed at the session check,", said);
    await env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(hash).run();
    throw new UserError("Sign-in didn't finish. Try again.");
  }
  return token;
}

/** Ends this device's session, or with all, every session the owner has. MCP tokens stay until revoked. */
export async function endSession(req: Request, env: Env, all: boolean) {
  const token = readCookie(req, COOKIE);
  if (!token) return;
  const hash = await hashToken(token);
  const refresh = hosted(env) ? (await env.DB.prepare("SELECT platform_refresh AS r FROM sessions WHERE id_hash = ?").bind(hash).first<{ r: string | null }>())?.r : null;
  // Everywhere means every app, so Platform goes first: if it can't be reached, say so while they're still signed in.
  if (all && hosted(env) && (await env.DB.prepare("SELECT 1 FROM sessions WHERE id_hash = ?").bind(hash).first())) await env.PLATFORM!.signOutEverywhere(await accessToken(env, hash));
  await env.DB.prepare(all
    ? "DELETE FROM sessions WHERE user_id = (SELECT user_id FROM sessions WHERE id_hash = ?1)"
    : "DELETE FROM sessions WHERE id_hash = ?1").bind(hash).run();
  // One device: end its sign-in at Platform too. Platform being away doesn't keep anyone signed in here.
  if (!all && refresh) await tokenCall(env, { token: await open(env, refresh) }).catch((e) => console.error("sign-out didn't reach Platform", e));
}

/**
 * A fresh access token for this session, as proof the person is here. Platform rotates the refresh token and ends the
 * session if one is used twice, so a call takes it out of the row first and calls at the same moment wait for the new one.
 */
async function accessToken(env: Env, hash: string): Promise<string> {
  const keep = (sealed: string) => env.DB.prepare("UPDATE sessions SET platform_refresh = ? WHERE id_hash = ?").bind(sealed, hash).run();
  for (let i = 0; i < 30; i++) {
    const row = await env.DB.prepare("SELECT platform_refresh AS r FROM sessions WHERE id_hash = ?").bind(hash).first<{ r: string | null }>();
    if (!row) break;
    if (row.r && (await env.DB.prepare("UPDATE sessions SET platform_refresh = NULL WHERE id_hash = ? AND platform_refresh = ?").bind(hash, row.r).run()).meta.changes) {
      const refresh = await open(env, row.r);
      // No answer leaves it taken: Platform may have rotated it already.
      const res = await tokenCall(env, { grant_type: "refresh_token", refresh_token: refresh, resource: env.APP_AUDIENCE ?? "" });
      if (res.ok) {
        const got = (await res.json()) as { access_token: string; refresh_token?: string };
        await keep(await seal(env, got.refresh_token ?? refresh));
        return got.access_token;
      }
      if (((await res.json().catch(() => null)) as { error?: string } | null)?.error === "invalid_grant") break;
      await keep(row.r);
      throw new UserError("Your account can't be reached right now. Try again in a minute.", 503);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new UserError("Sign out and in again to do this.", 403);
}

/** Platform is asked before what outlives a sign-out: an export, or a new key for an AI tool or Zapier. */
export async function checkAtPlatform(req: Request, env: Env) {
  const s = await env.DB.prepare("SELECT u.account_sub AS sub, s.platform_sid AS sid, s.platform_iat AS iat FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?")
    .bind(await hashToken(readCookie(req, COOKIE) ?? "")).first<{ sub: string | null; sid: string | null; iat: number | null }>();
  const ok = s?.sub && s.iat !== null && (await inTime(env.PLATFORM!.checkSession({ sub: s.sub, sid: s.sid ?? undefined, iat: s.iat }), 5_000).then((r) => r.ok, () => false));
  if (!ok) throw new UserError("Sign out and in again to do this.", 403);
}

/** What only a signed-in person asks Platform for: their connected AI assistants, and deleting their account in every app. */
export async function accountOp(req: Request, env: Env, op: "assistants" | "disconnect_assistant" | "delete_account", clientId?: unknown) {
  const access = await accessToken(env, await hashToken(readCookie(req, COOKIE) ?? ""));
  if (op === "assistants") return env.PLATFORM!.assistants(access);
  if (op === "disconnect_assistant") return env.PLATFORM!.disconnectAssistant(access, String(clientId ?? ""));
  const done = await env.PLATFORM!.deleteAccount(access);
  if (done.status === "owns_team") throw new UserError("Other people are in a team you own. Hand it over or delete it first.", 409);
  // Another app asked them to settle something: nothing was deleted.
  if (done.status === "not_yet") throw new UserError(done.reason || `Nothing was deleted. One of your apps needs something from you first. ${env.ACCOUNT_URL}/account/delete says which.`, 409);
  return done;
}

/** Whether this browser's session began in the last 10 minutes. A session lasts SESSION_DAYS from its start, so that tells when. */
export async function freshSession(req: Request, env: Env) {
  const row = await env.DB.prepare("SELECT expires_at FROM sessions WHERE id_hash = ?").bind(await hashToken(readCookie(req, COOKIE) ?? "")).first<{ expires_at: number }>();
  return Boolean(row && row.expires_at - SESSION_DAYS * DAY > Date.now() - 10 * 60_000);
}

/** Ends the owner's other sessions, desktop ones included, after a change to how they sign in. This one stays. */
export async function endOtherSessions(req: Request, env: Env, owner: User) {
  await env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND id_hash != ?").bind(owner.id, await hashToken(readCookie(req, COOKIE) ?? "")).run();
}

/** Signs the owner out on every device, for an agent that has no session of its own. MCP tokens stay. */
export async function signOutEverywhere(env: Env, owner: User) {
  await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(owner.id).run();
  return { signed_out: true };
}

/* Sign-in through Platform: authorization code with PKCE, a public client, no secret. */

// The desktop app passes "<loopback port>.<proof key challenge>" to get its sign-in back.
const DESKTOP = /^(\d{4,5})\.([A-Za-z0-9_-]{43})$/;

/** The desktop app's sign-in request, checked, or null in a plain browser. */
export function checkDesktop(desktop: unknown): string | null {
  if (desktop === null || desktop === undefined || desktop === "") return null;
  if (typeof desktop !== "string" || !DESKTOP.test(desktop)) throw new UserError("That desktop sign-in link isn't valid");
  return desktop;
}

/** Where /login sends the browser, with the state cookie that must come back with it. */
export async function startLogin(req: Request, env: Env, desktop: string | null, provider: "google" | "email") {
  checkDesktop(desktop);
  const origin = new URL(req.url).origin;
  const state = randomToken(), verifier = randomToken();
  const to = new URL(env.ACCOUNT_URL + "/authorize");
  to.search = new URLSearchParams({
    client_id: env.ACCOUNT_CLIENT_ID ?? "", redirect_uri: origin + "/auth/callback", state, response_type: "code",
    code_challenge: await challengeOf(verifier), code_challenge_method: "S256",
    resource: env.APP_AUDIENCE ?? "", scope: `${env.APP_ID}:read ${env.APP_ID}:write offline_access`, provider,
  }).toString();
  return { to: to.toString(), cookie: `${STATE}=${state}~${verifier}${desktop ? "~" + desktop : ""}; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=600${secure(req)}` };
}

/** The desktop app's request, for the page after a sign-in that failed: only from the cookie that belongs to this state. */
export function askedDesktop(req: Request) {
  const [state, , desktop = ""] = (readCookie(req, STATE) ?? "").split("~");
  return state && same(state, new URL(req.url).searchParams.get("state") ?? "") && DESKTOP.test(desktop) ? desktop : null;
}

export const clearLoginState = (req: Request) => `${STATE}=; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=0${secure(req)}`;

export type Person = { sub: string; email: string; email_verified?: boolean; name: string };

/** Platform's callback: checks the state, swaps the code for a token, finds or makes the person's owner account. */
export async function finishLogin(req: Request, env: Env): Promise<{ user: User; desktop: string | null; from: From }> {
  const url = new URL(req.url);
  const [state, verifier = "", desktop = null] = (readCookie(req, STATE) ?? "").split("~");
  if (!state || !same(state, url.searchParams.get("state") ?? "")) throw new UserError("Sign-in didn't finish. Start again in the same browser.");
  const res = await tokenCall(env, { grant_type: "authorization_code", code: url.searchParams.get("code") ?? "", code_verifier: verifier, redirect_uri: url.origin + "/auth/callback", resource: env.APP_AUDIENCE ?? "" });
  const got = res.ok ? ((await res.json()) as { access_token?: string; refresh_token?: string }) : {};
  const claims = got.refresh_token ? await verifyToken(env, got.access_token ?? "") : null;
  const person = claims && await personOf(env, claims.sub);
  if (!claims || !person || !got.refresh_token) {
    // Everyone sees the same words, so the log says which step it was. Never the code, a token or who it was.
    console.error("sign-in failed at the", !res.ok ? "code exchange" : !got.refresh_token ? "refresh token" : !claims ? "access token check" : "person", "step, status", res.status);
    throw new UserError("Sign-in didn't finish. Try again.");
  }
  // Signing in is the person asking for a new account, unless the whole store account was deleted.
  await env.DB.prepare("DELETE FROM gone_subs WHERE sub = ? AND store = 0").bind(person.sub).run();
  if (await env.DB.prepare("SELECT 1 FROM gone_subs WHERE sub = ?").bind(person.sub).first()) throw new UserError("That account was deleted.");
  const user = await ownerFor(env, person);
  if (person.email_verified) await env.DB.batch([
    env.DB.prepare("UPDATE users SET account_verified = 1 WHERE id = ?").bind(user.id),
    // The address the account service vouches for, kept apart: the one in Settings can be anything.
    env.DB.prepare("INSERT INTO identities (provider, subject, user_id, email, email_verified, created_at) VALUES ('account', ?, ?, ?, 1, ?) ON CONFLICT (provider, subject) DO UPDATE SET user_id = excluded.user_id, email = excluded.email")
      .bind(person.sub, user.id, person.email, Date.now()),
  ]);
  await offerTrial(env, person.sub, user.id);
  return { user, desktop, from: { sub: claims.sub, sid: claims.sid, iat: claims.iat, refresh: await seal(env, got.refresh_token) } };
}

/**
 * Starts the free trial where Platform says there is one to give: someone with a team seat would use theirs up.
 * Asked at every sign-in, so a failed ask is made good at the next one.
 */
export async function offerTrial(env: Env, sub: string, userId: string, ms = 5_000) {
  try {
    await inTime((async () => {
      const open = (await env.PLATFORM!.allowance(sub)).trialAvailable === true;
      if (open) await env.PLATFORM!.startTrial(sub);
      // The plan is asked for again after a start, and when the kept one still offers a trial that's gone: a start that landed late.
      await env.DB.prepare("UPDATE users SET plan_at = 0 WHERE id = ?1 AND (?2 OR json_extract(plan_json, '$.trial_available'))").bind(userId, open ? 1 : 0).run();
    })(), ms);
  } catch (e) {
    console.error("trial start failed", e);
  }
}

/**
 * The owner account for a signed-in person: theirs by account id, else an existing owner with the same email who
 * hasn't linked an account yet (so a server's data moves over, and only when the email is proven theirs), else a new one with a free handle.
 */
export async function ownerFor(env: Env, p: Person): Promise<User> {
  const find = () => env.DB.prepare("SELECT * FROM users WHERE account_sub = ?").bind(p.sub).first<User>();
  const found = await find();
  if (found) return found;
  const claimed = p.email_verified !== true ? null : await env.DB.prepare(`UPDATE users SET account_sub = ?1 WHERE id = (SELECT id FROM users
    WHERE account_sub IS NULL AND email = ?2 COLLATE NOCASE ORDER BY rowid LIMIT 1) RETURNING *`).bind(p.sub, p.email).first<User>();
  if (claimed) return claimed;
  const name = (p.name || p.email.split("@")[0]).slice(0, 100);
  const handle = await freeHandle(env.DB, name);
  await env.DB.prepare(`INSERT INTO users (id, handle, name, email, timezone, account_sub) VALUES (?, ?, ?, ?, 'UTC', ?)
    ON CONFLICT DO NOTHING`).bind("u_" + crypto.randomUUID(), handle, name, p.email, p.sub).run();
  const made = await find();
  if (!made) throw new UserError("Sign-in didn't finish. Try again."); // lost a race for the handle
  return made;
}

/** A handle suggested from the name, like "sam-lee", with a number added when it's taken. The owner can change it in Settings. */
export async function freeHandle(db: D1Database, name: string) {
  let base = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 26).replace(/-+$/, "");
  try { base = checkHandle(base); } catch { base = "owner"; }
  for (let i = 1; i < 50; i++) {
    const h = i === 1 ? base : `${base}-${i}`;
    if (!(await userByHandle(db, h)) && !(await handleHeld(db, h))) return h;
  }
  return `${base.slice(0, 20)}-${randomToken().slice(0, 6).toLowerCase().replace(/[^a-z0-9]/g, "x")}`;
}

const PENDING = "desktop_pending";
const pendingCookie = (req: Request, value: string, age: number) =>
  `${PENDING}=${value}; Path=/auth/desktop/confirm; HttpOnly; SameSite=Lax; Max-Age=${age}${secure(req)}`;

/** A one-time code for the desktop app, good with its proof key only, as "<loopback port>.<code>". */
async function makeDesktopCode(env: Env, userId: string, desktop: string, from?: From) {
  const [, port, challenge] = desktop.match(DESKTOP)!;
  const code = randomToken();
  await env.DB.prepare("INSERT INTO desktop_codes (code_hash, user_id, challenge, expires_at, platform_sid, platform_iat, platform_refresh) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(await hashToken(code), userId, challenge, Date.now() + 120_000, from?.sid ?? null, from?.iat ?? null, from?.refresh ?? null).run();
  return `${port}.${code}`;
}

const loopback = (portAndCode: string) => `http://127.0.0.1:${portAndCode.replace(".", "/?code=")}`;

/** After a desktop sign-in that began with a click on this site: the app's loopback address with its code. */
export const desktopCode = async (env: Env, userId: string, desktop: string) => loopback(await makeDesktopCode(env, userId, desktop));

/** After any other desktop sign-in: the code waits in this browser's cookie until the person confirms, so a desktop link someone else made can't send it to their listener. */
export const holdDesktop = async (req: Request, env: Env, userId: string, desktop: string, from?: From) => pendingCookie(req, await makeDesktopCode(env, userId, desktop, from), 120);

/** The person confirmed: the loopback address with the waiting code, else null. */
export function confirmedDesktop(req: Request) {
  const held = readCookie(req, PENDING) ?? "";
  return /^\d{4,5}\.[\w-]{43}$/.test(held) ? loopback(held) : null;
}

export const clearDesktop = (req: Request) => pendingCookie(req, "", 0);

/** The desktop app swaps its code and proof key for a session token, which it keeps in the system keychain. */
export async function redeemDesktopCode(env: Env, code: string, verifier: string) {
  const row = await env.DB.prepare("DELETE FROM desktop_codes WHERE code_hash = ? RETURNING user_id, challenge, expires_at, platform_sid, platform_iat, platform_refresh, (SELECT account_sub FROM users WHERE id = user_id) AS sub")
    .bind(await hashToken(code)).first<{ user_id: string; challenge: string; expires_at: number; platform_sid: string | null; platform_iat: number | null; platform_refresh: string | null; sub: string | null }>();
  if (!row || row.expires_at < Date.now() || !same(await challengeOf(verifier), row.challenge)) return null;
  return startSession(env, row.user_id, row.platform_refresh === null ? undefined : { sub: row.sub!, sid: row.platform_sid ?? undefined, iat: row.platform_iat!, refresh: row.platform_refresh });
}

/** Whether a session token is still good, for the desktop app bringing back its saved session. */
export async function sessionValid(env: Env, token: string) {
  return Boolean(await env.DB.prepare("SELECT 1 FROM sessions WHERE id_hash = ? AND expires_at > ?").bind(await hashToken(token), Date.now()).first());
}

/* MCP tokens: made in Settings, shown once, stored as a hash, revocable. Each acts for one owner. */

export async function listTokens(env: Env, owner: User) {
  return (await env.DB.prepare("SELECT id, name, scope, created_at, last_used_at FROM mcp_tokens WHERE user_id = ? ORDER BY created_at DESC")
    .bind(owner.id).all()).results;
}

export async function createToken(env: Env, owner: User, name: unknown, scope: "full" | "zapier" = "full") {
  const n = typeof name === "string" ? name.trim() : "";
  if (!n || n.length > 60) throw new UserError("Give the token a name, up to 60 characters");
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM mcp_tokens WHERE user_id = ?").bind(owner.id).first<{ n: number }>();
  if ((count?.n ?? 0) >= 25) throw new UserError("You have 25 tokens. Revoke one first.");
  // One key, so disconnecting Zapier leaves nothing behind.
  if (scope === "zapier" && (await env.DB.prepare("SELECT 1 FROM mcp_tokens WHERE user_id = ? AND scope = 'zapier'").bind(owner.id).first())) throw new UserError("You already have a Zapier key. Disconnect Zapier first to make another.");
  const token = (scope === "zapier" ? "zap_" : "mcp_") + randomToken();
  const id = "tok_" + crypto.randomUUID();
  await env.DB.prepare("INSERT INTO mcp_tokens (id, user_id, name, token_hash, scope, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, owner.id, n, await hashToken(token), scope, Date.now()).run();
  return { id, name: n, token };
}

export async function revokeToken(env: Env, owner: User, id: unknown) {
  const key = [String(id ?? ""), owner.id], hooks = "SELECT id FROM webhooks WHERE token_id = ? AND user_id = ?";
  const r = (await env.DB.batch([
    // A Zapier key takes its Zaps' webhooks with it.
    env.DB.prepare(`DELETE FROM webhook_deliveries WHERE webhook_id IN (${hooks})`).bind(...key), env.DB.prepare("DELETE FROM webhooks WHERE token_id = ? AND user_id = ?").bind(...key),
    env.DB.prepare("DELETE FROM mcp_tokens WHERE id = ? AND user_id = ?").bind(...key)]))[2];
  if (!r.meta.changes) throw new UserError("No such token", 404);
  return { revoked: true };
}
