// Zoom: OAuth connect, encrypted tokens, and one Zoom meeting per booking.
// Like Google, the server brings its own Zoom app (ZOOM_CLIENT_ID / ZOOM_CLIENT_SECRET), so the open version is never crippled.
import type { Booking, Env, EventType, Meetings, User } from "../bookings/booking.ts";
import { UserError } from "../bookings/booking.ts";
import { refusal } from "./connections.ts";
import { open, seal } from "../shared/seal.ts";

// Endpoints can be pointed elsewhere for local testing; production uses Zoom's.
const oauthUrl = (env: Env) => env.ZOOM_OAUTH_URL || "https://zoom.us/oauth";
const apiUrl = (env: Env) => env.ZOOM_API_URL || "https://api.zoom.us/v2";

export const zoomConfigured = (env: Env) => Boolean(env.ZOOM_CLIENT_ID && env.ZOOM_CLIENT_SECRET && env.TOKEN_KEY);
export const ZOOM_STATE = "z_state";
const RECONNECT = "Zoom needs reconnecting. Reconnect it in Settings.";

type Row = { user_id: string; account_email: string | null; refresh_token_enc: string; access_token_enc: string | null; access_expires: number; broken_at: number | null };
const row = (env: Env, userId: string) => env.DB.prepare("SELECT * FROM zoom_connections WHERE user_id = ?").bind(userId).first<Row>();

/** Start: Zoom's consent URL and the state cookie that binds the callback to this browser. */
export function startZoom(env: Env, user: User, origin: string, secure: boolean, state: string) {
  const url = new URL(oauthUrl(env) + "/authorize");
  url.search = new URLSearchParams({ response_type: "code", client_id: env.ZOOM_CLIENT_ID!, redirect_uri: `${origin}/oauth/zoom/callback`, state }).toString();
  const cookie = `${ZOOM_STATE}=${encodeURIComponent(state)}; Path=/oauth; HttpOnly; SameSite=Lax; Max-Age=600${secure ? "; Secure" : ""}`;
  return { url: url.toString(), cookie };
}

async function tokenRequest(env: Env, body: Record<string, string>) {
  const r = await fetch(oauthUrl(env) + "/token", {
    signal: AbortSignal.timeout(10_000),
    method: "POST",
    headers: { authorization: "Basic " + btoa(`${env.ZOOM_CLIENT_ID}:${env.ZOOM_CLIENT_SECRET}`), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  });
  const j = (await r.json().catch(() => ({}))) as any;
  if (!r.ok) throw new Error(`Zoom token error ${r.status} ${j.error ?? ""}`);
  return j as { access_token: string; expires_in: number; refresh_token: string; scope?: string };
}

/** Callback, for the owner the route found from the state: swaps the code for tokens and stores them. Returns the user id it connected, or null if the owner said no. */
export async function finishZoom(env: Env, url: URL, userId: string) {
  if (!url.searchParams.get("code")) return null;
  const t = await tokenRequest(env, { grant_type: "authorization_code", code: url.searchParams.get("code")!, redirect_uri: `${url.origin}/oauth/zoom/callback` });
  const me = (await (await fetch(apiUrl(env) + "/users/me", { signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${t.access_token}` } })).json().catch(() => ({}))) as { email?: string };
  await env.DB.prepare(
    `INSERT INTO zoom_connections (user_id, account_email, refresh_token_enc, access_token_enc, access_expires, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET account_email = excluded.account_email, refresh_token_enc = excluded.refresh_token_enc,
       access_token_enc = excluded.access_token_enc, access_expires = excluded.access_expires, broken_at = NULL`,
  ).bind(userId, me.email ?? null, await seal(env, t.refresh_token), await seal(env, t.access_token), Date.now() + t.expires_in * 1000, Date.now()).run();
  return userId;
}

async function accessToken(env: Env, r: Row) {
  if (r.broken_at) throw new UserError(RECONNECT);
  if (r.access_token_enc && r.access_expires > Date.now() + 60_000) return open(env, r.access_token_enc);
  // Zoom sends a new refresh token each time and the old one stops working, so the new one is saved straight away.
  let t;
  try {
    t = await tokenRequest(env, { grant_type: "refresh_token", refresh_token: await open(env, r.refresh_token_enc) });
  } catch (e) {
    // invalid_grant: the refresh token is dead. Anything else (a 401 from a wrong client secret, an outage) is not the owner's to fix.
    if (!String(e).includes("invalid_grant")) throw e;
    // Another request may have just used this token and be saving a newer one; carry on with that instead of marking Zoom broken.
    for (const wait of [0, 2000]) {
      await new Promise((res) => setTimeout(res, wait));
      const now = await row(env, r.user_id);
      if (now && now.refresh_token_enc !== r.refresh_token_enc) return accessToken(env, now);
    }
    await env.DB.prepare("UPDATE zoom_connections SET broken_at = ? WHERE user_id = ? AND refresh_token_enc = ?").bind(Date.now(), r.user_id, r.refresh_token_enc).run();
    throw new UserError(RECONNECT);
  }
  // Clears broken_at: a request that lost this race may have given up waiting. Only over the token it used, so a reconnect meanwhile stands.
  await env.DB.prepare("UPDATE zoom_connections SET access_token_enc = ?, access_expires = ?, refresh_token_enc = ?, broken_at = NULL WHERE user_id = ? AND refresh_token_enc = ?")
    .bind(await seal(env, t.access_token), Date.now() + t.expires_in * 1000, await seal(env, t.refresh_token), r.user_id, r.refresh_token_enc).run();
  return t.access_token;
}

async function api(env: Env, r: Row, path: string, init: RequestInit = {}) {
  const res = await fetch(apiUrl(env) + path, {
    signal: AbortSignal.timeout(10_000),
    ...init, headers: { authorization: `Bearer ${await accessToken(env, r)}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });
  // 404: the meeting was already deleted in Zoom.
  if (!res.ok && res.status !== 404) throw await refusal("Zoom error", res, (j) => j.code);
  return res;
}

/** Zoom can be an event type's location once it's connected and working. */
export async function zoomReady(env: Env, user: User) {
  if (!zoomConfigured(env)) return false;
  const r = await row(env, user.id);
  return Boolean(r && !r.broken_at);
}

export async function zoomStatus(env: Env, user: User) {
  if (!zoomConfigured(env)) return { provider: "zoom", configured: false, connected: false };
  const r = await row(env, user.id);
  if (!r) return { provider: "zoom", configured: true, connected: false };
  return { provider: "zoom", configured: true, connected: true, account: r.account_email, needs_reconnect: Boolean(r.broken_at) };
}

export async function disconnectZoom(env: Env, user: User) {
  const r = await row(env, user.id);
  if (!r) return { connected: false };
  try {
    await fetch(oauthUrl(env) + "/revoke", {
    signal: AbortSignal.timeout(10_000),
      method: "POST",
      headers: { authorization: "Basic " + btoa(`${env.ZOOM_CLIENT_ID}:${env.ZOOM_CLIENT_SECRET}`), "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: await open(env, r.refresh_token_enc) }),
    });
  } catch (e) { console.error(e); }
  await env.DB.prepare("DELETE FROM zoom_connections WHERE user_id = ?").bind(user.id).run();
  return { connected: false };
}

/** Makes, moves and deletes each Zoom booking's meeting on the owner's Zoom account. */
export function zoomMeetings(env: Env): Meetings {
  const need = async (user: User) => {
    const r = await row(env, user.id);
    if (!r) throw new UserError("Connect Zoom first to use Zoom");
    return r;
  };
  return {
    async create(user: User, et: EventType, b: Booking) {
      const r = await need(user);
      const res = await api(env, r, "/users/me/meetings", {
        method: "POST",
        // A group meeting is shared, so its topic isn't about one guest.
        body: JSON.stringify({ topic: et.seats > 1 ? et.title : `${et.title} with ${b.guest_name}`, type: 2, start_time: new Date(b.start_utc).toISOString(), duration: (b.end_utc - b.start_utc) / 60_000, timezone: "UTC" }),
      });
      const m = (await res.json()) as { id: number | string; join_url: string };
      return { id: String(m.id), url: m.join_url };
    },
    async move(user: User, id: string, startMs: number, minutes: number) {
      await api(env, await need(user), `/meetings/${encodeURIComponent(id)}`, {
        method: "PATCH", body: JSON.stringify({ start_time: new Date(startMs).toISOString(), duration: minutes, timezone: "UTC" }),
      });
    },
    async remove(user: User, id: string) {
      const r = await row(env, user.id);
      if (r) await api(env, r, `/meetings/${encodeURIComponent(id)}`, { method: "DELETE" });
    },
  };
}
