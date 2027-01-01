// CalDAV calendars: iCloud, Fastmail, Nextcloud and any other server that speaks CalDAV.
// The owner gives the server's address, their username and an app password, which is stored encrypted with TOKEN_KEY.
import { hosted } from "../auth/auth.ts";
import type { Booking, Env, EventType, Room, User, Shared } from "../bookings/booking.ts";
import { overLimit, UserError } from "../bookings/booking.ts";
import { needBusy, pick, RECONNECT, Refused, remove, rows, save, type Account } from "./connections.ts";
import { publicUrl } from "../mail/address.ts";
import { fold, icsText, icsTime } from "../mail/email.ts";
import { bookingNote, calendarWhere, sharedWhere } from "../events/location.ts";
import { open, seal } from "../shared/seal.ts";
import { calendarBusy } from "../slots/slots.ts";

export const caldavConfigured = (env: Env) => Boolean(env.TOKEN_KEY);
/** Event ids made here start with this, so moving and deleting know which calendar holds them. */
export const PREFIX = "caldav:";

export type CaldavRow = { id: string; user_id: string; server_url: string; username: string; password_enc: string; calendars: string; busy_urls: string; write_url: string | null; broken_at: number | null; held_urls: string };
type Cal = { url: string; name: string; writable: boolean };

/* Talking to the server */

/** Every address the server hands back, and every redirect, is held to the same rule: a public https name, so the app password never goes out in the clear or to a private network. */
async function dav(env: Env, auth: string, method: string, url: string, body?: string, headers: Record<string, string> = {}) {
  for (let hops = 0; ; hops++) {
    const res = await fetch(checkServer(env, url), {
      method, body, redirect: "manual", signal: AbortSignal.timeout(15_000),
      headers: { authorization: auth, ...(body ? { "content-type": method === "PUT" ? "text/calendar; charset=utf-8" : "application/xml; charset=utf-8" } : {}), ...headers },
    });
    const to = res.headers.get("location");
    if (res.status < 300 || res.status > 399 || !to) return res;
    if (hops >= 5) throw new UserError("The server redirected too many times. Check the address.");
    url = new URL(to, url).toString();
  }
}

/** The body as text, or null once it's over max bytes, so a server can't make us read without end. */
export async function readText(res: Pick<Response, "body">, max: number) {
  if (!res.body) return "";
  const text = new TextDecoder(), reader = res.body.getReader();
  let out = "", size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out + text.decode();
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    out += text.decode(value, { stream: true });
  }
}

const basic = (user: string, pass: string) => "Basic " + btoa(String.fromCharCode(...new TextEncoder().encode(user + ":" + pass)));
const authOf = async (env: Env, r: CaldavRow) => basic(r.username, await open(env, r.password_enc));

/** Server answers are XML with any namespace prefix. These read just what we need. */
const decode = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#13;/g, "\r").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, "&");
const tags = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, "g"))].map((m) => m[1]);
const has = (xml: string, name: string) => new RegExp(`<(?:[\\w-]+:)?${name}[\\s/>]`).test(xml);
const hrefIn = (xml: string) => decode(tags(xml, "href")[0]?.trim() ?? "");

/** The most text read when finding calendars, and the most calendars one connection checks. */
const MAX_LIST = 2_000_000;
const MAX_CALENDARS = 50;

/** The server turned down the username and app password, so trying another address won't help. */
class BadLogin extends UserError {}

async function propfind(env: Env, auth: string, url: string, depth: 0 | 1, props: string) {
  const res = await dav(env, auth, "PROPFIND", url,
    `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>${props}</d:prop></d:propfind>`,
    { depth: String(depth) });
  if (res.status === 401 || res.status === 403) throw new BadLogin("The server didn't accept that username and app password");
  if (res.status !== 207) throw new UserError(`The server answered ${res.status}. Check the address.`);
  const xml = await readText(res, MAX_LIST);
  if (xml === null) throw new UserError("The server's answer is too long");
  return { xml, base: res.url || url };
}

function checkServer(env: Env, v: unknown) {
  const url = String(v ?? "").trim();
  // Plain http only for local testing, when the server's settings allow it.
  if (env.CALDAV_ALLOW_HTTP && URL.canParse(url) && new URL(url).protocol === "http:") return new URL(url).toString();
  // On your own server, a calendar may be on a port of its own.
  return publicUrl(url, env, "The server's address", !hosted(env)).toString();
}

/** Finds the owner's calendars: principal, then calendar home, then the calendars in it. */
async function discover(env: Env, server: string, auth: string): Promise<Cal[]> {
  let start = server;
  let p = await propfind(env, auth, start, 0, "<d:current-user-principal/>").catch(async (e) => {
    if (!(e instanceof UserError) || e instanceof BadLogin) throw e;
    start = new URL("/.well-known/caldav", server).toString();
    return propfind(env, auth, start, 0, "<d:current-user-principal/>");
  });
  const principal = hrefIn(tags(p.xml, "current-user-principal")[0] ?? "");
  if (!principal) throw new UserError("That address doesn't look like a CalDAV server");
  p = await propfind(env, auth, new URL(principal, p.base).toString(), 0, "<c:calendar-home-set/>");
  const home = hrefIn(tags(p.xml, "calendar-home-set")[0] ?? "");
  if (!home) throw new UserError("We couldn't find your calendars on that server");
  const homeUrl = new URL(home, p.base).toString();
  p = await propfind(env, auth, homeUrl, 1, "<d:resourcetype/><d:displayname/><c:supported-calendar-component-set/><d:current-user-privilege-set/>");
  return tags(p.xml, "response").flatMap((r) => {
    if (!has(tags(r, "resourcetype")[0] ?? "", "calendar")) return [];
    const comps = tags(r, "supported-calendar-component-set")[0];
    if (comps && !/name="VEVENT"/i.test(comps)) return [];
    const privs = tags(r, "current-user-privilege-set")[0];
    // Checked now, so a calendar we could never read is refused here and not after it's connected.
    const url = checkServer(env, new URL(hrefIn(r), p.base));
    return [{ url, name: decode(tags(r, "displayname")[0]?.trim() || "") || decodeURIComponent(url.split("/").filter(Boolean).pop() ?? url), writable: !privs || /(?:^|[<:])(?:write|write-content|all)[\s/>]/.test(privs) }];
  });
}

/* Connecting */

export function caldavInfo(r: CaldavRow) {
  const calendars = JSON.parse(r.calendars) as Cal[], busy = JSON.parse(r.busy_urls) as string[], held = JSON.parse(r.held_urls) as string[];
  return { provider: "caldav", connection_id: r.id, server: r.server_url, account: r.username, needs_reconnect: Boolean(r.broken_at),
    calendars, busy_calendars: busy, new_events_calendar: r.write_url,
    // Busy calendars whose last check had events that couldn't be read exactly; all the time those may cover is held.
    unreadable_events_in: calendars.filter((c) => busy.includes(c.url) && held.includes(c.url)).map((c) => c.name) };
}

export async function caldavStatus(env: Env, user: User, id?: unknown) {
  if (!caldavConfigured(env)) return { provider: "caldav", configured: false, connected: false };
  const r = await pick<CaldavRow>(env, user, "caldav", id);
  return r ? { ...caldavInfo(r), configured: true, connected: true } : { provider: "caldav", configured: true, connected: false };
}

function known(cals: Cal[], v: unknown) {
  const c = cals.find((x) => x.url === v || x.name === v);
  if (!c) throw new UserError(`There's no calendar called ${String(v)}. Use one of ${cals.map((x) => x.name).join(", ")}.`);
  return c;
}

/** Checks that bookings can be added to one of the account's calendars, and gives its address back. */
export function caldavWritable(r: CaldavRow, calendar: unknown) {
  const c = known(JSON.parse(r.calendars), calendar);
  if (!c.writable) throw new UserError(`You can't add events to ${c.name}`);
  return c.url;
}

/** Checks the login, finds the calendars and saves the connection. On a new account every calendar counts as busy, and the first one you can edit gets bookings. The same account keeps its choices. */
export async function connectCaldav(env: Env, user: User, a: { server_url?: unknown; username?: unknown; password?: unknown }, room?: Room) {
  if (!caldavConfigured(env)) throw new UserError(hosted(env) ? "iCloud and other calendars aren't ready yet" : "Add TOKEN_KEY to the server's settings to connect a calendar");
  const server = checkServer(env, a.server_url);
  const username = String(a.username ?? "").trim(), password = String(a.password ?? "").trim();
  if (!username || username.length > 200) throw new UserError("Enter your username, usually your email address");
  if (!password || password.length > 200) throw new UserError("Enter an app password. For iCloud, make one at account.apple.com.");
  if (await overLimit(env.DB, "caldav:" + user.id, 10, 10)) throw new UserError("Too many tries. Wait a few minutes and try again.", 429);
  const cals = await discover(env, server, basic(username, password)).catch((e) => {
    if (e instanceof BadLogin) throw e;
    // One answer for every other failure, so this can't be used to find out what runs at an address.
    console.error("caldav connect failed", e);
    throw new UserError("We couldn't find a calendar server at that address. Check it and try again.");
  });
  if (!cals.length) throw new UserError("We found no calendars on that account");
  // Refused rather than cut short: a calendar left out would let guests book over it.
  if (cals.length > MAX_CALENDARS) throw new UserError(`That account has more than ${MAX_CALENDARS} calendars, which is too many to check`);
  const mine = (r: CaldavRow) => r.server_url === server && r.username === username;
  const old = (await rows<CaldavRow>(env, "caldav", user.id)).find(mine);
  const kept = old ? (JSON.parse(old.busy_urls) as string[]).filter((u) => cals.some((c) => c.url === u)) : [];
  const busy = kept.length ? kept : cals.map((c) => c.url);
  if (!old) await needBusy(env, user.id, null, busy.length);
  const write = old && (!old.write_url || cals.some((c) => c.url === old.write_url)) ? old.write_url : cals.find((c) => c.writable)?.url ?? null;
  await save(env, "caldav", user.id, old, ["server_url", "username"], { server_url: server, username, password_enc: await seal(env, password),
    calendars: JSON.stringify(cals), busy_urls: JSON.stringify(busy), write_url: write, held_urls: "[]" }, room);
  return caldavStatus(env, user, (await rows<CaldavRow>(env, "caldav", user.id)).find(mine)?.id);
}

/** Chooses which of the found calendars count as busy, and which gets new bookings (or none). */
export async function setCaldavCalendars(env: Env, user: User, a: { connection_id?: unknown; busy_calendars?: unknown; new_events_calendar?: unknown }) {
  const r = await pick<CaldavRow>(env, user, "caldav", a.connection_id);
  if (!r) throw new UserError("Connect a CalDAV calendar first");
  const cals = JSON.parse(r.calendars) as Cal[];
  const busy = a.busy_calendars === undefined ? JSON.parse(r.busy_urls) as string[]
    : Array.isArray(a.busy_calendars) ? [...new Set(a.busy_calendars.map((v) => known(cals, v).url))] : [];
  if (busy.length < 1) throw new UserError("Choose at least one calendar to check for busy times");
  let write = r.write_url;
  if (a.new_events_calendar === null || a.new_events_calendar === "") write = null;
  else if (a.new_events_calendar !== undefined) write = caldavWritable(r, a.new_events_calendar);
  if (a.busy_calendars !== undefined) await needBusy(env, user.id, r.id, busy.length);
  await env.DB.prepare("UPDATE caldav_connections SET busy_urls = ?, write_url = ? WHERE id = ?").bind(JSON.stringify(busy), write, r.id).run();
  return caldavStatus(env, user, r.id);
}

export async function disconnectCaldav(env: Env, user: User, id?: unknown) {
  const r = await pick<CaldavRow>(env, user, "caldav", id);
  if (r) await remove(env, "caldav", user.id, r.id);
  return { connected: false };
}

/* Reading busy times */

async function busyTimes(env: Env, user: User, r: CaldavRow, fromMs: number, toMs: number) {
  if (r.broken_at) throw new UserError(RECONNECT);
  const auth = await authOf(env, r);
  const range = `start="${icsTime(fromMs)}" end="${icsTime(toMs)}"`;
  const body = `<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
<d:prop><c:calendar-data><c:expand ${range}/></c:calendar-data></d:prop>
<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range ${range}/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
  const one = async (url: string) => {
    const res = await dav(env, auth, "REPORT", url, body, { depth: "1" });
    if (res.status === 401) {
      // The app password was revoked or changed. Only connecting again fixes that.
      await env.DB.prepare("UPDATE caldav_connections SET broken_at = ? WHERE id = ? AND password_enc = ?").bind(Date.now(), r.id, r.password_enc).run();
      throw new UserError(RECONNECT);
    }
    // Fail closed: if the server can't say what's busy, showing times could double-book.
    if (res.status !== 207) throw new Error(`CalDAV busy check answered ${res.status} for a calendar of ${r.id}`);
    // The server is asked to expand repeats; the engine expands any it sent whole, and holds all the time an event it can't read exactly may cover.
    return { url, ...reportBusy(await readText(res, MAX_REPORT), user.timezone, fromMs, toMs) };
  };
  // Five at a time, so an account with many calendars doesn't send its server a burst on every lookup.
  const urls = JSON.parse(r.busy_urls) as string[], all: Awaited<ReturnType<typeof one>>[] = [];
  for (let i = 0; i < urls.length; i += 5) all.push(...(await Promise.all(urls.slice(i, i + 5).map(one))));
  const held = JSON.stringify(all.filter((c) => c.held).map((c) => c.url));
  if (held !== r.held_urls) await env.DB.prepare("UPDATE caldav_connections SET held_urls = ? WHERE id = ? AND password_enc = ?").bind(held, r.id, r.password_enc).run();
  return all.flatMap((c) => c.busy);
}

/** The most REPORT text read for one calendar, so a server can't make every lookup parse without end. */
const MAX_REPORT = 5_000_000;

/** Busy times in one calendar's REPORT answer. Its events, one per calendar-data block, go to the engine in one call so they share one repeat budget. */
export function reportBusy(xml: string | null, tz: string, fromMs: number, toMs: number) {
  // Too much text to read in time: hold the whole range, so it neither frees time nor takes the booking page down.
  if (xml === null || xml.length > MAX_REPORT) return { busy: [{ start: fromMs, end: toMs }], held: true };
  const read = calendarBusy(tags(xml, "calendar-data").map(decode).join("\r\n"), tz, fromMs, toMs);
  return { busy: read.busy, held: read.held > 0 };
}

/* Writing bookings */

const eventFile = (env: Env, user: User, et: EventType, b: Booking, uid: string) => [
  "BEGIN:VCALENDAR", "VERSION:2.0", `PRODID:-//${icsText(env.APP_NAME)}//EN`, "BEGIN:VEVENT",
  `UID:${uid}`, "SEQUENCE:0", `DTSTAMP:${icsTime(Date.now())}`, `DTSTART:${icsTime(b.start_utc)}`, `DTEND:${icsTime(b.end_utc)}`,
  // A group event is shared, so its title and notes aren't about one guest.
  `SUMMARY:${icsText(et.seats > 1 ? et.title : `${et.title} with ${b.guest_name}`)}`,
  `DESCRIPTION:${icsText((et.seats > 1 ? [et.description] : [bookingNote(b.location ?? null, user.name, b.guest_name), et.description, `${b.guest_name} <${b.guest_email}>`,
    ...b.answers.map((x) => x.question + "\n" + x.answer)]).filter(Boolean).join("\n\n"))}`,
  ...((where) => where ? [`LOCATION:${icsText(where)}`] : [])((et.seats > 1 ? sharedWhere : calendarWhere)(b.location ?? null)),
  "STATUS:CONFIRMED", "END:VEVENT", "END:VCALENDAR",
].map(fold).join("\r\n") + "\r\n";

/** The stored event file with its times and SEQUENCE changed. Only the VEVENT is touched: a calendar app may have added a VTIMEZONE whose own DTSTART must stay. */
export function movedEvent(text: string, startMs: number, endMs: number) {
  const a = text.indexOf("BEGIN:VEVENT"), z = text.indexOf("END:VEVENT", a);
  if (a < 0 || z < 0) throw new Error("CalDAV event has no VEVENT");
  const lines = text.slice(a, z).replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const seq = Number(lines.find((l) => l.startsWith("SEQUENCE:"))?.slice(9) ?? 0) + 1;
  const ev = lines.map((l) => /^DTSTART[;:]/.test(l) ? `DTSTART:${icsTime(startMs)}`
    : /^DTEND[;:]/.test(l) ? `DTEND:${icsTime(endMs)}`
    : /^SEQUENCE:/.test(l) ? `SEQUENCE:${seq}` : l);
  return text.slice(0, a) + ev.map(fold).join("\r\n") + text.slice(z);
}

/** The stored event file with the title, notes and place everyone on it may read. Only the VEVENT's own lines change: an alarm inside it has a description of its own. */
export function sharedEvent(text: string, shared: Shared) {
  const a = text.search(/^BEGIN:VEVENT/m), z = text.slice(a).search(/^END:VEVENT/m) + a;
  if (a < 0 || z < a) throw new Error("CalDAV event has no VEVENT");
  // X-ALT-DESC and Apple's map entry are copies a calendar app keeps of the notes and the place.
  const ours = new RegExp(`^(${[...(shared.title === undefined ? [] : ["SUMMARY", "DESCRIPTION", "X-ALT-DESC"]), ...(shared.where === undefined ? [] : ["LOCATION", "X-APPLE-STRUCTURED-LOCATION"])].join("|")})[;:]`, "i");
  let inside = 0;
  const [begin, ...kept] = text.slice(a, z).replace(/\r?\n[ \t]/g, "").split(/\r?\n/).filter((l) => {
    if (/^BEGIN:/i.test(l)) inside++;
    else if (/^END:/i.test(l)) inside--;
    else return inside > 1 || !ours.test(l);
    return true;
  });
  const fresh = [...(shared.title === undefined ? [] : [`SUMMARY:${icsText(shared.title)}`]), ...(shared.notes ? [`DESCRIPTION:${icsText(shared.notes)}`] : []), ...(shared.where ? [`LOCATION:${icsText(shared.where)}`] : [])];
  // The slice ends in a line break, so the last line kept is empty.
  return text.slice(0, a) + [begin!, ...fresh, ...kept].map(fold).join("\r\n") + text.slice(z);
}

/** The event's address, only if it's on the server now connected. After reconnecting elsewhere, the old server mustn't get the new login. */
const ownUrl = (r: CaldavRow, ref: string) => {
  const url = ref.slice(PREFIX.length);
  return (JSON.parse(r.calendars) as Cal[]).some((c) => new URL(c.url).origin === new URL(url).origin) ? url : null;
};

async function must(res: Response, what: string) {
  if (!res.ok && res.status !== 404 && res.status !== 410) throw new Error(`CalDAV ${what} answered ${res.status}`);
  return res;
}

const fileUrl = (b: Booking, calendar: string) => new URL(encodeURIComponent(`${b.id}@booking`) + ".ics", calendar.endsWith("/") ? calendar : calendar + "/").toString();

/** What calendar.ts asks of one CalDAV account. Its events carry no guest list. */
export const caldavAccount = (env: Env, r: CaldavRow): Account => ({
  busy: (user, fromMs, toMs) => busyTimes(env, user, r, fromMs, toMs),
  async createEvent(user, et, b, calendar) {
    if (r.broken_at) throw new UserError(RECONNECT);
    const uid = `${b.id}@booking`, url = fileUrl(b, calendar);
    const auth = await authOf(env, r), file = eventFile(env, user, et, b, uid);
    let res = await dav(env, auth, "PUT", url, file, { "if-none-match": "*" });
    // 412: this booking's file is already there, from a try whose answer never came. The booking may have moved since.
    if (res.status === 412) res = await dav(env, auth, "PUT", url, file);
    if (!res.ok) throw new (res.status < 500 ? Refused : Error)(`CalDAV add event answered ${res.status}`);
    return { id: PREFIX + url, meetUrl: null };
  },
  async moveEvent(_user, ref, startMs, endMs) {
    const url = ownUrl(r, ref);
    if (!url) return;
    const auth = await authOf(env, r);
    const got = await dav(env, auth, "GET", url);
    if (got.status === 404) return;
    if (!got.ok) throw new Error(`CalDAV read event answered ${got.status}`);
    const moved = movedEvent(await got.text(), startMs, endMs);
    const etag = got.headers.get("etag");
    await must(await dav(env, auth, "PUT", url, moved, etag ? { "if-match": etag } : {}), "move event");
  },
  // No guest list is written: a server could send mail for one. A shared entry's words are all that changes.
  async setGuests(_user, ref, _guests, _quiet, _hide, shared) {
    const url = shared && ownUrl(r, ref);
    if (!url) return;
    const auth = await authOf(env, r);
    // A place written alone is left for the retry when the entry changed in between.
    for (let again = shared.title !== undefined; ; again = false) {
      const got = await dav(env, auth, "GET", url);
      if (got.status === 404 || got.status === 410) return "gone";
      if (!got.ok) throw new Error(`CalDAV read event answered ${got.status}`);
      const text = sharedEvent(await got.text(), shared), etag = got.headers.get("etag");
      const put = await dav(env, auth, "PUT", url, text, etag ? { "if-match": etag } : {});
      // Changed between the read and the write: read it once more.
      if (put.status !== 412 || !again) return void await must(put, "update event");
    }
  },
  async forgetEvent(b, calendar) {
    await must(await dav(env, await authOf(env, r), "DELETE", fileUrl(b, calendar)), "remove event");
  },
  async deleteEvent(_user, ref) {
    const url = ownUrl(r, ref);
    if (url) await must(await dav(env, await authOf(env, r), "DELETE", url), "remove event");
  },
});
