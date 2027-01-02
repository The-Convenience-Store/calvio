// The calendar and Zoom side of a booking, and what a cut-off change still owes.
import { movesUsed } from "./cutoff.ts";
import { sharedWhere, type BookedLocation } from "../events/location.ts";
import { outOfCalls } from "../hooks/webhooks.ts";
import { type User, type EventType, type Booking, parsed, matesOf, typeFor, type Calendar, CALENDAR_TRIES, type Shared, type Handed } from "./base.ts";

/** One call to the calendar or Zoom; false if it failed. They go side by side: neither needs the other, and the guest waits for both. */
export const tried = (what: string, id: string, work: () => Promise<unknown>) => (async () => work())().then(() => true, (e) => { console.error(what, id, e); return false; });

export const handed = (b: Booking) => JSON.parse((b as Booking & { handed_from?: string | null }).handed_from ?? "[]") as Handed[];
const userById = (db: D1Database, id: string) => db.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<User>();

/** Takes a handed-over booking's entry and meeting off the hosts it left. False if one failed: it stays for the retry.
 * shortcut: a later move or cancel whose own calendar calls work drops a removal still waiting, and a first host reconnecting doesn't restart one given up. */
export async function dropHandedFrom(db: D1Database, cal: Calendar, b: Booking) {
  let all = true;
  for (const [i, h] of handed(b).entries()) {
    const user = !h.gone && await userById(db, h.user);
    if (!user) continue;
    const done = await Promise.all([
      // Back with this host, the entry is theirs again: a calendar names it after the booking.
      !h.event || h.user === b.user_id || tried("calendar event not deleted", b.id, () => cal.deleteEvent(user, h.event!, false, h.connection)),
      !(h.zoom && cal.zoom) || tried("zoom meeting not deleted", b.id, () => cal.zoom!.remove(user, h.zoom!)),
    ]);
    if (done.includes(false)) all = false;
    else await db.prepare("UPDATE bookings SET handed_from = json_set(handed_from, ?, json('true')) WHERE id = ?").bind(`$[${i}].gone`, b.id).run();
  }
  return all;
}

/** A guest joining a group session shares its meeting and calendar event, and is added to the event's guests. False if there's none yet. */
async function joinMeeting(db: D1Database, cal: Calendar, user: User, et: EventType, b: Booking) {
  const mate = await db.prepare(`SELECT * FROM bookings WHERE event_type_id = ? AND start_utc = ? AND status = 'confirmed' AND id <> ?
    AND (calendar_event_id IS NOT NULL OR meet_url IS NOT NULL) ORDER BY calendar_event_id IS NULL, created_at LIMIT 1`).bind(et.id, b.start_utc, b.id).first<Booking>();
  if (!mate) return false;
  const m = parsed(mate);
  if (b.location && m.location?.meeting_id) b.location = { ...b.location, meeting_id: m.location.meeting_id, join_url: m.location.join_url };
  b.meet_url = m.meet_url ?? b.meet_url;
  b.calendar_event_id = m.calendar_event_id;
  b.calendar_connection = m.calendar_connection;
  await db.prepare("UPDATE bookings SET location = ?, meet_url = ?, calendar_event_id = ?, calendar_connection = ? WHERE id = ?").bind(JSON.stringify(b.location ?? null), b.meet_url ?? null, b.calendar_event_id ?? null, b.calendar_connection ?? null, b.id).run();
  if (b.calendar_event_id) await shareGuests(db, cal, user, b.calendar_event_id);
  // A mate can have the link and still no event, its add having failed: then this one still makes it.
  return !!b.calendar_event_id;
}

/** A confirmed booking's Zoom meeting and calendar event. It stands even if these fail: the guest has their time and the owner sees it.
 * hidden: already read with the booking. A shared time reads it again, after waiting its turn. */
export async function addMeeting(db: D1Database, cal: Calendar, user: User, et: EventType, b: Booking, hidden?: boolean) {
  if (et.seats <= 1) return makeMeeting(db, cal, user, et, b, hidden);
  // Two guests confirmed at once into a new session: one makes the meeting while the other waits, then joins it.
  const key = `${et.id}:${b.start_utc}`;
  let at = 0;
  for (let tries = 0; ; tries++) {
    if (await joinMeeting(db, cal, user, et, b)) return;
    at = Date.now();
    // A lock older than 30 seconds was left by a request that died.
    const got = await db.prepare("INSERT INTO meeting_locks (key, at) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET at = excluded.at WHERE at < ?").bind(key, at, at - 30_000).run();
    // shortcut: after 15 seconds it makes its own, so a stuck calendar never leaves a guest without a meeting.
    if (got.meta.changes === 1 || tries >= 30) break;
    await new Promise((res) => setTimeout(res, 500));
  }
  try {
    // The other request may have finished between the look and the lock.
    if (!(await joinMeeting(db, cal, user, et, b))) await makeMeeting(db, cal, user, et, b);
  } finally {
    await db.prepare("DELETE FROM meeting_locks WHERE key = ? AND at = ?").bind(key, at).run().catch((e) => console.error("meeting lock not released", key, e));
  }
}

export async function makeMeeting(db: D1Database, cal: Calendar, user: User, et: EventType, b: Booking, hidden?: boolean) {
  const location = b.location ?? null;
  if (et.mode === "collective") b.mates = (await matesOf(db, b.id)).filter((m) => m.email).map(({ name, email }) => ({ name, email }));
  if (location?.kind === "zoom" && !location.meeting_id && cal.zoom) {
    try {
      const z = await cal.zoom.create(user, et, b);
      b.location = { ...location, meeting_id: z.id, join_url: z.url };
      b.meet_url = z.url;
      await db.prepare("UPDATE bookings SET location = ?, meet_url = ? WHERE id = ?").bind(JSON.stringify(b.location), z.url, b.id).run();
    } catch (e) {
      console.error("zoom meeting not created", b.id, e);
    }
  }
  try {
    const hide = hidden ?? await guestsHidden(db, b.event_type_id, b.start_utc);
    const ev = await cal.createEvent(user, et, { ...b, guests_hidden: hide ? 1 : 0 });
    if (ev) {
      b.calendar_event_id = ev.id;
      b.calendar_connection = ev.connection ?? null;
      b.meet_url = ev.meetUrl ?? b.meet_url;
      const now = await db.prepare("UPDATE bookings SET calendar_event_id = ?, calendar_connection = ?, meet_url = COALESCE(?, meet_url) WHERE id = ? RETURNING start_utc, status")
        .bind(ev.id, b.calendar_connection, ev.meetUrl, b.id).first<{ start_utc: number; status: string }>();
      // Moved or cancelled while the entry was being made: they found none to change, so the retry does it.
      if (now && (now.start_utc !== b.start_utc || now.status === "cancelled" || now.status === "declined")) await calendarLater(db, b.id);
    }
  } catch (e) {
    console.error("calendar event not created", b.id, e);
    await calendarLater(db, b.id);
  }
}

/** Notes that a booking's calendar change failed, for retryCalendar. The wait doubles from 5 minutes, about a day in all.
 * wrote: the time just sent there, and was: the status it went by. Then it's noted only when the booking has since left either. */
export const calendarLater = (db: D1Database, id: string, wrote?: number, was = "confirmed") =>
  db.prepare(`UPDATE bookings SET calendar_tries = CASE WHEN calendar_tries < 0 THEN -2 ELSE calendar_tries + 1 END, calendar_retry_at = CASE WHEN calendar_tries < 0 THEN calendar_retry_at WHEN calendar_tries < ${CALENDAR_TRIES} THEN ? + (300000 << calendar_tries) END WHERE id = ?${wrote === undefined ? "" : " AND (start_utc <> ? OR status <> ?)"}`)
    .bind(Date.now(), id, ...(wrote === undefined ? [] : [wrote, was])).run();

/** After a reconnect, what was given up gets a fresh first try, for meetings that haven't ended. */
export const retryGivenUp = (db: D1Database, userId: string) =>
  db.prepare("UPDATE bookings SET calendar_tries = 0, calendar_retry_at = ?1 WHERE user_id = ?2 AND calendar_tries > ?3 AND calendar_retry_at IS NULL AND end_utc > ?1").bind(Date.now(), userId, CALENDAR_TRIES).run();

/** Brings the calendar in line with each booking whose last change failed: added, moved or removed, going by how the booking stands now.
 * shortcut: a failed removal from a team host who handed a booking over isn't noted, and a failed Zoom removal outside a cancel is only logged. */
export async function retryCalendar(db: D1Database, calendar: Calendar, now = Date.now(), tell?: Tell) {
  // A call Cloudflare refused was never made, whoever caught it on the way: nothing is counted for it.
  let out = false;
  const watch = <T extends object>(o: T): T => new Proxy(o, { get: (t, k) => { const v = Reflect.get(t, k);
    return typeof v !== "function" ? (k === "zoom" && v ? watch(v) : v) : (...a: unknown[]) => Promise.resolve(v.apply(t, a)).catch((e) => { out ||= outOfCalls(e); throw e; }); } });
  const cal = watch(calendar);
  const due = (await db.prepare("SELECT * FROM bookings WHERE calendar_retry_at <= ? ORDER BY calendar_retry_at LIMIT 10").bind(now).all<Booking>()).results, started = Date.now();
  for (const row of due) {
    if (Date.now() - started > 60_000) break; // the rest are unclaimed, so still due at the next run
    // Claimed for 10 minutes, so two runs never do the same one, and one that is cut off is tried again.
    const claim = now + 600_000, was = (row as Booking & { calendar_retry_at: number }).calendar_retry_at;
    if ((await db.prepare("UPDATE bookings SET calendar_retry_at = ? WHERE id = ? AND calendar_retry_at = ?").bind(claim, row.id, was).run()).meta.changes !== 1) continue;
    // The count too: a failed try's next time can fall on the claim's own.
    const settled = (tries = "calendar_tries") => db.prepare(`UPDATE bookings SET calendar_retry_at = NULL, calendar_tries = ${tries} WHERE id = ? AND calendar_retry_at = ? AND calendar_tries = ?`).bind(row.id, claim, (row as Booking & { calendar_tries: number }).calendar_tries).run();
    const b = parsed(row);
    const [et, user] = await Promise.all([
      db.prepare("SELECT * FROM event_types WHERE id = ?").bind(b.event_type_id).first<EventType>(),
      db.prepare("SELECT * FROM users WHERE id = ?").bind(b.user_id).first<User>(),
    ]);
    if (!et || !user) { await settled(); continue; }
    const event = b.calendar_event_id, zoomId = b.location?.meeting_id;
    const owed = (row as Booking & { calendar_tries: number }).calendar_tries < 0;
    // The calendar went through and only the telling failed: don't write it again.
    const { calendar_tries, tell_tries } = row as Booking & { calendar_tries: number; tell_tries: number };
    if (calendar_tries === -1 && tell_tries > 0) { await tellOwed(db, tell, row); continue; }
    let zoomDown: unknown;
    // Before the calendar, and on its own: a Zoom that fails mustn't hold the calendar back.
    if (zoomId && cal.zoom && b.status === "confirmed" && b.end_utc > now) {
      try { await cal.zoom.move(user, zoomId, b.start_utc, (b.end_utc - b.start_utc) / 60_000); } catch (e) { console.error("zoom meeting not moved", b.id, e); zoomDown = e; }
    }
    const left = await dropHandedFrom(db, cal, b);
    try {
      if (b.status === "confirmed" && b.end_utc > now) {
        // Notes its own failure.
        if (!event) await addMeeting(db, cal, user, typeFor(parsed(et), b), b);
        else {
          await cal.moveEvent(user, event, b.start_utc, b.end_utc, movesUsed(b) ? b : undefined);
          // Only a shared entry's list is ours to set. On one guest's own, it would drop whoever else was added.
          if (await sharedText(db, user, event, b.event_type_id, null)) await shareGuests(db, cal, user, event);
        }
      } else if (b.status === "cancelled" || b.status === "declined") {
        const shared = (what: string, value: string) => db.prepare(`SELECT 1 FROM bookings WHERE status = 'confirmed' AND user_id = ? AND ${what} = ?`).bind(user.id, value).first();
        // Each on its own, so one that fails doesn't keep the other.
        const done = await Promise.allSettled([
          (async () => {
            // Its add failed, or worked and the answer was lost.
            if (!event) await cal.forgetEvent?.(user, parsed(et), b);
            else if (await shared("calendar_event_id", event)) await shareGuests(db, cal, user, event);
            else await cal.deleteEvent(user, event, false, b.calendar_connection);
          })(),
          (async () => { if (zoomId && cal.zoom && !await shared("json_extract(location, '$.meeting_id')", zoomId)) await cal.zoom.remove(user, zoomId); })(),
        ]);
        for (const d of done) if (d.status === "rejected") throw d.reason;
      }
      // Only while the claim stands: adding notes its own failure, and the count is how a reconnect finds one given up.
      if (zoomDown) throw zoomDown;
      if (!left) throw new Error("the first host's copy is still there");
      // An owed one is cleared by telling, below, so a cut-off in between still finds it.
      if (!owed) await settled("0");
      // It worked this time, so telling has nothing left to try again.
      else await db.prepare("UPDATE bookings SET calendar_tries = -1 WHERE id = ? AND calendar_retry_at = ?").bind(row.id, claim).run();
      // A move or cancel that landed while this was writing: the calendar may hold what it left.
      await calendarLater(db, b.id, b.start_utc, b.status);
    } catch (e) {
      console.error("calendar change not made", b.id, e);
      await calendarLater(db, b.id);
    }
    if (out) {
      await db.prepare("UPDATE bookings SET calendar_retry_at = ?, calendar_tries = ? WHERE id = ? AND status = ? AND ics_seq = ?").bind(was, (row as Booking & { calendar_tries: number }).calendar_tries, b.id, b.status, (b as Booking & { ics_seq: number }).ics_seq).run();
      return false;
    }
    if (owed) await tellOwed(db, tell, row);
  }
  // A full batch: there may be more.
  return due.length === 10;
}

/** Whether a time's invite hides guests from each other: the type says so now, or someone still on the time booked while it was hidden.
 * Never found by calendar event: a retry has none yet. We only ever tell a calendar to hide, never to show. Binds: type, type, and the start unless it's named. */
export const timeHidden = (start = "?") => `EXISTS (SELECT 1 FROM event_types WHERE id = ? AND hide_guests = 1
  UNION ALL SELECT 1 FROM bookings WHERE event_type_id = ? AND start_utc = ${start} AND guests_hidden = 1 AND status IN ('confirmed', 'pending'))`;
export async function guestsHidden(db: D1Database, eventTypeId: string, start: number) {
  return (await db.prepare(`SELECT ${timeHidden()} AS hidden`).bind(eventTypeId, eventTypeId, start).first<{ hidden: number }>())!.hidden === 1;
}

/** Null for one guest's own entry. Once others have been on it, the shared words are written, however many places the type has now. */
export async function sharedText(db: D1Database, user: User, eventId: string, eventTypeId: string, location: string | null): Promise<Shared | undefined> {
  const et = await db.prepare(`SELECT title, description, seats,
    (SELECT COUNT(*) FROM bookings WHERE user_id = ? AND calendar_event_id = ?) AS on_it FROM event_types WHERE id = ?`)
    .bind(user.id, eventId, eventTypeId).first<{ title: string; description: string | null; seats: number; on_it: number }>();
  if (!et || (et.seats <= 1 && et.on_it <= 1)) return;
  const l = location ? (JSON.parse(location) as BookedLocation) : null, teams = l?.kind === "teams";
  const first = teams ? await db.prepare("SELECT answers, guest_lang FROM bookings WHERE user_id = ? AND calendar_event_id = ? ORDER BY created_at, rowid LIMIT 1")
    .bind(user.id, eventId).first<{ answers: string | null; guest_lang: string | null }>() : null;
  return { title: et.title, notes: et.description ?? "", teams, where: teams ? undefined : sharedWhere(l) ?? "",
    ...(first && { first: { answers: JSON.parse(first.answers ?? "[]"), lang: first.guest_lang } }) };
}

/** Sets a shared event's guests to everyone still booked on it. */
export async function shareGuests(db: D1Database, cal: Calendar, user: User, eventId: string) {
  if (!cal.setGuests) return;
  const on = (await db.prepare("SELECT id, event_type_id, start_utc, location, guest_name AS name, guest_email AS email FROM bookings WHERE calendar_event_id = ? AND user_id = ? AND status = 'confirmed' ORDER BY created_at")
    .bind(eventId, user.id).all<{ id: string; event_type_id: string; start_utc: number; location: string | null; name: string; email: string }>()).results;
  const first = on[0], hide = first ? await guestsHidden(db, first.event_type_id, first.start_utc) : false;
  try { await cal.setGuests(user, eventId, on.map(({ name, email }) => ({ name, email })), false, hide, first && await sharedText(db, user, eventId, first.event_type_id, first.location)); } catch (e) {
    // By booking: an event's id holds its calendar's, often someone's email address.
    console.error("calendar guests not updated", on[0]?.id, e);
    const one = await db.prepare("SELECT id FROM bookings WHERE calendar_event_id = ? AND user_id = ? AND status = 'confirmed' LIMIT 1").bind(eventId, user.id).first<{ id: string }>();
    if (one) await calendarLater(db, one.id);
  }
}

type Tell = (kind: "booked" | "requested" | "declined" | "moved" | "cancelled", id: string, extra: { by?: "owner" | "guest"; reason?: string | null; origin?: string; run?: string[]; of?: number; from?: { user: User; event: string | null } }) => Promise<unknown>;

/** Failed tellings, ten minutes apart, before a change is given up. */
const TELL_TRIES = 144;

/** Sends what a cut-off change still owes. A run's cancelled meetings share one mail, as they would have. */
async function tellOwed(db: D1Database, tell: Tell | undefined, row: Booking) {
  const b = row as Booking & { series_id?: string | null; ics_seq: number; cancelled_by?: "owner" | "guest"; cancel_reason?: string | null; origin?: string };
  // Not if it was told with its run, or has changed again since: the newer change keeps its own note.
  if (!await db.prepare("SELECT 1 FROM bookings WHERE id = ? AND calendar_tries < 0 AND status = ? AND ics_seq = ?").bind(b.id, b.status, b.ics_seq).first()) return;
  const run = b.series_id && b.status === "cancelled"
    ? (await db.prepare("SELECT id FROM bookings WHERE series_id = ? AND status = 'cancelled' AND calendar_tries < 0 ORDER BY start_utc").bind(b.series_id).all<{ id: string }>()).results.map((r) => r.id) : [];
  const kind = b.status === "pending" ? "requested" : b.status === "confirmed" ? (b.ics_seq ? "moved" : "booked") : b.status as "cancelled" | "declined";
  // This change was a handover: the host who had it hears too.
  const h = handed(b).find((x) => x.seq === b.ics_seq), was = h && await userById(db, h.user);
  await tell?.(kind, run[0] ?? b.id, { ...(was && { from: { user: was, event: h.event } }), by: b.cancelled_by ?? undefined, reason: b.cancel_reason, origin: b.origin ?? undefined, of: b.ics_seq, ...(run.length > 1 ? { run } : {}) });
  // Still owed: counted, and given up after about a day, so a mail that can never be built doesn't keep the booking due.
  const still = tell && await db.prepare("UPDATE bookings SET tell_tries = tell_tries + 1 WHERE id = ? AND calendar_tries < 0 AND status = ? AND ics_seq = ? RETURNING tell_tries").bind(b.id, b.status, b.ics_seq).first<{ tell_tries: number }>();
  if (still && still.tell_tries >= TELL_TRIES) {
    console.error("gave up telling of a change", b.id);
    // A calendar change that failed on the way still gets its retries.
    await db.prepare("UPDATE bookings SET calendar_retry_at = CASE WHEN calendar_tries = -2 THEN ? END, calendar_tries = CASE WHEN calendar_tries = -2 THEN 1 ELSE 0 END WHERE id = ? AND calendar_tries < 0").bind(Date.now() + 300_000, b.id).run();
  }
  // The others have had no calendar work yet: told now, each is an ordinary retry.
  if (tell && run.length > 1) await db.prepare("UPDATE bookings SET calendar_tries = 0, calendar_retry_at = ? WHERE id IN (SELECT value FROM json_each(?)) AND id <> ? AND calendar_tries < 0 AND NOT EXISTS (SELECT 1 FROM bookings WHERE id = ? AND calendar_tries < 0)").bind(Date.now(), JSON.stringify(run), b.id, b.id).run();
}
