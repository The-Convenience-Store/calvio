// The owner's calendar accounts together: any number of Google, Outlook and CalDAV ones.
import { UserError, type Booking, type Calendar, type Env, type EventType, type User } from "../bookings/booking.ts";
import { PREFIX as CALDAV, caldavAccount, caldavConfigured, caldavInfo, caldavWritable, type CaldavRow } from "./caldav.ts";
import { MAX_ACCOUNTS, Refused, rows, TABLES, type Account, type Kind } from "./connections.ts";
import { googleAccount, googleConfigured, googleInfo, googleWritable, meetReady, type GoogleRow } from "./google.ts";
import { PREFIX as OUTLOOK, canTeams, outlookAccount, outlookConfigured, outlookInfo, outlookWritable, teamsReady, type OutlookRow } from "./outlook.ts";
import { zoomMeetings, zoomReady } from "./zoom.ts";
import { mailLink } from "../mail/email.ts";

type Conn = { kind: "google"; row: GoogleRow } | { kind: "outlook"; row: OutlookRow } | { kind: "caldav"; row: CaldavRow };

const account = (env: Env, c: Conn): Account => c.kind === "google" ? googleAccount(env, c.row) : c.kind === "outlook" ? outlookAccount(env, c.row) : caldavAccount(env, c.row);
/** The calendar in the account that gets its bookings, or null for none. */
const own = (c: Conn) => c.kind === "caldav" ? c.row.write_url : c.row.write_id;

/** Every account, Google then Outlook then CalDAV, oldest first. */
const load = async (env: Env, userId: string) =>
  (await Promise.all((["google", "outlook", "caldav"] as const).map(async (kind) => (await rows(env, kind, userId)).map((row) => ({ kind, row }) as Conn)))).flat();

/** Which meeting locations can be made right now: Google Meet needs Google Calendar, and Teams needs Outlook. */
export async function readyPlaces(env: Env, user: User) {
  const [meet, teams] = await Promise.all([meetReady(env, user), teamsReady(env, user)]);
  return { meet, teams };
}

/** An event type with several places, without those that can't be made right now, such as Google Meet once its calendar is disconnected.
 * When none is left it keeps its first, as a type with one place does. */
export async function livePlaces(env: Env, user: User, et: EventType): Promise<EventType> {
  if (!et.places) return et;
  const [{ meet, teams }, zoom] = await Promise.all([readyPlaces(env, user), zoomReady(env, user)]);
  const live = et.places.filter((p) => ({ google_meet: meet, teams, zoom } as Record<string, boolean>)[p.kind] ?? true);
  return { ...et, location: live[0] ?? et.location, places: live.length > 1 ? live : undefined };
}

/** Where a booking's event could go, best first: the event type's choice, the owner's default, then every account in order.
 * Meet links only come from Google and Teams links from Outlook, so those bookings try accounts that can make the link first. */
function targets(conns: Conn[], user: User, choice: EventType["write_calendar"], place?: string) {
  const picked = conns.find((c) => c.row.id === choice?.connection_id), main = conns.filter((c) => c.row.id === user.write_connection);
  const all = [...(picked ? [{ c: picked, calendar: choice!.calendar_id as string | null }] : []), ...[...main, ...conns].map((c) => ({ c, calendar: own(c) }))]
    .filter((t, i, list) => t.calendar && list.findIndex((o) => o.c === t.c && o.calendar === t.calendar) === i) as { c: Conn; calendar: string }[];
  const links = ({ c, calendar }: (typeof all)[number]) => place === "google_meet" ? c.kind === "google" : place === "teams" ? c.kind === "outlook" && canTeams(c.row, calendar) : true;
  return [...all.filter(links), ...all.filter((t) => !links(t))];
}

/** Whether an invite shows guests to each other: only Google and Outlook invite them, and not when the type hides them. */
export async function guestsSee(env: Env, user: User, et: EventType) {
  if (et.hide_guests) return false;
  const first = targets(await load(env, user.id), user, et.write_calendar, et.location?.kind)[0];
  return first !== undefined && first.c.kind !== "caldav";
}

/** Busy times come from every connected account. New events go where targets() says. Moves and removals go to the account that holds the event. */
export function ownerCalendar(env: Env): Calendar {
  // Accounts read ahead for several people, each used once.
  const read = new Map<string, Conn[]>();
  const holder = async (user: User, eventId: string, connection?: string | null) => {
    const kind: Kind = eventId.startsWith(CALDAV) ? "caldav" : eventId.startsWith(OUTLOOK) ? "outlook" : "google";
    const [found, b] = await Promise.all([rows<{ id: string }>(env, kind, user.id),
      connection ? { id: connection } : env.DB.prepare("SELECT calendar_connection AS id FROM bookings WHERE user_id = ? AND calendar_event_id = ? AND calendar_connection IS NOT NULL LIMIT 1").bind(user.id, eventId).first<{ id: string }>()]);
    // An only account is tried whatever the booking says, as it may be the same one connected again. A booking that names none is from when there was one of each.
    const row = found.find((r) => r.id === b?.id) ?? (found.length === 1 || !b ? found[0] : undefined);
    if (!row && found.length) throw new Error("The account holding this event isn't connected any more");
    return row && account(env, { kind, row } as Conn);
  };
  return {
    zoom: zoomMeetings(env),
    async ready(users) {
      const kinds = ["google", "outlook", "caldav"] as const;
      const found = await env.DB.batch(users.flatMap((u) => kinds.map((k) => env.DB.prepare(`SELECT * FROM ${TABLES[k]} WHERE user_id = ? ORDER BY created_at, rowid`).bind(u.id))));
      users.forEach((u, i) => read.set(u.id, kinds.flatMap((kind, j) => found[i * 3 + j].results.map((row) => ({ kind, row }) as Conn))));
    },
    async busy(user, fromMs, toMs) {
      const conns = read.get(user.id) ?? await load(env, user.id);
      read.delete(user.id);
      // Every account is asked even when one fails, so each learns whether it still works. Then it fails closed: leaving an account out could double-book.
      const all = await Promise.allSettled(conns.map((c) => account(env, c).busy(user, fromMs, toMs)));
      const failed = all.filter((r) => r.status === "rejected").map((r) => r.reason);
      if (failed.length) throw failed.find((e) => e instanceof UserError) ?? failed[0];
      return all.flatMap((r) => r.status === "fulfilled" ? r.value : []);
    },
    async createEvent(user, et, b) {
      let last: unknown;
      for (const { c, calendar } of targets(await load(env, user.id), user, et.write_calendar, b.location?.kind)) {
        try {
          return { ...await account(env, c).createEvent(user, et, b, calendar), connection: c.row.id };
        } catch (e) {
          // Only when it surely wasn't added, or the guest could be invited twice.
          if (!(e instanceof UserError || e instanceof Refused)) throw e;
          console.error("event not added, trying the next calendar", b.id, c.row.id, e);
          last = e;
        }
      }
      if (last) throw last;
      return null;
    },
    // Any account it could have gone to is asked: a calendar that doesn't have it says so, which is fine. Outlook has no id of ours to ask by.
    forgetEvent: async (user, et, b) => {
      for (const { c, calendar } of targets(await load(env, user.id), user, et.write_calendar)) await account(env, c).forgetEvent?.(b, calendar);
    },
    moveEvent: async (user, id, startMs, endMs, noMoves) => { await (await holder(user, id))?.moveEvent(user, id, startMs, endMs, noMoves); },
    deleteEvent: async (user, id, quiet, connection) => { await (await holder(user, id, connection))?.deleteEvent(user, id, quiet); },
    // CalDAV events carry no guest list: only a shared entry's words change there.
    // No account holds it any more: the entry is out of reach, as good as gone.
    async setGuests(user, id, guests, quiet, hide, shared) {
      const account = await holder(user, id);
      return account ? account.setGuests?.(user, id, guests, quiet, hide, shared) : "gone";
    },
    async tellLink(bookingId, run) {
      const had = await env.DB.prepare("SELECT 1 FROM bookings b JOIN emails e ON e.to_addr = b.guest_email AND instr(e.mail, json_extract(b.location, '$.join_url')) WHERE b.id = ?").bind(bookingId).first();
      if (!had) await mailLink(env, bookingId, run);
    },
  };
}

/** Every connected account with its calendars, and which one gets new bookings. */
export async function listCalendars(env: Env, user: User) {
  const conns = await load(env, user.id);
  const first = targets(conns.filter((c) => !c.row.broken_at), user, null)[0];
  return {
    can_connect: { google: googleConfigured(env), outlook: outlookConfigured(env), caldav: caldavConfigured(env) },
    max_accounts: MAX_ACCOUNTS,
    meet_ready: googleConfigured(env) && conns.some((c) => c.kind === "google"),
    teams_ready: outlookConfigured(env) && conns.some((c) => c.kind === "outlook" && canTeams(c.row)),
    calendars: conns.map((c) => ({ ...(c.kind === "google" ? googleInfo(c.row) : c.kind === "outlook" ? outlookInfo(c.row) : caldavInfo(c.row)), gets_new_bookings: c === first?.c })),
  };
}

/** Checks a choice of account and calendar for new bookings. Without a calendar it's the one the account already uses. */
async function writable(env: Env, user: User, a: { connection_id?: unknown; calendar_id?: unknown }) {
  const c = (await load(env, user.id)).find((x) => x.row.id === a.connection_id);
  if (!c) throw new UserError("No such calendar connection. list_calendars shows them.", 404);
  const id = a.calendar_id ?? own(c);
  if (id === null) throw new UserError("Choose which of the account's calendars gets bookings");
  return { c, calendar_id: c.kind === "google" ? await googleWritable(env, c.row, id) : c.kind === "outlook" ? outlookWritable(c.row, id) : caldavWritable(c.row, id) };
}

/** An event type's own calendar, checked. Null goes back to the owner's default. */
export async function writeChoice(env: Env, user: User, v: unknown): Promise<EventType["write_calendar"]> {
  if (v === null || v === "") return null;
  if (typeof v !== "object") throw new UserError("write_calendar needs a connection_id, or null for the default");
  const { c, calendar_id } = await writable(env, user, v as object);
  return { connection_id: c.row.id, calendar_id };
}

/** Makes an account, and one of its calendars, the one that gets new bookings. */
export async function setDefaultCalendar(env: Env, user: User, a: { connection_id?: unknown; calendar_id?: unknown }) {
  const { c, calendar_id } = await writable(env, user, a);
  await env.DB.batch([
    env.DB.prepare(`UPDATE ${TABLES[c.kind]} SET ${c.kind === "caldav" ? "write_url" : "write_id"} = ? WHERE id = ? AND user_id = ?`).bind(calendar_id, c.row.id, user.id),
    env.DB.prepare("UPDATE users SET write_connection = ? WHERE id = ?").bind(c.row.id, user.id),
  ]);
  return listCalendars(env, { ...user, write_connection: c.row.id });
}
