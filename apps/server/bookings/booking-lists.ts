// The owner's lists of bookings.
import { colleagues } from "./colleagues.ts";
import { bookingNote } from "../events/location.ts";
import { type User, type Booking, parsed, slugOf, TAKES, takes, idsOf, need, CONFIRM_MAIL, EMAIL_DELIVERY } from "./base.ts";

/** Requests waiting for the owner, soonest first. */
export async function listRequests(db: D1Database, user: User) {
  return (await listBookings(db, user)).filter((b) => b.status === "pending");
}

/** Whether the guest said they're coming to the present time. NULL when they weren't asked. */
const ATTENDANCE = `CASE WHEN e.confirm_hours IS NULL OR b.status <> 'confirmed' THEN NULL WHEN b.confirmed_for = b.start_utc THEN 'coming'
      WHEN EXISTS (SELECT 1 FROM emails m WHERE m.id = ${CONFIRM_MAIL}) THEN 'waiting' END AS attendance`;

const LISTED = `SELECT b.id, b.event_type_id, b.start_utc, b.end_utc, b.guest_name, b.guest_email, b.status, b.created_at, b.calendar_event_id,
      b.meet_url, b.answers, b.location, b.cancel_reason, b.cancelled_by, b.poll_id, b.series_id, b.series_no, (SELECT s.count FROM booking_series s WHERE s.id = b.series_id) AS series_of, b.no_show_at, ${EMAIL_DELIVERY}, ${ATTENDANCE},
      (SELECT m.status FROM text_messages m WHERE m.booking_id = b.id AND m.key LIKE '%:' || b.start_utc || ':' || b.scheduled_at ORDER BY m.created_at DESC LIMIT 1) AS text_reminder,
      CASE WHEN b.status = 'confirmed' AND b.confirmed_for IS NOT b.start_utc
        AND NOT EXISTS (SELECT 1 FROM emails m WHERE m.id = ${CONFIRM_MAIL} AND (m.status = 'failed' OR m.delivery IN ('bounced', 'blocked', 'complained'))) THEN b.release_at END AS release_at, e.title AS event_title, ${slugOf("e")} AS event_slug, e.seats AS seats,
      b.user_id AS host_id, u.name AS host_name, e.team_id AS team, (SELECT t.name FROM team_pages t WHERE t.team_id = e.team_id) AS team_name,
      CASE WHEN e.mode = 'collective' THEN (SELECT json_group_array(m.name) FROM booking_hosts h JOIN users m ON m.id = h.user_id WHERE h.booking_id = b.id) END AS joined,
      (SELECT json_group_array(g.email) FROM booking_guests g WHERE g.booking_id = b.id) AS colleagues,
      (SELECT f.title FROM form_responses r JOIN forms f ON f.id = r.form_id WHERE r.booking_id = b.id) AS form
    FROM bookings b JOIN event_types e ON e.id = b.event_type_id JOIN users u ON u.id = b.user_id`;
type Listed = Booking & { series_of: number | null; host_id: string; host_name: string; team: string | null; team_name: string | null; /** Names of the others who join, as JSON. */ joined: string | null; /** Who the guest added, as JSON. */ colleagues: string; /** The routing form it came from. */ form: string | null; attendance: "coming" | "waiting" | null; event_title: string; event_slug: string; seats: number };

function shapeListed(user: User, raw: Listed[], admin = false) {
  const rows = raw.map(parsed);
  const live = (b: Booking) => b.status === "confirmed" || b.status === "pending";
  const guests = (b: Booking) => rows.filter((x) => live(x) && x.event_type_id === b.event_type_id && x.start_utc === b.start_utc).length;
  return rows.map(({ seats, poll_id, form, colleagues, host_id, host_name, team, team_name, joined, series_id, series_no, series_of, ...b }) => ({ ...b,
    ...(series_id ? { series: { id: series_id, number: series_no!, of: series_of! } } : {}),
    // Who holds a team's booking. Only they and the team's admins can change it.
    ...(team ? { team: team_name ?? "", host: { name: host_name, you: host_id === user.id }, can_change: admin || host_id === user.id, also_hosting: JSON.parse(joined ?? "[]") as string[] } : {}), ...(colleagues !== "[]" ? { colleagues: (JSON.parse(colleagues) as string[]).sort() } : {}), ...(form ? { form } : {}), ...(poll_id ? { poll_id } : {}), where: bookingNote(b.location ?? null, host_name, b.guest_name),
    ...(seats > 1 ? { group: { places: seats, guests: guests(b) } } : poll_id ? { group: { places: null, guests: guests(b) } } : {}) }));
}

/** One of the owner's bookings, shaped like the lists. With no id, the next upcoming confirmed one. */
export async function getBooking(db: D1Database, user: User, id?: string, nowMs = Date.now()) {
  const row = id
    ? await db.prepare(`${LISTED} WHERE b.id = ? AND b.user_id = ?`).bind(String(id), user.id).first<Listed>()
    : await db.prepare(`${LISTED} WHERE b.user_id = ? AND b.status = 'confirmed' AND b.end_utc > ? ORDER BY b.start_utc LIMIT 1`).bind(user.id, nowMs).first<Listed>();
  need(row, id ? "No booking with that id" : "No upcoming bookings", 404);
  return shapeListed(user, [row])[0];
}

/** Whose bookings to list: the person's own, or every one of a team's, for its admins. */
const whose = (user: User, team?: string, from?: number, to?: number) => team ? { sql: "e.team_id = ?", args: [team] } : { sql: TAKES("b"), args: takes(idsOf([user]), from, to) };

/** Upcoming bookings. With cancelled, the upcoming ones that were cancelled too, with who cancelled and why. team is one the user is an admin of. */
export async function listBookings(db: D1Database, user: User, fromMs = Date.now(), cancelled = false, team?: string) {
  const w = whose(user, team, fromMs);
  // Every live booking is listed; only cancelled and declined ones are capped, in their own query, so they never crowd out live ones.
  const pick = (statuses: string, cap = "") => db.prepare(`${LISTED}
    WHERE ${w.sql} AND b.status IN (${statuses}) AND b.end_utc > ? ORDER BY b.start_utc ${cap}`).bind(...w.args, fromMs).all<Listed>();
  const [open, gone] = await Promise.all([pick("'confirmed', 'pending'"), cancelled ? pick("'cancelled', 'declined'", "LIMIT 200") : null]);
  return shapeListed(user, [...open.results, ...(gone?.results ?? [])].sort((a, b) => a.start_utc - b.start_utc), Boolean(team));
}

export const PAST_PAGE = 50;
/** Meetings that already happened, newest first, a page at a time from offset. */
export async function listPastBookings(db: D1Database, user: User, offset = 0, nowMs = Date.now(), team?: string) {
  const w = whose(user, team, undefined, nowMs), skip = Math.max(0, Math.floor(Number(offset) || 0));
  return shapeListed(user, (await db.prepare(`${LISTED}
    WHERE ${w.sql} AND b.status = 'confirmed' AND b.end_utc <= ? ORDER BY b.start_utc DESC, b.id LIMIT ? OFFSET ?`)
    .bind(...w.args, nowMs, PAST_PAGE, skip).all<Listed>()).results, Boolean(team));
}
