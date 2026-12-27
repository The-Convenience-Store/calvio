// A run: the same time every week, two or four, booked in one go. Each meeting is an ordinary booking with its own calendar event,
// link and reminders. series_id only ties them together, so what works for one booking works for each of these.
import { capFull, periods } from "./caps.ts";
import { colleagues } from "./colleagues.ts";
import * as B from "./booking.ts";
import { EVERY, MAX_RUN, MONTH_BOOKINGS, need, OWNER_BOOKINGS_PER_DAY, TAKES, UserError, type Booking, type Env, type EventType, type Repeats, type Room, type User } from "./booking.ts";
import { ownerCalendar } from "../calendar/calendar.ts";
import { emailOn, linkKey, manageToken, notify } from "../mail/email.ts";
import { limitBroken, localDay, tzOffset, zonedToUtc } from "../slots/slots.ts";
import { ampm, dated, inLang, keepLang, say, resay } from "../pages/words.ts";

const DAY = 86_400_000;
/** How far from its own date a meeting can be put when that date is taken. Neighbouring weeks never share a day. */
const NEAR = 3;
/** Other times offered for one taken date, the nearest ones. */
const OTHERS = 24;
/** openSlots reads at most 62 days at a time, and a day can have 25 hours. */
const SPAN = 61;
/** Meetings whose calendar events are made at the same time. */
const AT_ONCE = 4;
/** What a run counts as towards a guest's day. It's one email, but its reminders come later. */
const RUN_WEIGHT = 5;
/** What the owner can book for a guest, whatever guests can choose themselves. */
const OWNER_RULES: Repeats = { every: EVERY, max: MAX_RUN };
const HELD = "('confirmed', 'pending')";

/** Whether this kind of event type can be booked as a run at all. The private links are made from the server's key, so it needs one. */
const fits = (env: Env, et: EventType) => Boolean(linkKey(env)) && et.seats <= 1 && !et.requires_approval && !et.team_id;
/** What a guest can choose, or null. */
export const offers = (env: Env, et: EventType): Repeats | null => fits(env, et) ? et.repeats ?? null : null;
/** The rules for whoever is booking, or a refusal. */
export function rulesFor(env: Env, et: EventType, guest: boolean): Repeats {
  const r = guest ? offers(env, et) : fits(env, et) ? OWNER_RULES : null;
  need(r, "This can only be booked one at a time");
  return r;
}

export type Planned = { start: number; open: boolean; /** Why it can't be booked. */ why?: "taken" | "soon" | "ahead"; /** Other open times within three days, for one that's taken. */ others?: number[] };
type Ask = { start: number; every: number; count: number };

/** Every date of a run, at the same time of day where the owner is, so 10:00 stays 10:00 when the clocks change. open holds every free start near them. */
async function look(env: Env, user: User, et: EventType, { start, every, count }: Ask) {
  need(Number.isFinite(start) && Math.abs(start - Date.now()) <= 730 * DAY, "Start must be a date within two years");
  const tz = user.timezone, wall = start + tzOffset(start, tz), now = Date.now();
  const starts = Array.from({ length: count }, (_, i) => zonedToUtc(wall + i * every * 7 * DAY, tz));
  // Only the days near each date are looked at, in as few reads of the calendar as fit them.
  const spans: { from: number; to: number }[] = [];
  for (const s of starts) {
    const from = zonedToUtc(localDay(s, tz) - NEAR * DAY, tz), to = zonedToUtc(localDay(s, tz) + (NEAR + 1) * DAY, tz), last = spans.at(-1);
    if (last && to - last.from <= SPAN * DAY) last.to = to; else spans.push({ from, to });
  }
  const open = new Set<number>(), cal = ownerCalendar(env);
  for (let i = 0; i < spans.length; i += AT_ONCE) {
    const found = await Promise.all(spans.slice(i, i + AT_ONCE).map((w) => B.openSlots(env.DB, cal, user, et, w.from, Math.ceil((w.to - w.from) / DAY))));
    for (const f of found) for (const s of f.slots) open.add(s);
  }
  const all = [...open], limits = { bufferBefore: et.buffer_before, bufferAfter: et.buffer_after, minNotice: et.min_notice, maxDaysAhead: et.max_days_ahead };
  const dates = starts.map((s): Planned => {
    if (open.has(s)) return { start: s, open: true };
    const broken = limitBroken(s, now, tz, limits), day = localDay(s, tz);
    const others = all.filter((o) => Math.abs(localDay(o, tz) - day) <= NEAR * DAY).sort((a, b) => Math.abs(a - s) - Math.abs(b - s)).slice(0, OTHERS).sort((a, b) => a - b);
    return { start: s, open: false, why: broken === "ahead" ? "ahead" : broken ? "soon" : "taken", ...(others.length ? { others } : {}) };
  });
  return { dates, open };
}

/** The dates of a run before it's booked, with every clash and what's free instead. */
export async function planRun(env: Env, user: User, et: EventType, ask: Ask, rules: Repeats) {
  need(rules.every.includes(ask.every), "Choose how often from the options");
  need(Number.isInteger(ask.count) && ask.count >= 2 && ask.count <= rules.max, `Choose 2 to ${rules.max} meetings`);
  return (await look(env, user, et, ask)).dates;
}

const said = (ms: number, tz: string, hour12: boolean | undefined) => {
  const f = (o: Intl.DateTimeFormatOptions) => dated(ms, { ...o, timeZone: tz });
  return say("{day} at {time}", { day: f({ weekday: "long", month: "long", day: "numeric" }), time: f({ hour: "numeric", minute: "2-digit", hour12 }) });
};

export type RunInput = B.GuestInput & { repeat?: { every_weeks?: unknown; starts?: unknown } };
/** Books every meeting of a run in one statement, or none. finishRun then makes their calendar events and sends the email.
 * a.start is the time the run follows, and repeat.starts the dates themselves, each within three days of its place in the run. */
export async function bookRun(env: Env, user: User, et: EventType, a: RunInput, rules: Repeats, guest: boolean, o: { room?: Room; from?: B.FromForm | null } = {}) {
  const ms = (v: unknown) => typeof v === "number" ? v : Date.parse(String(v)), tz = user.timezone, db = env.DB;
  const start = ms(a.start), every = Number(a.repeat?.every_weeks), given = a.repeat?.starts;
  need(rules.every.includes(every), "Choose how often from the options");
  need(Array.isArray(given) && given.length >= 2 && given.length <= rules.max, `Choose 2 to ${rules.max} meetings`);
  const starts = given.map(ms), n = starts.length;
  need([start, ...starts].every((s) => Number.isFinite(s) && Math.abs(s - Date.now()) <= 1500 * DAY), "Every start must be a date and time");
  // A run is a run: each date belongs to its own week, so this can't take 26 times on one day.
  const day = (s: number) => localDay(s, tz), step = every * 7 * DAY;
  const places = starts.map((s) => Math.round((day(s) - day(start)) / step));
  need(places.every((p, i) => p >= 0 && p < rules.max && (i === 0 || p > places[i - 1]) && Math.abs(day(starts[i]) - day(start) - p * step) <= NEAR * DAY), "Those dates don't make a run. Load the page again and choose the time once more.");
  const long = et.minutes * 60_000, gap = (et.buffer_before + et.buffer_after) * 60_000;
  need(starts.every((s, i) => i === 0 || s >= starts[i - 1] + long + gap), "Two of those meetings are too close together. Pick another time for one of them.");

  const { name, email, answers, guestTz, location } = await B.checkGuest(db, user, et, a, guest, o.from, n);
  const { open } = await look(env, user, et, { start, every, count: places.at(-1)! + 1 });
  // One place says what went, whether it was seen here or by the insert.
  const lang = keepLang(user, a.guest_lang);
  const gone = (list: number[]) => inLang(lang, () => {
    const times = B.nameList(list.map((s) => said(s, guestTz, ampm(user))));
    return new UserError(list.length === 1 ? say("{time} is no longer open. Nothing is booked yet.", { time: times }) : say("{times} are no longer open. Nothing is booked yet.", { times }), 409);
  });
  const shut = starts.filter((s) => !open.has(s));
  if (shut.length) throw gone(shut);
  const full = await capFull(db, et, user.id, starts, tz);
  if (full) throw inLang(lang, () => new UserError(resay(full), 409));
  const others = guest ? await colleagues(db, [user], et, location, email, a.guests) : [];

  const now = Date.now(), key = linkKey(env)!, id = "run_" + crypto.randomUUID(), since = B.monthStart(tz), busy = B.idsOf([user]);
  const rows = await Promise.all(starts.map(async (s, i) => {
    const id = "bk_" + crypto.randomUUID();
    const [d, w, m] = periods(et, s, tz);
    return { id, hash: await B.hashToken(await manageToken(key, id)), s, e: s + long, no: i + 1, d0: d.from, d1: d.to, w0: w.from, w1: w.to, m0: m.from, m1: m.to };
  }));
  const col = (c: string) => `json_extract(value, '$.${c}') AS ${c}`;
  const clash = `x.start_utc - e.buffer_before * 60000 < q.e + ? AND x.end_utc + e.buffer_after * 60000 > q.s - ?`;
  const R = `WITH r AS (SELECT ${["id", "hash", "s", "e", "no"].map(col).join(", ")}, ${["d0", "d1", "w0", "w1", "m0", "m1"].map(col).join(", ")} FROM json_each(?))`, json = JSON.stringify(rows);
  const after = et.buffer_after * 60_000, ahead = et.buffer_before * 60_000;
  // The same checks as one booking, for every date at once: overlap with buffers, the daily cap, a live event type and the plan's month.
  const [res] = await db.batch([
    db.prepare(`${R} INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, answers, location, meet_url, manage_hash, guest_tz, scheduled_at, status, created_at, made_by, origin, series_id, guest_lang, series_no, change_hours, moves_left)
      SELECT r.id, ?, ?, r.s, r.e, ?, ?, ?, ?, ?, r.hash, ?, ?, 'confirmed', ?, ?, ?, ?, ?, r.no, ?, ? FROM r
      WHERE NOT EXISTS (SELECT 1 FROM r q JOIN bookings x JOIN event_types e ON e.id = x.event_type_id WHERE ${TAKES("x")} AND x.status IN ${HELD} AND ${clash})
        AND ${["d", "w", "m"].map((p) => `(? = 0 OR NOT EXISTS (SELECT 1 FROM r q WHERE (SELECT COUNT(DISTINCT start_utc) FROM bookings WHERE event_type_id = ? AND user_id = ? AND status IN ${HELD} AND start_utc >= q.${p}0 AND start_utc < q.${p}1 AND start_utc NOT IN (SELECT s FROM r)) + (SELECT COUNT(*) FROM r z WHERE z.s >= q.${p}0 AND z.s < q.${p}1) > ?))`).join(" AND ")}
        AND EXISTS (SELECT 1 FROM event_types WHERE id = ? AND active = 1)
        AND (? IS NULL OR (${MONTH_BOOKINGS}) + ? <= ?)`)
      .bind(json, et.id, user.id, name, email, JSON.stringify(answers), JSON.stringify(location), location?.kind === "link" ? location.url : null, guestTz, now, now, guest ? "guest" : "owner", env.origin ?? null, id, lang, et.change_hours ?? null, et.max_moves ?? null,
        busy, busy, after, ahead,
        ...[et.daily_cap, et.week_cap, et.month_cap].flatMap((cap) => [cap, et.id, user.id, cap]), et.id,
        o.room?.max ?? null, user.id, since, n, o.room?.max ?? null),
    ...others.map((e) => db.prepare("INSERT INTO booking_guests (booking_id, email) SELECT id, ? FROM bookings WHERE series_id = ?").bind(e, id)),
    db.prepare("INSERT INTO booking_series (id, user_id, event_type_id, every_weeks, count, created_at, working_at) SELECT ?1, ?, ?, ?, ?, ?6, ?6 WHERE EXISTS (SELECT 1 FROM bookings WHERE series_id = ?1)").bind(id, user.id, et.id, every, n, now),
    ...(o.from ? [db.prepare("UPDATE form_responses SET booking_id = ?1 WHERE id = ?2 AND user_id = ?3 AND booking_id IS NULL AND EXISTS (SELECT 1 FROM bookings WHERE id = ?1)").bind(rows[0].id, o.from.id, user.id)] : []),
  ]);
  if (res.meta.changes !== n) {
    const took = (await db.prepare(`${R} SELECT q.s FROM r q WHERE EXISTS (SELECT 1 FROM bookings x JOIN event_types e ON e.id = x.event_type_id WHERE ${TAKES("x")} AND x.status IN ${HELD} AND ${clash}) ORDER BY q.s`)
      .bind(json, busy, busy, after, ahead).all<{ s: number }>()).results.map((r) => r.s);
    if (took.length) throw gone(took);
    if (o.room) {
      const used = (await db.prepare(`SELECT (${MONTH_BOOKINGS}) AS n`).bind(user.id, since).first<{ n: number }>())?.n ?? 0;
      if (used >= o.room.max) throw o.room.full;
      need(used + n <= o.room.max, guest ? `${user.name} can't take that many bookings this month. Choose fewer.` : `Your plan has room for ${o.room.max - used} more ${o.room.max - used === 1 ? "booking" : "bookings"} this month, and this needs ${n}.`, guest ? 409 : 402);
    }
    throw new UserError("One of those times was just taken. Nothing is booked yet.", 409);
  }
  await B.guestRoom(db, email, RUN_WEIGHT);
  return { id, every_weeks: every, bookings: rows.map((r) => ({ id: r.id, start: r.s, end: r.e })) };
}

/** Makes what each meeting still lacks on the calendar and in Zoom, then tells everyone once. Safe to run again after it was cut short. */
export async function finishRun(env: Env, id: string) {
  const db = env.DB, list = (await db.prepare("SELECT * FROM bookings WHERE series_id = ? AND status = 'confirmed' ORDER BY start_utc").bind(id).all<Booking>()).results.map(B.parsed);
  const [et, user] = list.length ? await Promise.all([B.typeById(db, list[0].event_type_id), db.prepare("SELECT * FROM users WHERE id = ?").bind(list[0].user_id).first<User>()]) : [];
  if (et && user) {
    const cal = ownerCalendar(env), quiet = emailOn(env);
    const make = async (b: Booking) => {
      // It may have been cancelled while the ones before it were made.
      if (!b.calendar_event_id && await db.prepare("SELECT 1 FROM bookings WHERE id = ? AND status = 'confirmed'").bind(b.id).first()) await B.makeMeeting(db, cal, user, et, Object.assign(b, { quiet }));
    };
    // The first goes alone, so an access key that ran out is renewed once and not by several at a time.
    await make(list[0]);
    for (let i = 1; i < list.length; i += AT_ONCE) await Promise.all(list.slice(i, i + AT_ONCE).map(make));
    await notify(env, "booked", list[0].id, { origin: env.origin ?? (list[0] as { origin?: string }).origin, run: list.map((b) => b.id) });
  }
  await db.prepare("UPDATE booking_series SET ready_at = ? WHERE id = ?").bind(Date.now(), id).run();
  return list;
}

/** Runs whose request ended before every meeting was set up. */
export async function finishRuns(env: Env, now = Date.now()) {
  const left = (await env.DB.prepare("UPDATE booking_series SET working_at = ?1 WHERE id IN (SELECT id FROM booking_series WHERE ready_at IS NULL AND working_at <= ?1 - 600000 ORDER BY working_at LIMIT 3) RETURNING id").bind(now).all<{ id: string }>()).results;
  for (const { id } of left) await finishRun(env, id);
}

type Member = { id: string; start_utc: number; end_utc: number; status: string; series_no: number };
/** Every meeting of the run a booking is in, soonest first, each with its private link's token. Null for one booked by itself. */
export async function runOf(env: Env, b: { id: string; series_id?: string | null }) {
  const key = linkKey(env);
  if (!b.series_id || !key) return null;
  const rows = (await env.DB.prepare("SELECT id, start_utc, end_utc, status, series_no FROM bookings WHERE series_id = ? ORDER BY start_utc").bind(b.series_id).all<Member>()).results;
  return Promise.all(rows.map(async (r) => ({ ...r, token: await manageToken(key, r.id) })));
}

/** The meetings cancelling from this one on would cancel. from is a booking's id, or null for all that are still ahead. */
export async function restOf(env: Env, seriesId: string, from: string | null, by: "owner" | "guest") {
  const list = (await env.DB.prepare(`SELECT id, start_utc, end_utc, status, series_no FROM bookings WHERE series_id = ?1 AND status IN ('confirmed', 'pending') AND end_utc > ?2
    AND start_utc >= COALESCE((SELECT start_utc FROM bookings WHERE id = ?3 AND series_id = ?1), 0) AND (?4 = 'owner' OR change_hours IS NULL OR ?2 <= start_utc - change_hours * 3600000) ORDER BY start_utc`).bind(seriesId, Date.now(), from, by).all<Member>()).results;
  return { list };
}

/** Cancels a meeting and every later one of its run, or all still ahead. Earlier ones stay. The guest and the owner get one email. */
export async function cancelRun(env: Env, user: User, seriesId: string, from: string | null, by: "owner" | "guest", reason?: unknown) {
  const why = String(reason ?? "").trim(), db = env.DB;
  need(why.length <= 500, "Keep the reason to 500 characters or fewer");
  const gone = (await db.prepare(`UPDATE bookings SET status = 'cancelled', cancelled_by = ?1, cancel_reason = ?2, ics_seq = ics_seq + 1 WHERE series_id = ?3 AND user_id = ?4 AND status IN ('confirmed', 'pending') AND end_utc > ?5
    AND start_utc >= COALESCE((SELECT start_utc FROM bookings WHERE id = ?6 AND series_id = ?3), 0) AND (?1 = 'owner' OR change_hours IS NULL OR ?5 <= start_utc - change_hours * 3600000) RETURNING id, start_utc, calendar_event_id, location`)
    .bind(by, why || null, seriesId, user.id, Date.now(), from).all<{ id: string; start_utc: number; calendar_event_id: string | null; location: string | null }>()).results.sort((a, b) => a.start_utc - b.start_utc);
  need(gone.length, "No meetings left to cancel");
  const ids = gone.map((b) => b.id);
  const cal = ownerCalendar(env), quiet = emailOn(env) && ids.length > 1;
  for (let i = 0; i < gone.length; i += AT_ONCE) await Promise.all(gone.slice(i, i + AT_ONCE).map((b) => B.clearMeeting(db, cal, user, b.id, b, quiet)));
  await notify(env, "cancelled", ids[0], { by, reason: why || null, origin: env.origin, ...(ids.length > 1 ? { run: ids } : {}) });
  return { cancelled: ids.length, ids };
}

/** The owner's runs that still have a meeting ahead, soonest first. */
export async function listRuns(env: Env, user: User) {
  const rows = (await env.DB.prepare(`SELECT s.id, s.every_weeks, s.count, b.id AS booking_id, b.start_utc, b.status, b.series_no, b.guest_name, b.guest_email, e.title FROM booking_series s JOIN bookings b ON b.series_id = s.id JOIN event_types e ON e.id = b.event_type_id
    WHERE s.user_id = ?1 AND EXISTS (SELECT 1 FROM bookings x WHERE x.series_id = s.id AND x.status = 'confirmed' AND x.end_utc > ?2) ORDER BY b.start_utc`).bind(user.id, Date.now())
    .all<{ id: string; every_weeks: number; count: number; booking_id: string; start_utc: number; status: string; series_no: number; guest_name: string; guest_email: string; title: string }>()).results;
  return [...new Set(rows.map((r) => r.id))].map((id) => {
    const all = rows.filter((r) => r.id === id), { every_weeks, count, title, guest_name, guest_email } = all[0];
    return { id, event_title: title, guest_name, guest_email, every_weeks, meetings: count, left: all.filter((r) => r.status === "confirmed" && r.start_utc > Date.now()).length,
      dates: all.map((r) => ({ booking_id: r.booking_id, number: r.series_no, start: new Date(r.start_utc).toISOString(), status: r.status })) };
  });
}
