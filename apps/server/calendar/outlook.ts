// Outlook and Microsoft 365 calendars: OAuth connect, encrypted tokens, busy times, and events with the guest invited.
// Like Google, the server brings its own Microsoft Entra app (MICROSOFT_CLIENT_ID / MICROSOFT_CLIENT_SECRET), so the open version is never crippled.
import type { Booking, Env, EventType, Room, User } from "../bookings/booking.ts";
import { UserError, type Shared } from "../bookings/booking.ts";
import { needBusy, pick, RECONNECT, refusal, Refused, remove, rows, save, type Account } from "./connections.ts";
import { bookingNote, calendarWhere, sharedWhere } from "../events/location.ts";
import { open, seal } from "../shared/seal.ts";
import { inLang, say } from "../pages/words.ts";
import { movesUsed } from "../bookings/cutoff.ts";
import { dropInviteLink, dropMoveWords, inviteLine } from "../mail/email.ts";
import { zonedToUtc } from "../slots/slots.ts";

const SCOPES = "openid email offline_access User.Read Calendars.ReadWrite";
// "common" lets work, school and personal accounts sign in. A self-hoster with a single-tenant app sets MICROSOFT_TENANT to its tenant.
const login = (env: Env) => `https://login.microsoftonline.com/${env.MICROSOFT_TENANT || "common"}/oauth2/v2.0`;
// Endpoints can be pointed elsewhere for local testing; production uses Microsoft's.
const authUrl = (env: Env) => env.MICROSOFT_AUTH_URL || login(env) + "/authorize";
const tokenUrl = (env: Env) => env.MICROSOFT_TOKEN_URL || login(env) + "/token";
const apiUrl = (env: Env) => env.MICROSOFT_API_URL || "https://graph.microsoft.com/v1.0";

export const outlookConfigured = (env: Env) => Boolean(env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET && env.TOKEN_KEY);
export const OUTLOOK_STATE = "m_state";
/** Event ids made here start with this, so moving and deleting know which calendar holds them. */
export const PREFIX = "outlook:";

type Cal = { id: string; name: string; can_edit: boolean; teams: boolean };
export type OutlookRow = { id: string; user_id: string; account_email: string | null; refresh_token_enc: string; access_token_enc: string | null; access_expires: number;
  calendars: string; busy_ids: string; write_id: string | null; broken_at: number | null; };

/* OAuth */

/** Start: Microsoft's consent URL and the state cookie that binds the callback to this browser. */
export function startOutlook(env: Env, user: User, origin: string, secure: boolean, state: string) {
  const url = new URL(authUrl(env));
  url.search = new URLSearchParams({
    client_id: env.MICROSOFT_CLIENT_ID!, redirect_uri: `${origin}/oauth/microsoft/callback`, response_type: "code",
    response_mode: "query", scope: SCOPES, prompt: "select_account", state,
  }).toString();
  const cookie = `${OUTLOOK_STATE}=${encodeURIComponent(state)}; Path=/oauth; HttpOnly; SameSite=Lax; Max-Age=600${secure ? "; Secure" : ""}`;
  return { url: url.toString(), cookie };
}

async function tokenRequest(env: Env, body: Record<string, string>) {
  const r = await fetch(tokenUrl(env), {
    signal: AbortSignal.timeout(10_000),
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.MICROSOFT_CLIENT_ID!, client_secret: env.MICROSOFT_CLIENT_SECRET!, scope: SCOPES, ...body }),
  });
  const j = (await r.json().catch(() => ({}))) as any;
  if (!r.ok) throw new Refused(`Microsoft token error ${r.status} ${j.error ?? ""}`);
  return j as { access_token: string; expires_in: number; refresh_token?: string; id_token?: string; scope?: string };
}

async function graph(env: Env, token: string, path: string, init: RequestInit = {}) {
  const res = await fetch(path.startsWith("http") ? path : apiUrl(env) + path, {
    signal: AbortSignal.timeout(10_000),
    ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });
  if (!res.ok && res.status !== 404) throw await refusal("Microsoft Graph error", res, (j) => j.error.code, res.status < 500 ? Refused : Error);
  return res;
}

/** The account's calendars, and whether each can hold a Teams meeting. */
async function listCalendars(env: Env, token: string): Promise<{ cals: Cal[]; main: string | null }> {
  const j = (await (await graph(env, token, "/me/calendars?$top=100&$select=id,name,canEdit,isDefaultCalendar,allowedOnlineMeetingProviders")).json()) as any;
  const list = (j.value ?? []) as any[];
  return {
    cals: list.map((c) => ({ id: c.id, name: c.name, can_edit: Boolean(c.canEdit), teams: (c.allowedOnlineMeetingProviders ?? []).includes("teamsForBusiness") })),
    main: (list.find((c) => c.isDefaultCalendar) ?? list.find((c) => c.canEdit) ?? list[0])?.id ?? null,
  };
}

/** Callback, for the owner the route found from the state: swaps the code for tokens, finds the calendars and stores it all. Returns the user id, or null if the owner said no. */
export async function finishOutlook(env: Env, url: URL, userId: string, room?: Room) {
  if (url.searchParams.get("error") || !url.searchParams.get("code")) return null;
  const t = await tokenRequest(env, { code: url.searchParams.get("code")!, grant_type: "authorization_code", redirect_uri: `${url.origin}/oauth/microsoft/callback`, scope: SCOPES });
  if (!t.refresh_token) throw new Error("Microsoft sent no refresh token");
  // The id_token came straight from Microsoft's token endpoint over TLS, so reading it without verifying is fine.
  let email: string | null = null;
  try {
    const c = JSON.parse(atob(t.id_token!.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    email = c.email ?? c.preferred_username ?? null;
  } catch {}
  const { cals, main } = await listCalendars(env, t.access_token);
  // Reconnecting an account keeps the calendars chosen before, when they still exist, and another account is added beside it.
  // One saved without its email is taken to be the first account that reconnects.
  const all = await rows<OutlookRow>(env, "outlook", userId);
  const old = all.find((r) => r.account_email === email) ?? all.find((r) => !r.account_email);
  const ids = new Set(cals.map((c) => c.id));
  const busy = old ? (JSON.parse(old.busy_ids) as string[]).filter((id) => ids.has(id)) : [];
  const write = old?.write_id && ids.has(old.write_id) ? old.write_id : old && !old.write_id ? null : main;
  if (!busy.length && main) busy.push(main);
  if (!old) await needBusy(env, userId, null, busy.length);
  await save(env, "outlook", userId, old, ["account_email"], { account_email: email, refresh_token_enc: await seal(env, t.refresh_token),
    access_token_enc: await seal(env, t.access_token), access_expires: Date.now() + t.expires_in * 1000,
    calendars: JSON.stringify(cals), busy_ids: JSON.stringify(busy), write_id: write }, room);
  return userId;
}

async function accessToken(env: Env, r: OutlookRow) {
  if (r.broken_at) throw new UserError(RECONNECT);
  if (r.access_token_enc && r.access_expires > Date.now() + 60_000) return open(env, r.access_token_enc);
  let t;
  try {
    t = await tokenRequest(env, { refresh_token: await open(env, r.refresh_token_enc), grant_type: "refresh_token", scope: SCOPES });
  } catch (e) {
    // invalid_grant: the owner removed access, changed their password, or the token expired. Only reconnecting fixes that.
    if (!String(e).includes("invalid_grant")) throw e;
    await env.DB.prepare("UPDATE outlook_connections SET broken_at = ? WHERE id = ? AND refresh_token_enc = ?").bind(Date.now(), r.id, r.refresh_token_enc).run();
    throw new UserError(RECONNECT);
  }
  // Microsoft usually sends a new refresh token, and the newest one should be kept.
  await env.DB.prepare("UPDATE outlook_connections SET access_token_enc = ?, access_expires = ?, refresh_token_enc = COALESCE(?, refresh_token_enc) WHERE id = ?")
    .bind(await seal(env, t.access_token), Date.now() + t.expires_in * 1000, t.refresh_token ? await seal(env, t.refresh_token) : null, r.id).run();
  return t.access_token;
}

/* Status and choices */

/** Whether a calendar of this account can hold Teams meetings. */
export const canTeams = (r: OutlookRow, calendar = r.write_id) => Boolean((JSON.parse(r.calendars) as Cal[]).find((c) => c.id === calendar)?.teams);

/** Microsoft Teams needs a connected Outlook account whose bookings calendar can hold Teams meetings. */
export async function teamsReady(env: Env, user: User) {
  return outlookConfigured(env) && (await rows<OutlookRow>(env, "outlook", user.id)).some((r) => canTeams(r));
}

export const outlookInfo = (r: OutlookRow) => ({ provider: "outlook", connection_id: r.id, account: r.account_email, needs_reconnect: Boolean(r.broken_at),
  calendars: JSON.parse(r.calendars) as Cal[], busy_calendars: JSON.parse(r.busy_ids) as string[], new_events_calendar: r.write_id, teams_ready: canTeams(r) });

export async function outlookStatus(env: Env, user: User, id?: unknown) {
  if (!outlookConfigured(env)) return { provider: "outlook", configured: false, connected: false };
  const r = await pick<OutlookRow>(env, user, "outlook", id);
  return r ? { ...outlookInfo(r), configured: true, connected: true } : { provider: "outlook", configured: true, connected: false };
}

function known(cals: Cal[], v: unknown) {
  const c = cals.find((x) => x.id === v || x.name === v);
  if (!c) throw new UserError(`There's no calendar called ${String(v)}. Use one of ${cals.map((x) => x.name).join(", ")}.`);
  return c;
}

/** Checks that bookings can be added to one of the account's calendars, and gives its id back. */
export function outlookWritable(r: Pick<OutlookRow, "calendars">, calendar: unknown) {
  const c = known(JSON.parse(r.calendars), calendar);
  if (!c.can_edit) throw new UserError(`You can't add events to ${c.name}`);
  return c.id;
}

/** Chooses which calendars count as busy, and which gets new bookings (or none). The list is fetched fresh from Microsoft first. */
export async function setOutlookCalendars(env: Env, user: User, a: { connection_id?: unknown; busy_calendars?: unknown; new_events_calendar?: unknown }) {
  const r = await pick<OutlookRow>(env, user, "outlook", a.connection_id);
  if (!r) throw new UserError("Connect Outlook first");
  const { cals } = await listCalendars(env, await accessToken(env, r));
  const busy = a.busy_calendars === undefined ? (JSON.parse(r.busy_ids) as string[]).filter((id) => cals.some((c) => c.id === id))
    : Array.isArray(a.busy_calendars) ? [...new Set(a.busy_calendars.map((v) => known(cals, v).id))] : [];
  if (busy.length < 1 || busy.length > 10) throw new UserError("Choose 1 to 10 calendars to check for busy times");
  let write = r.write_id;
  if (a.new_events_calendar === null || a.new_events_calendar === "") write = null;
  else if (a.new_events_calendar !== undefined) write = outlookWritable({ calendars: JSON.stringify(cals) }, a.new_events_calendar);
  if (a.busy_calendars !== undefined) await needBusy(env, user.id, r.id, busy.length);
  await env.DB.prepare("UPDATE outlook_connections SET calendars = ?, busy_ids = ?, write_id = ? WHERE id = ?")
    .bind(JSON.stringify(cals), JSON.stringify(busy), write, r.id).run();
  return outlookStatus(env, user, r.id);
}

/** Forgets the tokens. Microsoft has no endpoint to revoke a refresh token, so the owner removes the app in their account to cut it off there too. */
export async function disconnectOutlook(env: Env, user: User, id?: unknown) {
  const r = await pick<OutlookRow>(env, user, "outlook", id);
  if (r) await remove(env, "outlook", user.id, r.id);
  return { connected: false };
}

/* Busy times */

type Ev = { start: { dateTime: string }; end: { dateTime: string }; isAllDay?: boolean; showAs?: string; isCancelled?: boolean };
const DAY = 86_400_000;

/** Busy ranges from Graph events given in UTC. Free and cancelled events don't count. Whole days are in the owner's timezone. */
export function busyOf(events: Ev[], ownerTz: string) {
  return events.flatMap((e) => {
    if (e.isCancelled || e.showAs === "free") return [];
    const at = (s: string) => Date.parse(s.slice(0, 19) + "Z");
    if (!e.isAllDay) return [{ start: at(e.start.dateTime), end: at(e.end.dateTime) }];
    // A whole day has no zone of its own; round to the nearest date and hold it in the owner's timezone.
    const day = (s: string) => zonedToUtc(Math.floor((at(s) + DAY / 2) / DAY) * DAY, ownerTz);
    return [{ start: day(e.start.dateTime), end: day(e.end.dateTime) }];
  });
}

/* Events */

const body = (user: User, et: EventType, b: Booking, last: string | null) => ({
  // A group event is shared, so its title and notes aren't about one guest.
  subject: et.seats > 1 ? et.title : `${et.title} with ${b.guest_name}`,
  body: { contentType: "text", content: (et.seats > 1 ? [et.description] : [bookingNote(b.location ?? null, user.name, b.guest_name), et.description,
    ...b.answers.map((x) => x.question + "\n" + x.answer), last]).filter(Boolean).join("\n\n") },
  ...((where) => where ? { location: { displayName: where } } : {})((et.seats > 1 ? sharedWhere : calendarWhere)(b.location ?? null)),
  start: { dateTime: new Date(b.start_utc).toISOString().slice(0, 19), timeZone: "UTC" },
  end: { dateTime: new Date(b.end_utc).toISOString().slice(0, 19), timeZone: "UTC" },
  attendees: [{ name: b.guest_name, email: b.guest_email }, ...(b.mates ?? [])].map((p) => ({ emailAddress: { address: p.email, name: p.name }, type: "required" })),
});
// A guest writes the answers, so no pattern is built from them: the body is cut into lines and they're compared as text.
// One pattern over a whole answer can take minutes on a few dozen blank lines.
const LINE_END = /(<br\b[^<>]*>|<\/?(?:div|p|body|font|span)\b[^<>]*>|\r?\n)/;
/** What two lines of one part may have between them. */
const BETWEEN = /^(?:\s|&nbsp;|&#160;|<br\b[^<>]*>|<\/(?:div|p)>\s*<(?:div|p)\b[^<>]*>)*$/;
const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const flat = (text: string) => text.replace(/\s+/g, " ").trim();

/** The body's lines that say something: each one's words as read, and where it sits. */
function linesOf(content: string) {
  let at = 0;
  return content.split(LINE_END).flatMap((raw, i) => {
    const start = at + raw.length - raw.trimStart().length;
    at += raw.length;
    const said = i % 2 ? "" : flat(raw.replace(/<\/?a\b[^<>]*>/g, "").replace(/&(#x?)?(\w+);/g, (all, number, name) => {
      const code = number ? parseInt(name, number === "#" ? 10 : 16) : NaN;
      return code <= 0x10ffff ? String.fromCodePoint(code) : ENTITY[name] ?? all;
    }));
    return said ? [{ said, start, end: start + raw.trim().length }] : [];
  });
}

/** A guest's answers and link line out of a body, every other byte as it came. A part goes only where it's there as whole
 * lines and once. One that's there some other way stays, and is logged without its words. */
function dropGuestParts(content: string, { answers, lang }: NonNullable<Shared["first"]>) {
  let out = content, missed = 0;
  const drop = (find: (said: string[]) => number[], size: number, there: (said: string) => boolean) => {
    const lines = linesOf(out), found = find(lines.map((l) => l.said));
    const part = found.length === 1 ? lines.slice(found[0], found[0]! + size) : [];
    if (part.length && part.every((l, i) => !i || BETWEEN.test(out.slice(part[i - 1]!.end, l.start)))) out = out.slice(0, part[0]!.start) + out.slice(part.at(-1)!.end);
    else if (lines.some((l) => there(l.said))) missed++;
  };
  for (const x of answers) {
    const want = (x.question + "\n" + x.answer).split("\n").map(flat).filter(Boolean), needle = `\n${want.join("\n")}\n`;
    // Where it starts, up to two places, as a line number.
    drop((said) => {
      const all = `\n${said.join("\n")}\n`, first = all.indexOf(needle);
      const places = first < 0 ? [] : [first, all.indexOf(needle, first + 1)].filter((i) => i >= 0);
      return places.map((i) => all.slice(0, i).split("\n").length - 1);
    }, want.length, (said) => said.includes(want[0]!));
  }
  for (const [before, after] of inLang(lang, () => [say("Move or cancel at {url}", { url: "\0" }), say("Cancel at {url}", { url: "\0" })]).map((line) => line.split("\0"))) {
    const isLine = (said: string) => said.startsWith(before!) && said.endsWith(after!) && /^https?:\/\/\S+\/manage\/[\w-]{32}$/.test(said.slice(before!.length, said.length - after!.length));
    drop((said) => said.flatMap((l, i) => isLine(l) ? [i] : []), 1, (said) => said.includes(before!) && said.includes("/manage/"));
  }
  if (missed) console.error("outlook entry: a guest's part not found for sure, left as it was", missed);
  return out;
}
const eventPath = (ref: string) => "/me/events/" + encodeURIComponent(ref.slice(PREFIX.length));

/** What calendar.ts asks of one Outlook account. */
export function outlookAccount(env: Env, r: OutlookRow): Account {
  return {
    async busy(user, fromMs, toMs) {
      const token = await accessToken(env, r);
      const all = await Promise.all((JSON.parse(r.busy_ids) as string[]).map(async (id) => {
        // calendarView lists each repeat as its own event, so repeats are covered.
        let next: string | null = `/me/calendars/${encodeURIComponent(id)}/calendarView?` + new URLSearchParams({
          startDateTime: new Date(fromMs).toISOString(), endDateTime: new Date(toMs).toISOString(),
          $select: "start,end,isAllDay,showAs,isCancelled", $top: "500" });
        const events: Ev[] = [];
        for (let page = 0; next; page++) {
          // Fail closed: past this many pages something is wrong, and guessing could double-book.
          if (page === 20) throw new Error("Outlook sent too many pages of events");
          const res = await graph(env, token, next, { headers: { prefer: 'outlook.timezone="UTC"' } });
          if (res.status === 404) throw new Error(`Outlook calendar ${id} is gone`);
          const j = (await res.json()) as { value: Ev[]; "@odata.nextLink"?: string };
          events.push(...j.value);
          next = j["@odata.nextLink"] ?? null;
        }
        return busyOf(events, user.timezone);
      }));
      return all.flat();
    },
    async createEvent(user, et, b, calendar) {
      const teams = b.location?.kind === "teams";
      const res = await graph(env, await accessToken(env, r), `/me/calendars/${encodeURIComponent(calendar)}/events`, {
        method: "POST",
        // Microsoft adds one event per transactionId, so a retry can't make a second.
        body: JSON.stringify({ ...body(user, et, b, await inviteLine(env, user, et, b)), ...(b.guests_hidden ? { hideAttendees: true } : {}), transactionId: b.id, ...(teams ? { isOnlineMeeting: true, onlineMeetingProvider: "teamsForBusiness" } : {}) }),
      });
      if (res.status === 404) throw new Refused("Outlook bookings calendar is gone");
      const ev = (await res.json()) as { id: string; start?: { dateTime: string }; onlineMeeting?: { joinUrl?: string } };
      // An earlier try's event comes back as it was, so a booking moved since is moved there too.
      if (ev.start && ev.start.dateTime.slice(0, 19) !== new Date(b.start_utc).toISOString().slice(0, 19)) await this.moveEvent!(user, PREFIX + ev.id, b.start_utc, b.end_utc, movesUsed(b) ? b : undefined);
      return { id: PREFIX + ev.id, meetUrl: ev.onlineMeeting?.joinUrl ?? null };
    },
    // Microsoft sends the guest the update or cancellation itself, since they're invited to the event.
    async moveEvent(_user, ref, startMs, endMs, noMoves) {
      const token = await accessToken(env, r);
      // As Google. The body goes back as it came, so a Teams join block stays.
      const had = noMoves && await graph(env, token, eventPath(ref) + "?$select=body")
        .then((res) => res.ok ? res.json() as Promise<{ body: { contentType: string; content: string } }> : null).catch(() => null);
      await graph(env, token, eventPath(ref), { method: "PATCH", body: JSON.stringify({
        start: { dateTime: new Date(startMs).toISOString().slice(0, 19), timeZone: "UTC" }, end: { dateTime: new Date(endMs).toISOString().slice(0, 19), timeZone: "UTC" },
        ...(had?.body ? { body: { contentType: had.body.contentType, content: dropMoveWords(had.body.content, noMoves!.guest_lang) } } : {}) }) });
    },
    async setGuests(_user, ref, guests, _quiet, hide, shared?: Shared) {
      const token = await accessToken(env, r);
      // As Google. A Teams body also holds the join block, so it goes back as it came, less the first guest's own lines.
      // Whatever link is left is broken.
      let text: object = shared ? { ...(shared.title === undefined ? {} : { subject: shared.title, body: { contentType: "text", content: shared.notes } }), ...(shared.where === undefined ? {} : { location: { displayName: shared.where } }) } : {};
      if (shared?.teams) {
        const res = await graph(env, token, eventPath(ref) + "?$select=body");
        if (!res.ok) throw new Error("Outlook event not read: " + res.status);
        const had = ((await res.json()) as { body: { contentType: string; content: string } }).body;
        const content = dropInviteLink(dropGuestParts(had.content, shared.first ?? { answers: [], lang: null }));
        text = { subject: shared.title, ...(content === had.content ? {} : { body: { contentType: had.contentType, content } }) };
      }
      const res = await graph(env, token, eventPath(ref), { method: "PATCH",
        body: JSON.stringify({ attendees: guests?.map((g) => ({ emailAddress: { address: g.email, name: g.name }, type: "required" })), ...(hide ? { hideAttendees: true } : {}), ...text }) });
      if (res.status === 404) return "gone";
    },
    async deleteEvent(_user, ref) {
      await graph(env, await accessToken(env, r), eventPath(ref), { method: "DELETE" });
    },
  };
}
