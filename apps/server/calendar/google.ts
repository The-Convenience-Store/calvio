// Google Calendar: OAuth connect, encrypted tokens, free/busy and event create/delete.
// The user brings their own Google OAuth client (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET), so the open version is never crippled.
import type { Booking, Env, EventType, Room, User } from "../bookings/booking.ts";
import { UserError, type Shared } from "../bookings/booking.ts";
import { needBusy, pick, RECONNECT, refusal, Refused, remove, rows, save, type Account } from "./connections.ts";
import { bookingNote, calendarWhere, sharedWhere } from "../events/location.ts";
import { open, seal } from "../shared/seal.ts";
import { dropMoveWords, inviteLine } from "../mail/email.ts";

export { open, seal };

const SCOPES = [
  "openid", "email",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.freebusy",
].join(" ");

// Endpoints can be pointed elsewhere for local testing; production uses Google's.
export const authUrl = (env: Env) => env.GOOGLE_AUTH_URL || "https://accounts.google.com/o/oauth2/v2/auth";
export const tokenUrl = (env: Env) => env.GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token";
const revokeUrl = (env: Env) => env.GOOGLE_REVOKE_URL || "https://oauth2.googleapis.com/revoke";
export const apiUrl = (env: Env) => env.GOOGLE_API_URL || "https://www.googleapis.com";

export const googleConfigured = (env: Env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.TOKEN_KEY);

export type GoogleRow = { id: string; user_id: string; account_email: string | null; refresh_token_enc: string; access_token_enc: string | null; access_expires: number;
  busy_ids: string; write_id: string; broken_at: number | null };

/* OAuth */
export const STATE_COOKIE = "g_state";

/** Start: returns Google's consent URL and the state cookie that binds the callback to this browser. */
export function startConnect(env: Env, user: User, origin: string, secure: boolean, state: string) {
  const url = new URL(authUrl(env));
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: `${origin}/oauth/google/callback`, response_type: "code",
    scope: SCOPES, access_type: "offline", prompt: "consent select_account", include_granted_scopes: "true", state,
  }).toString();
  // Lax, not Strict: the callback arrives as a top-level navigation from Google.
  const cookie = `${STATE_COOKIE}=${encodeURIComponent(state)}; Path=/oauth; HttpOnly; SameSite=Lax; Max-Age=600${secure ? "; Secure" : ""}`;
  return { url: url.toString(), cookie };
}

async function tokenRequest(env: Env, body: Record<string, string>) {
  const r = await fetch(tokenUrl(env), {
    signal: AbortSignal.timeout(10_000),
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, ...body }),
  });
  const j = (await r.json().catch(() => ({}))) as any;
  if (!r.ok) throw new Refused(`Google token error ${r.status} ${j.error ?? ""}`);
  return j as { access_token: string; expires_in: number; refresh_token?: string; id_token?: string; scope?: string };
}

/** Callback, for the owner the route found from the state: swaps the code for tokens and stores them. The same account keeps its choices, and another one is added beside it. Returns the user id it connected. */
export async function finishConnect(env: Env, url: URL, userId: string, room?: Room) {
  if (url.searchParams.get("error")) return null; // the person said no
  const t = await tokenRequest(env, {
    code: url.searchParams.get("code") ?? "", grant_type: "authorization_code", redirect_uri: `${url.origin}/oauth/google/callback`,
  });
  if (!t.refresh_token) throw new Error("Google sent no refresh token");
  // The consent screen lets people untick calendar access; without it every slot lookup would fail later.
  const granted = (t.scope ?? "").split(" ");
  if (!SCOPES.split(" ").filter((s) => s.includes("calendar")).every((s) => granted.includes(s)))
    throw new UserError("Google Calendar was not connected because calendar access was not allowed. Connect again and tick both calendar boxes.");
  // The id_token came straight from Google's token endpoint over TLS, so reading its email without verifying is fine.
  let email: string | null = null;
  try { email = JSON.parse(atob(t.id_token!.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).email ?? null; } catch {}
  const all = await rows<GoogleRow>(env, "google", userId);
  // One saved before accounts were noted has no email. The first reconnect is taken to be that account.
  const old = all.find((r) => r.account_email === email) ?? all.find((r) => !r.account_email);
  if (!old) await needBusy(env, userId, null, 1);
  await save(env, "google", userId, old, ["account_email"], { account_email: email, refresh_token_enc: await seal(env, t.refresh_token),
    access_token_enc: await seal(env, t.access_token), access_expires: Date.now() + t.expires_in * 1000 }, room);
  // A link made before Google was connected has no place yet. A host with another calendar keeps theirs: Meet would move their bookings to Google.
  if (!all.length) await env.DB.prepare(`UPDATE event_types SET location = ?1 WHERE user_id = ?2 AND location IS NULL AND team_id IS NULL AND managed_id IS NULL AND active = 1
    AND NOT EXISTS (SELECT 1 FROM outlook_connections WHERE user_id = ?2) AND NOT EXISTS (SELECT 1 FROM caldav_connections WHERE user_id = ?2)`)
    .bind(JSON.stringify({ kind: "google_meet" }), userId).run();
  return userId;
}

async function accessToken(env: Env, r: GoogleRow) {
  if (r.broken_at) throw new UserError(RECONNECT);
  if (r.access_token_enc && r.access_expires > Date.now() + 60_000) return open(env, r.access_token_enc);
  let t;
  try {
    t = await tokenRequest(env, { refresh_token: await open(env, r.refresh_token_enc), grant_type: "refresh_token" });
  } catch (e) {
    // invalid_grant: the owner revoked access, or Google expired it. Only reconnecting fixes that.
    if (!String(e).includes("invalid_grant")) throw e;
    await env.DB.prepare("UPDATE calendar_connections SET broken_at = ? WHERE id = ? AND refresh_token_enc = ?").bind(Date.now(), r.id, r.refresh_token_enc).run();
    throw new UserError(RECONNECT);
  }
  await env.DB.prepare("UPDATE calendar_connections SET access_token_enc = ?, access_expires = ?, refresh_token_enc = COALESCE(?, refresh_token_enc) WHERE id = ?")
    .bind(await seal(env, t.access_token), Date.now() + t.expires_in * 1000, t.refresh_token ? await seal(env, t.refresh_token) : null, r.id).run();
  return t.access_token;
}

async function api(env: Env, r: GoogleRow, path: string, init: RequestInit = {}) {
  const res = await fetch(path.startsWith("https:") ? path : apiUrl(env) + path, {
    signal: AbortSignal.timeout(10_000),
    ...init, headers: { authorization: `Bearer ${await accessToken(env, r)}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });
  // Only a clear refusal means nothing was written; a server error might have come after.
  if (!res.ok && res.status !== 410) throw await refusal("Google Calendar error", res, (j) => j.error.errors[0].reason, res.status < 500 ? Refused : Error);
  return res;
}

/** Google Meet needs a connected Google Calendar to make the meeting. */
export async function meetReady(env: Env, user: User) {
  return googleConfigured(env) && (await rows(env, "google", user.id)).length > 0;
}

export const googleInfo = (r: GoogleRow) => ({ provider: "google", connection_id: r.id, account: r.account_email, needs_reconnect: Boolean(r.broken_at),
  busy_calendars: JSON.parse(r.busy_ids) as string[], new_events_calendar: r.write_id });

export async function calendarStatus(env: Env, user: User, id?: unknown) {
  if (!googleConfigured(env)) return { provider: "google", configured: false, connected: false };
  const r = await pick<GoogleRow>(env, user, "google", id);
  return r ? { ...googleInfo(r), configured: true, connected: true } : { provider: "google", configured: true, connected: false };
}

const calId = (id: unknown) => {
  const s = typeof id === "string" ? id.trim() : "";
  if (!s || s.length > 200 || /[\s/]/.test(s)) throw new UserError("A calendar ID looks like you@example.com or primary");
  return s;
};

/** Chooses which calendars count as busy and which gets new bookings. Each is checked with Google first. */
export async function setCalendars(env: Env, user: User, a: { connection_id?: unknown; busy_calendars?: unknown; new_events_calendar?: unknown }) {
  const r = await pick<GoogleRow>(env, user, "google", a.connection_id);
  if (!r) throw new UserError("Connect Google Calendar first");
  const busy = a.busy_calendars === undefined ? (JSON.parse(r.busy_ids) as string[]) : Array.isArray(a.busy_calendars) ? [...new Set(a.busy_calendars.map(calId))] : [];
  if (busy.length < 1 || busy.length > 10) throw new UserError("Choose 1 to 10 calendars to check for busy times");
  const write = a.new_events_calendar === undefined ? r.write_id : calId(a.new_events_calendar);
  const now = Date.now();
  const fb = (await (await api(env, r, "/calendar/v3/freeBusy", {
    method: "POST", body: JSON.stringify({ timeMin: new Date(now).toISOString(), timeMax: new Date(now + 3_600_000).toISOString(), items: busy.map((id) => ({ id })) }),
  })).json()) as any;
  for (const id of busy) if (!fb.calendars?.[id] || fb.calendars[id].errors?.length) throw new UserError(`We can't see the calendar ${id}. Check its ID in Google Calendar settings.`);
  if (a.new_events_calendar !== undefined) await googleWritable(env, r, write);
  if (a.busy_calendars !== undefined) await needBusy(env, user.id, r.id, busy.length);
  await env.DB.prepare("UPDATE calendar_connections SET busy_ids = ?, write_id = ? WHERE id = ?").bind(JSON.stringify(busy), write, r.id).run();
  return calendarStatus(env, user, r.id);
}

/** Checks with Google that bookings can be added to a calendar, and gives its id back. */
export async function googleWritable(env: Env, r: GoogleRow, calendar: unknown) {
  const id = calId(calendar);
  // Listing events also works on calendars we can only view, so check the access role Google returns with it.
  let role: string | undefined;
  try { role = ((await (await api(env, r, `/calendar/v3/calendars/${encodeURIComponent(id)}/events?maxResults=1`)).json()) as any).accessRole; }
  catch (e) { if (e instanceof UserError) throw e; }
  if (role !== "writer" && role !== "owner") throw new UserError(`We can't add bookings to the calendar ${id}. Check its ID and that you can edit it.`);
  return id;
}

// A booking's event id is stored with its calendar as "calendar/event", so moving or deleting finds it after the owner switches calendars.
// Calendar IDs never hold "/", and older ids without one are on the primary calendar.
const eventRef = (calendar: string, eventId: string) => `${calendar}/${eventId}`;
const eventPath = (ref: string) => {
  const i = ref.lastIndexOf("/");
  const [calendar, id] = i < 0 ? ["primary", ref] : [ref.slice(0, i), ref.slice(i + 1)];
  return `/calendar/v3/calendars/${encodeURIComponent(calendar)}/events/${encodeURIComponent(id)}`;
};

export async function disconnect(env: Env, user: User, id?: unknown) {
  const r = await pick<GoogleRow>(env, user, "google", id);
  if (!r) return { connected: false };
  try { await fetch(revokeUrl(env) + "?token=" + encodeURIComponent(await open(env, r.refresh_token_enc)), { signal: AbortSignal.timeout(10_000), method: "POST" }); } catch (e) { console.error(e); }
  await remove(env, "google", user.id, r.id);
  return { connected: false };
}

/** Our own id for a booking's event, so adding it again after an unclear failure can't make a second one. */
const ownId = (b: Booking) => b.id.toLowerCase().replace(/[^a-v0-9]/g, "");

/** What calendar.ts asks of one Google account. */
export function googleAccount(env: Env, r: GoogleRow): Account {
  return {
    async busy(_user, fromMs, toMs) {
      const ids = JSON.parse(r.busy_ids) as string[];
      const res = await api(env, r, "/calendar/v3/freeBusy", {
        method: "POST",
        body: JSON.stringify({ timeMin: new Date(fromMs).toISOString(), timeMax: new Date(toMs).toISOString(), items: ids.map((id) => ({ id })) }),
      });
      const cals = ((await res.json()) as any).calendars ?? {};
      return ids.flatMap((id) => {
        // Fail closed: if Google can't say what's busy, showing times could double-book.
        if (!cals[id] || cals[id].errors?.length) throw new Error(`Google free/busy returned errors for a calendar of ${r.id}`);
        return (cals[id].busy as { start: string; end: string }[]).map((b) => ({ start: Date.parse(b.start), end: Date.parse(b.end) }));
      });
    },
    async createEvent(user: User, et: EventType, b: Booking, calendar: string) {
      const id = ownId(b), events = `/calendar/v3/calendars/${encodeURIComponent(calendar)}/events`, query = `?sendUpdates=${b.quiet ? "none" : "all"}&conferenceDataVersion=1`;
      const event = {
          // A group event is shared, so its title and notes aren't about one guest.
          summary: et.seats > 1 ? et.title : `${et.title} with ${b.guest_name}`,
          description: (et.seats > 1 ? [et.description] : [bookingNote(b.location ?? null, user.name, b.guest_name), et.description, ...b.answers.map((x) => x.question + "\n" + x.answer), await inviteLine(env, user, et, b)]).filter(Boolean).join("\n\n"),
          location: (et.seats > 1 ? sharedWhere : calendarWhere)(b.location ?? null),
          start: { dateTime: new Date(b.start_utc).toISOString() },
          end: { dateTime: new Date(b.end_utc).toISOString() },
          attendees: [{ email: b.guest_email, displayName: b.guest_name }, ...(b.mates ?? []).map((m) => ({ email: m.email, displayName: m.name }))],
          // Only ever "hide": a change that leaves this out keeps a hidden event hidden.
          ...(b.guests_hidden ? { guestsCanSeeOtherGuests: false } : {}),
          ...(b.location?.kind === "google_meet" ? { conferenceData: { createRequest: { requestId: b.id, conferenceSolutionKey: { type: "hangoutsMeet" } } } } : {}),
      };
      const res = await api(env, r, events + query, { method: "POST", body: JSON.stringify({ id, ...event }) }).catch((e) => {
        // Already there, or removed earlier under this id: bring it to how it should be.
        if (!String(e).includes("error 409")) throw e;
        return api(env, r, `${events}/${id}${query}`, { method: "PATCH", body: JSON.stringify({ ...event, status: "confirmed" }) });
      });
      const ev = (await res.json()) as { id: string; hangoutLink?: string };
      return { id: eventRef(calendar, ev.id), meetUrl: ev.hangoutLink ?? null };
    },
    async moveEvent(_user: User, eventId: string, startMs: number, endMs: number, noMoves?: Booking) {
      // If the words can't be read, the new time still goes.
      const had = noMoves && await api(env, r, eventPath(eventId)).then((res) => res.json() as Promise<{ description?: string }>).catch(() => null);
      await api(env, r, `${eventPath(eventId)}?sendUpdates=all`, {
        method: "PATCH",
        body: JSON.stringify({ start: { dateTime: new Date(startMs).toISOString() }, end: { dateTime: new Date(endMs).toISOString() },
          ...(had?.description ? { description: dropMoveWords(had.description, noMoves!.guest_lang) } : {}) }),
      });
    },
    async setGuests(_user: User, eventId: string, guests: { name: string; email: string }[] | undefined, quiet = false, hide = false, shared?: Shared) {
      // A shared entry is written whole each time: it may have been made for one guest alone, before the event took more.
      const text = shared ? { summary: shared.title, description: shared.notes, location: shared.where } : {};
      const res = await api(env, r, `${eventPath(eventId)}?sendUpdates=${quiet ? "none" : "all"}`, {
        method: "PATCH",
        body: JSON.stringify({ attendees: guests?.map((g) => ({ email: g.email, displayName: g.name })), ...(hide ? { guestsCanSeeOtherGuests: false } : {}), ...text }),
      }).catch((e) => { if (guests || !String(e).includes("error 404")) throw e; });
      // A deleted entry answers 404 or 410, or comes back marked cancelled.
      if (!res || res.status === 410 || ((await res.json().catch(() => ({}))) as { status?: string }).status === "cancelled") return "gone";
    },
    async forgetEvent(b: Booking, calendar: string) {
      await api(env, r, `/calendar/v3/calendars/${encodeURIComponent(calendar)}/events/${ownId(b)}?sendUpdates=all`, { method: "DELETE" })
        .catch((e) => { if (!String(e).includes("error 404")) throw e; });
    },
    async deleteEvent(_user: User, eventId: string, quiet = false) {
      await api(env, r, `${eventPath(eventId)}?sendUpdates=${quiet ? "none" : "all"}`, { method: "DELETE" });
    },
  };
}
