// One guest's details, found and deleted when they ask. Bookings stay without them, so counts still add up.
import { cancelBooking, EMAIL, guestsHidden, sharedText, need, UserError, type Booking, type Env, type User } from "../bookings/booking.ts";
import { dropHandedFrom, handed } from "../bookings/calendar-work.ts";
import { ownerCalendar } from "../calendar/calendar.ts";
import { PREFIX as CALDAV } from "../calendar/caldav.ts";
import { emailOn, notify } from "../mail/email.ts";
import { PREFIX as OUTLOOK } from "../calendar/outlook.ts";
import { queueGuestDeleted } from "../hooks/webhooks.ts";

/** Every table, and what deleting a guest does there. A test fails when a new table isn't listed, so guests' details can't be forgotten in one. */
export const TABLES = {
  guest: {
    bookings: "The guest's details are blanked. The time, event type and status stay.",
    emails: "Deleted. A last cancellation goes out first.",
    booking_guests: "Deleted, with the booker's details or by the colleague's own address.",
    webhook_deliveries: "Deleted. A last cancellation goes out first.",
    meeting_notes: "Deleted.",
    poll_votes: "Deleted.",
    waitlist_entries: "Deleted, with any email still waiting to go out.",
    form_responses: "Deleted.",
    text_consents: "Deleted, with their number.",
    text_messages: "Deleted.",
    sms_stops: "Deleted for their number. Nothing can be sent to it without a new yes.",
    once_links: "Kept. The booking's id only.",
    rate_limits: "Kept. A hash that clears by itself.",
  },
  none: ["auth_states", "availability", "blocked_guests", "booking_hosts", "booking_series", "caldav_connections", "calendar_connections", "connect_states", "custom_domains", "date_overrides", "desktop_codes", "event_type_hosts", "event_types", "forms", "gone_subs", "guest_erasures",
    "held_handles", "hour_sets", "identities", "install", "ip_salts", "managed_types", "mcp_tokens", "meeting_locks", "old_handles", "outlook_connections", "passkeys", "passwords", "poll_options", "polls", "sms_connections", "sessions",
    "team_invites", "team_log", "team_members", "team_pages", "team_rules", "team_suspended", "teams", "telemetry_emails", "telemetry_installs", "unlinked_identities", "update_emails", "users", "visits", "visit_days", "webhooks", "workflows", "zoom_connections"],
};

/** Bookings handled in one call, upcoming first. Each can take 4 calls to Google and Zoom, and a request only gets 50. */
const BATCH = 10;

type Row = Booking & { title: string };
const zoomId = (b: Row) => (JSON.parse(String(b.location ?? "null")) as { meeting_id?: string } | null)?.meeting_id ?? null;
const holderOf = (ref: string) => ref.startsWith(CALDAV) ? "CalDAV" : ref.startsWith(OUTLOOK) ? "Outlook" : "Google Calendar";
const open = (b: Row, now: number) => ["confirmed", "pending"].includes(b.status) && b.end_utc > now;
const marks = (list: unknown[]) => list.map(() => "?").join(", ");

function clean(v: unknown) {
  const email = String(v ?? "").trim().toLowerCase();
  need(EMAIL.test(email), "Enter the guest's full email address");
  return email;
}
/** The guest's address as JSON, which the queries here take as a list. */
const whoIs = (email: string) => JSON.stringify([email]);
const rowsOf = async (env: Env, owner: User, who: string) => (await env.DB.prepare(`SELECT b.*, e.title FROM bookings b JOIN event_types e ON e.id = b.event_type_id
  WHERE b.user_id = ? AND lower(b.guest_email) IN (SELECT value FROM json_each(?)) ORDER BY b.end_utc DESC, b.id`).bind(owner.id, who).all<Row>()).results;
const VOTES = "lower(email) IN (SELECT value FROM json_each(?)) AND poll_id IN (SELECT id FROM polls WHERE user_id = ?)";
/** The owner's bookings with this guest, for counting what hangs off them. */
const THEIRS = "booking_id IN (SELECT id FROM bookings WHERE user_id = ? AND lower(guest_email) IN (SELECT value FROM json_each(?)))";
/** Routing form answers that led to one of their bookings, or that give their email. Takes the owner, then the emails. */
const FORMS = `user_id = ?1 AND (EXISTS (SELECT 1 FROM json_each(form_responses.answers) j WHERE lower(json_extract(j.value, '$.answer')) IN (SELECT value FROM json_each(?2)))
  OR booking_id IN (SELECT id FROM bookings WHERE user_id = ?1 AND lower(guest_email) IN (SELECT value FROM json_each(?2))))`;


/** Where they wait for a time. */
const WAITS = "user_id = ? AND email IN (SELECT value FROM json_each(?))";

/** Where else the guest's details can be, which only the owner can deal with. */
async function elsewhere(env: Env, owner: User, zoom: boolean) {
  const has = async (table: string, more = "") => Boolean(await env.DB.prepare(`SELECT 1 FROM ${table} WHERE user_id = ?${more} LIMIT 1`).bind(owner.id).first());
  const [hooks, agents, zapier] = await Promise.all([has("webhooks", " AND token_id IS NULL"), has("mcp_tokens", " AND scope = 'full'"), has("webhooks", " AND token_id IS NOT NULL")]);
  return ["Your own inbox, and the guest's inbox and calendar", ...(zoom ? ["Zoom's meeting reports"] : []), ...(emailOn(env) ? ["The service that sends your booking emails"] : []),
    ...(hooks ? ["The addresses your webhooks send to"] : []), ...(zapier ? ["Zapier, and the apps your Zaps send to"] : []), ...(agents ? ["AI tools you connected"] : [])];
}

/** What's stored about one guest, within this owner's bookings only. Changes nothing. */
export async function findGuest(env: Env, owner: User, emailIn: unknown) {
  const email = clean(emailIn), now = Date.now(), who = whoIs(email), rows = await rowsOf(env, owner, who);
  const n = async (sql: string, ...args: string[]) => (await env.DB.prepare(sql).bind(...args).first<{ n: number }>())!.n;
  const [emails, notes, poll_answers, form_answers, waitlists] = await Promise.all([
    // Where they're only a colleague, the ones sent to them.
    n(`SELECT COUNT(*) AS n FROM emails WHERE booking_id IN (SELECT id FROM bookings WHERE user_id = ?1) AND (to_addr IN (SELECT value FROM json_each(?2))
      OR booking_id IN (SELECT id FROM bookings WHERE user_id = ?1 AND lower(guest_email) IN (SELECT value FROM json_each(?2))))`, owner.id, who),
    n(`SELECT COUNT(*) AS n FROM meeting_notes WHERE ${THEIRS}`, owner.id, who),
    n(`SELECT COUNT(*) AS n FROM poll_votes WHERE ${VOTES}`, who, owner.id),
    n(`SELECT COUNT(*) AS n FROM form_responses WHERE ${FORMS}`, owner.id, who), n(`SELECT COUNT(*) AS n FROM waitlist_entries WHERE ${WAITS}`, owner.id, who)]);
  const meetings = rows.map((b) => ({ start: new Date(b.start_utc).toISOString(), event_title: b.title, status: b.status, upcoming: open(b, now) }));
  const added = await n("SELECT COUNT(*) AS n FROM booking_guests g JOIN bookings b ON b.id = g.booking_id WHERE b.user_id = ? AND g.email IN (SELECT value FROM json_each(?))", owner.id, who);
  return {
    email, waitlists, ...(added ? { added_to: added } : {}), bookings: rows.length, upcoming: meetings.filter((m) => m.upcoming).length, meetings, emails, notes, poll_answers, form_answers,
    // Past meetings only: upcoming ones leave the calendar as they're cancelled.
    past_in_calendars: [...new Set(rows.filter((b) => b.status === "confirmed" && b.end_utc <= now && b.calendar_event_id).map((b) => holderOf(b.calendar_event_id!)))],
    elsewhere: await elsewhere(env, owner, rows.some(zoomId)),
  };
}

type Left = { start: string; event_title: string; where: string };

/** Takes a guest's meetings out of the owner's calendars and Zoom, telling nobody about old ones. Gives back what the owner has to remove by hand. */
async function clearCopies(env: Env, owner: User, rows: Row[], who: string, keepPast: boolean) {
  const cal = ownerCalendar(env), left: Left[] = [];
  const linked = async (table: string) => Boolean(await env.DB.prepare(`SELECT 1 FROM ${table} WHERE user_id = ?`).bind(owner.id).first());
  const [google, outlook, caldav, zoom] = await Promise.all(["calendar_connections", "outlook_connections", "caldav_connections", "zoom_connections"].map(linked));
  const on: Record<string, boolean> = { "Google Calendar": google, Outlook: outlook, CalDAV: caldav };
  const mates = async (sql: string, ref: string) => (await env.DB.prepare(`SELECT guest_name AS name, guest_email AS email FROM bookings
    WHERE user_id = ? AND ${sql} = ? AND status = 'confirmed' AND lower(guest_email) NOT IN (SELECT value FROM json_each(?)) ORDER BY created_at`).bind(owner.id, ref, who).all<{ name: string; email: string }>()).results;
  const one = async (b: Row) => {
    const by = (where: string) => left.push({ start: new Date(b.start_utc).toISOString(), event_title: b.title, where });
    // What a handover still had to take off an earlier host. Asked here: the cancel above may have dropped the timer's note.
    if (!await dropHandedFrom(env.DB, cal, b)) for (const h of handed(b)) if (!h.gone) by(h.event ? holderOf(h.event) : "Zoom");
    const past = b.end_utc <= Date.now(), ref = b.calendar_event_id, zid = zoomId(b);
    if (ref && !(past && keepPast)) {
      const where = holderOf(ref);
      // Outlook always emails guests when their meeting is deleted, so old ones are left to the owner. A cancelled one already left the calendar.
      if (past && where === "Outlook") { if (b.status === "confirmed") by(where); }
      else try {
        if (!on[where]) throw new Error("not connected");
        const others = await mates("calendar_event_id", ref);
        if (others.length) await cal.setGuests?.(owner, ref, others, true, await guestsHidden(env.DB, b.event_type_id, b.start_utc), await sharedText(env.DB, owner, ref, b.event_type_id, String(b.location ?? "null")));
        else await cal.deleteEvent(owner, ref, past);
      } catch (e) {
        console.error("calendar copy not removed", b.id, e);
        // One cancelled long ago left the calendar then, so not finding it is no news.
        if (b.status !== "cancelled" || !/not connected|error 404/.test(String(e))) by(where);
      }
    }
    if (zid) try {
      if (!(await mates("json_extract(location, '$.meeting_id')", zid)).length) {
        if (!zoom || !cal.zoom) throw new Error("not connected");
        await cal.zoom.remove(owner, zid);
      }
    } catch (e) {
      console.error("zoom copy not removed", b.id, e);
      if (b.status !== "cancelled" || !/not connected/.test(String(e))) by("Zoom");
    }
  };
  const queue = [...rows];
  await Promise.all(Array.from({ length: 5 }, async () => { for (let b = queue.shift(); b; b = queue.shift()) await one(b); }));
  return left.sort((a, b) => a.start.localeCompare(b.start));
}

/** Takes the guest's details off these bookings and everything that hangs off them. The time, event type and status stay. */
export function blank(env: Env, ids: string[], now = Date.now()) {
  const here = `booking_id IN (${marks(ids)})`;
  // What the guest still has to hear goes out, and is deleted once it has. With emails off nothing would send it.
  const waiting = emailOn(env) ? " AND NOT (status IN ('pending', 'sending') AND (id LIKE 'cancelled:%' OR id LIKE 'declined:%'))" : "";
  return [
    env.DB.prepare(`UPDATE bookings SET guest_name = 'Deleted guest', guest_email = '', answers = '[]', guest_tz = NULL, guest_lang = NULL, location = NULL, meet_url = NULL,
      cancel_reason = NULL, manage_hash = NULL, calendar_event_id = NULL, handed_from = NULL, utm = NULL, erased_at = ? WHERE ${here.replace("booking_id", "id")}`).bind(now, ...ids),
    env.DB.prepare(`DELETE FROM emails WHERE ${here}${waiting}`).bind(...ids),
    env.DB.prepare(`DELETE FROM webhook_deliveries WHERE ${here} AND NOT (status IN ('pending', 'sending') AND event IN ('cancelled', 'declined'))`).bind(...ids),
    ...["meeting_notes", "booking_guests"].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE ${here}`).bind(...ids)),
    // The number that said stop goes before the row that says whose it was.
    env.DB.prepare(`DELETE FROM sms_stops WHERE (user_id, phone) IN (SELECT user_id, phone FROM text_consents WHERE ${here})`).bind(...ids),
    ...["text_consents", "text_messages"].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE ${here}`).bind(...ids)),
  ];
}

/** Deletes one guest's details for good. `bookings` is the count the owner was shown: if it has changed, nothing happens and the new details come back.
 * A guest with many bookings takes several calls, each with the `remaining` the last one gave. */
export async function eraseGuest(env: Env, owner: User, a: { email?: unknown; bookings?: unknown; keep_past_events?: unknown }) {
  const email = clean(a.email), who = whoIs(email);
  const all = await rowsOf(env, owner, who);
  if (all.length !== a.bookings) return { deleted: false as const, status: "This guest's bookings changed. Check the new details and ask again.", ...await findGuest(env, owner, email) };
  const rows = all.slice(0, BATCH), ids = rows.map((b) => b.id);

  const cal = ownerCalendar(env);
  let cancelled = 0;
  for (const b of rows) if (open(b, Date.now())) {
    try { await cancelBooking(env.DB, cal, owner, b.id, "owner"); } catch (e) {
      // It ended or the guest cancelled a moment ago.
      if (e instanceof UserError) continue;
      throw e;
    }
    cancelled++;
    // Mail and webhooks wait for the timer: sent from here they'd use calls the calendars need.
    await notify({ ...env, waitUntil: undefined }, "cancelled", b.id, { by: "owner" });
  }

  const by_hand = await clearCopies(env, owner, rows, who, a.keep_past_events === true);
  const votes = await env.DB.prepare(`SELECT COUNT(*) AS n FROM poll_votes WHERE ${VOTES}`).bind(who, owner.id).first<{ n: number }>();
  // Read before the bookings lose their email, which is how some of these are found.
  const forms = (await env.DB.prepare(`SELECT id FROM form_responses WHERE ${FORMS}`).bind(owner.id, who).all<{ id: string }>()).results.map((r) => r.id);
  const waits = (await env.DB.prepare(`SELECT id FROM waitlist_entries WHERE ${WAITS}`).bind(owner.id, who).all<{ id: string }>()).results.map((r) => r.id);
  // Where they were only a colleague of the guest who booked.
  const theirBookings = "SELECT id FROM bookings WHERE user_id = ?1", them = "SELECT value FROM json_each(?2)";
  const added = await env.DB.prepare(`SELECT 1 FROM booking_guests WHERE booking_id IN (${theirBookings}) AND email IN (${them})`).bind(owner.id, who).first();
  if (added || waits.length || ids.length || votes?.n || forms.length) {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM poll_votes WHERE ${VOTES}`).bind(who, owner.id),
      // The host's own emails name the colleagues.
      env.DB.prepare(`DELETE FROM emails WHERE id LIKE '%:owner' AND booking_id IN (SELECT booking_id FROM booking_guests WHERE booking_id IN (${theirBookings}) AND email IN (${them}))`).bind(owner.id, who),
      // Their own bookings are left to blank(), which keeps a cancellation still to send, and those an earlier part blanked too.
      env.DB.prepare(`DELETE FROM emails WHERE booking_id IN (${theirBookings} AND erased_at IS NULL AND lower(guest_email) NOT IN (${them})) AND to_addr IN (${them})`).bind(owner.id, who),
      env.DB.prepare(`DELETE FROM booking_guests WHERE booking_id IN (${theirBookings}) AND email IN (${them})`).bind(owner.id, who),
      ...(waits.length ? [["emails", "booking_id"], ["waitlist_entries", "id"]].map(([t, c]) => env.DB.prepare(`DELETE FROM ${t} WHERE ${c} IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(waits))) : []),
      ...(forms.length ? [["form_responses", "id"], ["webhook_deliveries", "booking_id"]].map(([t, c]) => env.DB.prepare(`DELETE FROM ${t} WHERE ${c} IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(forms))) : []),
      ...(ids.length ? blank(env, ids, now) : []),
      env.DB.prepare("INSERT INTO guest_erasures (id, user_id, bookings, at) VALUES (?, ?, ?, ?)").bind(crypto.randomUUID(), owner.id, ids.length, now),
    ]);
    if (ids.length) await queueGuestDeleted(env, owner.id, ids);
  }
  return {
    deleted: true as const, bookings: ids.length, cancelled, poll_answers: votes?.n ?? 0, form_answers: forms.length, by_hand,
    elsewhere: await elsewhere(env, owner, rows.some(zoomId)), remaining: all.length - ids.length,
  };
}
