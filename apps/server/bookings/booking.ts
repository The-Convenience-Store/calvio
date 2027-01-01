// Every action lives here once; the public API, the page and the MCP tools all call these.
import { checkTimezone } from "../account/profile.ts";
import { checkAnswers, type Answer } from "../events/questions.ts";
import { capSql } from "./caps.ts";
import { colleagues } from "./colleagues.ts";
import { changesClosed, closedWords, movesUsed, movesWords } from "./cutoff.ts";
import { refuseBlocked } from "./blocked.ts";
import { PHONE, type BookedLocation } from "../events/location.ts";
import { manageToken } from "../mail/email.ts";
import { keepLang } from "../pages/words.ts";
import { type User, type EventType, type Booking, parsed, TYPE_BY_ID, TAKES, takes, idsOf, nameList, matesOf, typeFor, type Calendar, type Room, MONTH_BOOKINGS, monthStart, UserError, DAY, OWNER_BOOKINGS_PER_DAY, GUEST_MADE_PER_DAY, EMAIL, need, hashToken, newToken, OWED_AT, OWED, EXPIRED } from "./base.ts";
import { checkTime } from "./open-times.ts";
import { addMeeting, makeMeeting, calendarLater, timeHidden, shareGuests } from "./calendar-work.ts";
import { countGuest, guestRoom } from "./visitor-limits.ts";
export * from "./base.ts";
export * from "./event-types.ts";
export * from "./opening-hours.ts";
export * from "./open-times.ts";
export * from "./once-links.ts";
export * from "./calendar-work.ts";
export * from "./booking-lists.ts";
export * from "./confirmations.ts";
export * from "./visitor-limits.ts";

/** A guest's bookings that hold time while waiting for approval: at most this many per guest email. */
const HOLDS_PER_GUEST = 3;

/** Answers from a routing form (forms.ts), taken into the booking the form led to. */
export type FromForm = { id: string; answers: Answer[] };
/** The form's answers that the booking doesn't already say. */
const carried = (from: FromForm, answers: Answer[], ...said: string[]) => {
  const low = (s: string) => s.trim().toLowerCase(), asked = new Set(answers.map((a) => low(a.question)));
  return from.answers.filter((a) => !asked.has(low(a.question)) && !said.some((s) => low(s) === low(a.answer)));
};

/** The answers column of an insert. Two bookings sent at once both find the form's answers unused, so the insert asks again:
 * each runs in its own transaction with the line that marks them used, and only the first takes them. */
export const answersSql = (from: FromForm | null | undefined, answers: Answer[], own: Answer[]) => from
  ? { sql: "CASE WHEN EXISTS (SELECT 1 FROM form_responses WHERE id = ? AND booking_id IS NULL) THEN ? ELSE ? END", binds: [from.id, JSON.stringify(answers), JSON.stringify(own)] }
  : { sql: "?", binds: [JSON.stringify(answers)] };

// A name goes into mail and calendar invites to other people, where an address becomes a link.
// "St.John" and "Ma.de Lourdes" are names, so an ending only counts when it's a common one.
const WEB_ADDRESS = /:\/\/|\bwww\.|[\p{L}\p{N}-]\.\p{L}{2,}\/|[\p{L}\p{N}-]{2,}\.(?:com|net|org|info|biz|io|co|ai|app|dev|me|ly|gg|to|ru|cn|in|uk|fr|es|pt|br|us|xyz|top|link|click|shop|online|site)(?![\p{L}\p{N}])/iu;
/** What a stranger types as their name can't hold control characters or a web address. */
export const oddName = (name: string) => /[\x00-\x1f\x7f]/.test(name) || WEB_ADDRESS.test(name);

export type GuestInput = { /** Colleagues the guest adds. */ guests?: unknown; minutes?: unknown; place?: unknown; start: string | number; name: string; email: string; answers?: unknown; phone?: unknown; timezone?: unknown; /** What they read, such as de. Kept for their later emails. */ guest_lang?: unknown };
/** Checks who is booking and what they answered. guest: they book for themselves. */
export async function checkGuest(db: D1Database, user: User, et: EventType, a: GuestInput, guest: boolean, from?: FromForm | null, meetings = 1, mates: User[] = []) {
  const name = String(a.name ?? "").trim();
  const email = String(a.email ?? "").trim().toLowerCase();
  need(name && name.length <= 100, "Name is required, up to 100 characters");
  need(!(guest ? oddName(name) : /[\x00-\x1f\x7f]/.test(name)), "Name looks wrong");
  need(EMAIL.test(email), "Email looks wrong");
  // What the database has to say is asked at once, and heard in the order it's refused in.
  const blocked = guest ? refuseBlocked(db, [user, ...mates].map((h) => h.id).concat(et.user_id), email, user.name) : undefined;
  const made = db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE user_id = ? AND created_at > ? AND (made_by IS 'guest') = ?").bind(user.id, Date.now() - DAY, guest ? 1 : 0).first<{ n: number }>();
  const share = guestRoom(db, email);
  for (const read of [made, share]) read.catch(() => {});
  await blocked;
  const answers = checkAnswers(et.questions, a.answers);
  const own = [...answers];
  if (from) answers.push(...carried(from, answers, name, email));
  // The guest's own timezone, for their emails. A bad one from a browser falls back to the owner's rather than failing the booking.
  let guestTz = user.timezone;
  try { if (a.timezone) guestTz = checkTimezone(a.timezone); } catch { /* keep the owner's */ }
  let location: BookedLocation | null = et.location;
  if (location?.kind === "phone" && location.caller === "owner") {
    const phone = String(a.phone ?? "").trim();
    need(PHONE.test(phone), "Enter a phone number we can call you on");
    location = { ...location, guest_phone: phone };
  }
  const today = await made;
  need((today?.n ?? 0) + meetings <= (guest ? GUEST_MADE_PER_DAY : OWNER_BOOKINGS_PER_DAY), `${user.name} can't take more bookings today. Try again tomorrow.`, 429);
  await share;
  return { name, email, answers, own, guestTz, location };
}

/** How long after a booking the same guest asking again counts as the same press, its answer lost. */
const PRESSED_AGAIN_MS = 10 * 60_000;

/** guest: they book for themselves, rather than the owner for them. */
/** mates: the others who join, for a team event type everyone hosts. They have to be free too. */
/** room: the plan's monthly booking limit, checked in the insert so parallel requests can't pass it. */
export async function book(db: D1Database, cal: Calendar, user: User, et: EventType, a: GuestInput, linkKey = "", guest = false, room?: Room, from?: FromForm | null, mates: User[] = []) {
  const start = typeof a.start === "number" ? a.start : Date.parse(a.start);
  const { name, email, answers, own, guestTz, location } = await checkGuest(db, user, et, a, guest, from, 1, mates);
  const b: Booking = {
    id: "bk_" + crypto.randomUUID(), event_type_id: et.id, user_id: user.id, start_utc: start, end_utc: start + et.minutes * 60_000,
    guest_name: name, guest_email: email, status: et.requires_approval ? "pending" : "confirmed", created_at: Date.now(), answers,
    location, meet_url: location?.kind === "link" ? location.url : null, guest_lang: keepLang(user, a.guest_lang),
  };
  // A seat in a group is taken once by one guest. Asking again gets no manage link: a name and an email don't prove who is asking.
  const group = guest && et.seats > 1, mine = [et.id, b.start_utc, email, name, b.created_at - PRESSED_AGAIN_MS] as const;
  const MINE = "event_type_id = ? AND start_utc = ? AND guest_email = ? AND guest_name = ? AND created_at > ? AND made_by IS 'guest' AND status IN ('confirmed', 'pending')";
  const seated = async () => {
    const had = group ? await db.prepare(`SELECT id, status, meet_url FROM bookings WHERE ${MINE}`).bind(...mine).first<Pick<Booking, "id" | "status" | "meet_url">>() : null;
    return had && { ...b, ...had, manage_token: "" };
  };
  // Before the time is checked: their own seat may have been the last.
  const had = group ? await seated() : null;
  if (had) return had;
  await checkTime(db, cal, user, et, start, "", mates);
  // After the time is known to be open, so a try that fails doesn't count against a colleague.
  const others = guest ? await colleagues(db, [user, ...mates], et, location, email, a.guests) : [];
  // Derived from the access key, so later emails can carry the link while only its hash is stored.
  const token = linkKey ? await manageToken(linkKey, b.id) : newToken();
  // One statement, so two people racing can't both win. It re-checks the overlap, each booking padded by its own buffers, with everything but this time's own
  // session, the places left in that session, the daily cap, which counts sessions, that the event type is still live, for a guest's
  // pending booking, how many such holds this guest already has, and the plan's monthly limit.
  const hold = guest && b.status !== "confirmed" ? 1 : 0;
  const since = monthStart(user.timezone), busy = idsOf([user, ...mates]), caps = capSql(et, user.id, b.start_utc, user.timezone);
  const answered = answersSql(from, answers, own);
  const counted = await countGuest(db, email, b.id);
  const done = await db.batch([db.prepare(
    `INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, answers, location, meet_url, manage_hash, guest_tz, scheduled_at, status, created_at, made_by, guest_lang, change_hours, moves_left, guests_hidden, calendar_tries, calendar_retry_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ${answered.sql}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${timeHidden()}, -1, ${OWED_AT}
     WHERE NOT EXISTS (SELECT 1 FROM bookings x JOIN event_types e ON e.id = x.event_type_id WHERE ${TAKES("x")} AND +x.status IN ('confirmed', 'pending')
         AND x.start_utc - e.buffer_before * 60000 < ? AND x.end_utc + e.buffer_after * 60000 > ? AND NOT (x.event_type_id = ? AND x.start_utc = ?))
       AND (SELECT COUNT(*) FROM bookings WHERE event_type_id = ? AND user_id = ? AND start_utc = ? AND status IN ('confirmed', 'pending')) < ?
       AND ${caps.sql}
       AND EXISTS (SELECT 1 FROM event_types WHERE id = ? AND active = 1)
       AND (? = 0 OR (SELECT COUNT(*) FROM bookings WHERE user_id = ? AND guest_email = ? AND status = 'pending' AND start_utc > ?) < ?)
       AND (? IS NULL OR (${MONTH_BOOKINGS}) < ?)${group ? ` AND NOT EXISTS (SELECT 1 FROM bookings WHERE ${MINE})` : ""}`,
  ).bind(b.id, b.event_type_id, b.user_id, b.start_utc, b.end_utc, b.guest_name, b.guest_email, ...answered.binds, JSON.stringify(location), b.meet_url, await hashToken(token), guestTz, b.created_at, b.status, b.created_at, guest ? "guest" : "owner", b.guest_lang ?? null, et.change_hours ?? null, et.max_moves ?? null, et.id, et.id, b.start_utc,
    // Only a group session shares its time. For a team, someone else may hold a meeting at the same start that one of these people joins.
    ...takes(busy, b.start_utc, b.end_utc), b.end_utc + et.buffer_after * 60_000, b.start_utc - et.buffer_before * 60_000, et.team_id ? "" : et.id, b.start_utc,
    et.id, user.id, b.start_utc, et.seats,
    ...caps.binds, et.id,
    hold, user.id, email, b.created_at, HOLDS_PER_GUEST,
    room?.max ?? null, user.id, since, room?.max ?? null, ...(group ? mine : [])),
    ...(from ? [db.prepare("UPDATE form_responses SET booking_id = ?1 WHERE id = ?2 AND user_id = ?3 AND booking_id IS NULL AND EXISTS (SELECT 1 FROM bookings WHERE id = ?1)").bind(b.id, from.id, user.id)] : []),
    ...mates.map((m) => db.prepare("INSERT INTO booking_hosts (booking_id, user_id) SELECT id, ? FROM bookings WHERE id = ?").bind(m.id, b.id)),
    ...others.map((e) => db.prepare("INSERT INTO booking_guests (booking_id, email) SELECT id, ? FROM bookings WHERE id = ?").bind(e, b.id)),
    counted,
    // For the calendar entry, read here rather than on a trip of its own.
    db.prepare(`SELECT ${timeHidden()} AS hidden`).bind(et.id, et.id, b.start_utc)]);
  const res = done[0], hidden = (done.at(-1)!.results[0] as { hidden: number }).hidden === 1;
  // Both presses were on their way at once.
  const twin = res.meta.changes !== 1 ? await seated() : null;
  if (twin) return twin;
  if (res.meta.changes !== 1 && hold) {
    const held = await db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE user_id = ? AND guest_email = ? AND status = 'pending' AND start_utc > ?")
      .bind(user.id, email, b.created_at).first<{ n: number }>();
    // The rate limit's own words, so the answer doesn't tell anyone whether an email has bookings waiting.
    need(held!.n < HOLDS_PER_GUEST, "Too many requests. Wait a minute and try again.", 429);
  }
  if (room && res.meta.changes !== 1) {
    const n = await db.prepare(`SELECT (${MONTH_BOOKINGS}) AS n`).bind(user.id, since).first<{ n: number }>();
    if ((n?.n ?? 0) >= room.max) throw room.full;
  }
  need(res.meta.changes === 1, "That time was just taken");
  // Another booking took the form's answers first. Its line is the batch's second.
  if (from && done[1].meta.changes !== 1) b.answers = own;
  if (b.status === "confirmed") await addMeeting(db, cal, user, et, b, hidden);
  return { ...b, manage_token: token };
}

/** Books everyone the owner picked from a poll into one of its times, sharing one meeting. All of them or none, and only while the poll is open, so confirming twice books once. */
export async function bookPoll(db: D1Database, cal: Calendar, user: User, eventType: EventType, option: { id: string; poll_id: string; start_utc: number },
  guests: { name: string; email: string; timezone: string | null; guest_lang?: string | null }[], linkKey = "", room?: Room) {
  const n = guests.length, start = option.start_utc, et = typeFor(eventType, option);
  // The owner books a poll, so guests' own bookings don't count against it.
  const today = await db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE user_id = ? AND created_at > ? AND made_by IS NOT 'guest'").bind(user.id, Date.now() - DAY).first<{ n: number }>();
  need((today?.n ?? 0) + n <= OWNER_BOOKINGS_PER_DAY, `You can book ${OWNER_BOOKINGS_PER_DAY} guests a day, and this would go over. Invite fewer people, or try again tomorrow.`, 429);
  await Promise.all(guests.map((g) => guestRoom(db, g.email).catch((e) => {
    throw e instanceof UserError ? new UserError(`${g.name} has been booked too many times today. Leave them out, or try again tomorrow.`, 429) : e;
  })));
  await checkTime(db, cal, user, eventType, start);
  const caps = capSql(et, user.id, start, user.timezone);
  const now = Date.now(), end = start + et.minutes * 60_000, since = monthStart(user.timezone);
  const live = "status IN ('confirmed', 'pending')";
  const left = async () => eventType.seats - ((await db.prepare(`SELECT COUNT(*) AS n FROM bookings WHERE event_type_id = ? AND start_utc = ? AND ${live}`).bind(et.id, start).first<{ n: number }>())?.n ?? 0);
  if (eventType.seats > 1) {
    const places = await left();
    need(n <= places, `There ${places === 1 ? "is 1 place" : `are ${places} places`} left at that time. Invite fewer people.`, 409);
  }
  const rows = await Promise.all(guests.map(async (g) => {
    const id = "bk_" + crypto.randomUUID(), token = linkKey ? await manageToken(linkKey, id) : newToken();
    return { id, name: g.name, email: g.email, tz: g.timezone ?? user.timezone, lang: keepLang(user, g.guest_lang), token, hash: await hashToken(token) };
  }));
  // One statement for every guest, with the same checks as a single booking: overlap with buffers, places, the daily cap, a live event type and the plan's month.
  // The poll is marked booked only if these rows went in, in the same transaction.
  const [res] = await db.batch([
    db.prepare(`INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, answers, location, manage_hash, guest_tz, scheduled_at, status, created_at, poll_id, guest_lang, change_hours, moves_left, guests_hidden, calendar_tries, calendar_retry_at)
      SELECT json_extract(j.value, '$.id'), ?, ?, ?, ?, json_extract(j.value, '$.name'), json_extract(j.value, '$.email'), '[]', ?, json_extract(j.value, '$.hash'), json_extract(j.value, '$.tz'), ?, 'confirmed', ?, ?, json_extract(j.value, '$.lang'), ?, ?, (SELECT hide_guests FROM polls WHERE id = ?) OR ${timeHidden()}, -1, ${OWED_AT}
      FROM json_each(?) j
      WHERE EXISTS (SELECT 1 FROM polls WHERE id = ? AND user_id = ? AND status = 'open')
        AND NOT EXISTS (SELECT 1 FROM bookings x JOIN event_types e ON e.id = x.event_type_id WHERE ${TAKES("x")} AND +x.${live}
          AND x.start_utc - e.buffer_before * 60000 < ? AND x.end_utc + e.buffer_after * 60000 > ? AND NOT (x.event_type_id = ? AND x.start_utc = ?))
        AND (SELECT COUNT(*) FROM bookings WHERE event_type_id = ? AND start_utc = ? AND ${live}) <= ?
        AND ${caps.sql}
        AND EXISTS (SELECT 1 FROM event_types WHERE id = ? AND active = 1)
        AND (? IS NULL OR (${MONTH_BOOKINGS}) + ? <= ?)`)
      .bind(et.id, user.id, start, end, JSON.stringify(et.location), now, now, option.poll_id, eventType.change_hours ?? null, eventType.max_moves ?? null, option.poll_id, et.id, et.id, start, JSON.stringify(rows.map(({ token, ...r }) => r)),
        option.poll_id, user.id, ...takes(idsOf([user]), start, end), end + et.buffer_after * 60_000, start - et.buffer_before * 60_000, et.id, start,
        et.id, start, eventType.seats > 1 ? eventType.seats - n : 0,
        ...caps.binds, et.id,
        room?.max ?? null, user.id, since, n, room?.max ?? null),
    db.prepare("UPDATE polls SET status = 'booked', option_id = ?, closed_at = ? WHERE id = ? AND status = 'open' AND EXISTS (SELECT 1 FROM bookings WHERE id = ?)").bind(option.id, now, option.poll_id, rows[0].id),
  ]);
  if (res.meta.changes !== n) {
    const poll = await db.prepare("SELECT status FROM polls WHERE id = ?").bind(option.poll_id).first<{ status: string }>();
    need(poll?.status === "open", poll?.status === "booked" ? "This poll is already booked" : "This poll is closed", 409);
    if (room) {
      const used = (await db.prepare(`SELECT (${MONTH_BOOKINGS}) AS n`).bind(user.id, since).first<{ n: number }>())?.n ?? 0;
      need(used + n <= room.max, `Your plan has room for ${Math.max(0, room.max - used)} more bookings this month, and this needs ${n}.`, 402);
    }
    throw new UserError("That time was just taken", 409);
  }
  await Promise.all(guests.map((g) => guestRoom(db, g.email, 1)));
  const first: Booking = { id: rows[0].id, event_type_id: et.id, user_id: user.id, start_utc: start, end_utc: end, guest_name: guests[0].name, guest_email: guests[0].email,
    status: "confirmed", created_at: now, answers: [], location: et.location, meet_url: et.location?.kind === "link" ? et.location.url : null, poll_id: option.poll_id };
  // A real group session may already have its meeting, made by a guest who booked that time themselves. Otherwise this is the only one.
  await (eventType.seats > 1 ? addMeeting : makeMeeting)(db, cal, user, et, first);
  // A failed add is noted on the first row only. Everyone gets the note, so each is tried again and joins the one meeting.
  await db.prepare("UPDATE bookings SET location = ?, meet_url = ?, calendar_event_id = ?, calendar_connection = ?, (calendar_tries, calendar_retry_at) = (SELECT calendar_tries, calendar_retry_at FROM bookings WHERE id = ?) WHERE poll_id = ?")
    .bind(JSON.stringify(first.location ?? null), first.meet_url ?? null, first.calendar_event_id ?? null, first.calendar_connection ?? null, first.id, option.poll_id).run();
  if (first.calendar_event_id && n > 1) await shareGuests(db, cal, user, first.calendar_event_id);
  return rows.map((r) => ({ id: r.id, name: r.name, email: r.email, manage_token: r.token }));
}

/** Confirms a waiting request, then makes its meeting and calendar event like any booking. */
export async function approveBooking(db: D1Database, cal: Calendar, user: User, id: string) {
  const row = await db.prepare(`UPDATE bookings SET status = 'confirmed', scheduled_at = ?, ${OWED} WHERE id = ? AND user_id = ? AND status = 'pending' AND start_utc > ? RETURNING *`)
    .bind(Date.now(), id, user.id, Date.now()).first<Booking>();
  need(row, "No waiting request with that id");
  const b = parsed(row);
  const et = await db.prepare("SELECT * FROM event_types WHERE id = ?").bind(b.event_type_id).first<EventType>();
  if (et) await addMeeting(db, cal, user, parsed(et), b);
  return { id, status: "confirmed", start: new Date(b.start_utc).toISOString() };
}

/** Turns down a waiting request and frees its time. */
export async function declineBooking(db: D1Database, user: User, id: string, reason?: unknown) {
  const why = String(reason ?? "").trim();
  need(why.length <= 500, "Keep the reason to 500 characters or fewer");
  const res = await db.prepare(`UPDATE bookings SET status = 'declined', cancelled_by = 'owner', cancel_reason = ?, ${OWED} WHERE id = ? AND user_id = ? AND status = 'pending'`)
    .bind(why || null, id, user.id).run();
  need(res.meta.changes === 1, "No waiting request with that id");
  return { id, status: "declined" };
}

/** Requests nobody answered by their start time are declined, so the guest isn't left waiting. Returns their ids, a few at a time so each one's emails are queued before the run's database limit. */
export async function expireRequests(db: D1Database, now = Date.now()) {
  return (await db.prepare(`UPDATE bookings SET status = 'declined', cancelled_by = 'owner', cancel_reason = ?, ${OWED} WHERE id IN (SELECT id FROM bookings WHERE status = 'pending' AND start_utc <= ? ORDER BY start_utc LIMIT 25) RETURNING id`)
    .bind(EXPIRED, now).all<{ id: string }>()).results.map((r) => r.id);
}
export async function cancelBooking(db: D1Database, cal: Calendar, user: User, id: string, by: "owner" | "guest" = "owner", reason?: unknown) {
  if (by === "guest") {
    const at = await db.prepare("SELECT id, start_utc, change_hours FROM bookings WHERE id = ? AND user_id = ?").bind(id, user.id).first<Booking>();
    need(!at || !changesClosed(at), closedWords(at ?? {}, user), 409);
  }
  const why = String(reason ?? "").trim();
  need(why.length <= 500, "Keep the reason to 500 characters or fewer");
  const b = await db.prepare(`UPDATE bookings SET status = 'cancelled', cancelled_by = ?, cancel_reason = ?, ics_seq = ics_seq + 1, ${OWED} WHERE id = ? AND user_id = ? AND status IN ('confirmed', 'pending') AND end_utc > ? RETURNING calendar_event_id, location`)
    .bind(by, why || null, id, user.id, Date.now()).first<{ calendar_event_id: string | null; location: string | null }>();
  need(b, "No open booking with that id");
  return clearMeeting(db, cal, user, id, b);
}

/** One call to the calendar or Zoom; false if it failed. They go side by side: neither needs the other, and the guest waits for both. */
const tried = (what: string, id: string, work: () => Promise<unknown>) => (async () => work())().then(() => true, (e) => { console.error(what, id, e); return false; });

/** Takes a cancelled booking's meeting off the calendar and Zoom. quiet: the guest hears about it another way. */
export async function clearMeeting(db: D1Database, cal: Calendar, user: User, id: string, b: { calendar_event_id: string | null; location: string | null }, quiet = false) {
  // In a group session, the shared event and meeting stay while anyone else is still coming.
  const zoomId = (JSON.parse(b.location ?? "null") as BookedLocation | null)?.meeting_id;
  // With neither there is nothing shared to leave standing, so nothing to ask.
  const others = (b.calendar_event_id || zoomId) && await db.prepare(`SELECT COUNT(*) AS n FROM bookings WHERE status = 'confirmed' AND user_id = ?
    AND ((calendar_event_id IS NOT NULL AND calendar_event_id = ?) OR (? IS NOT NULL AND json_extract(location, '$.meeting_id') = ?))`)
    .bind(user.id, b.calendar_event_id, zoomId ?? null, zoomId ?? null).first<{ n: number }>();
  if (others && others.n) {
    if (b.calendar_event_id) await shareGuests(db, cal, user, b.calendar_event_id);
    return { id, status: "cancelled" };
  }
  const done = await Promise.all([
    !b.calendar_event_id || tried("calendar event not deleted", id, () => cal.deleteEvent(user, b.calendar_event_id!, quiet)),
    !(zoomId && cal.zoom) || tried("zoom meeting not deleted", id, () => cal.zoom!.remove(user, zoomId)),
  ]);
  if (done.includes(false)) await calendarLater(db, id);
  return { id, status: "cancelled" };
}

/** Moves a booking to a new open time of the same event type, under the same rules, in one statement. A guest who picks the time is coming to it; an owner's move asks again.
 * to: another host of a team's event type takes it over, with a meeting and calendar event of their own. */
export async function rescheduleBooking(db: D1Database, cal: Calendar, user: User, id: string, startIn: string | number, by: "owner" | "guest" = "owner", to?: { user: User; room?: Room }, timezone?: unknown, after: (work: Promise<unknown>) => void = () => {}) {
  // Asked together: the event type is found by the booking's id.
  const [bookings, types] = await db.batch([
    db.prepare("SELECT * FROM bookings WHERE id = ? AND user_id = ? AND status = 'confirmed' AND end_utc > ?").bind(id, user.id, Date.now()),
    db.prepare("SELECT * FROM event_types WHERE id = (SELECT event_type_id FROM bookings WHERE id = ?)").bind(id),
  ]);
  const cur = bookings.results[0] as Booking | undefined;
  need(cur, "No open booking with that id");
  if (by === "guest") {
    need(!changesClosed(cur), closedWords(cur, user), 409);
    need(!movesUsed(cur), movesWords(user), 409);
  }
  const et = types.results[0] as EventType | undefined;
  need(et && (et as unknown as { active: number }).active, "This event type was deleted, so its bookings can't be moved. Cancel and book again.");
  need(by !== "guest" || !et.requires_approval, `${user.name} approves each time. Cancel this booking, then ask for another time.`, 409);
  // As at booking: an unknown one is left out, and the booking keeps what it had.
  let guestTz: string | null = null;
  try { if (timezone) guestTz = checkTimezone(timezone); } catch { /* keep the booking's */ }
  const e = { ...parsed(et), minutes: (cur.end_utc - cur.start_utc) / 60_000 };
  need(typeFor(e, cur).seats <= 1, "Group bookings can't be moved. Cancel this one and book another time.");
  const start = typeof startIn === "number" ? startIn : Date.parse(startIn);
  need(start !== cur.start_utc, "That's the time it's already booked for");
  let mates: User[] = [];
  const host = to?.user ?? user;
  // Asked together, and the guest's day still refuses first.
  const [guest, time] = await Promise.allSettled([guestRoom(db, cur.guest_email), (async () => {
    if (e.mode === "collective") mates = await matesOf(db, id);
    await checkTime(db, cal, host, e, start, id, mates);
  })()]);
  if (guest.status === "rejected") throw guest.reason;
  if (time.status === "rejected") throw time.reason;
  const busy = idsOf([host, ...mates]);
  const caps = capSql(e, host.id, start, host.timezone, id);
  const end = start + e.minutes * 60_000;
  // What's already made is the old host's, so a new one starts without it.
  const had = parsed(cur), { meeting_id: zoomId, join_url: _, ...place } = had.location ?? ({} as Partial<BookedLocation>);
  const row = await db.prepare(
    `UPDATE bookings SET start_utc = ?, end_utc = ?, guest_tz = COALESCE(?, guest_tz), confirmed_for = ?, release_at = NULL, scheduled_at = ?, change_hours = CASE WHEN ? THEN change_hours END, moves_left = moves_left - ?, ics_seq = ics_seq + 1, ${OWED}, user_id = ?${to ? ", calendar_event_id = NULL, calendar_connection = NULL, location = ?, meet_url = ?" : ""} WHERE id = ? AND user_id = ? AND status = 'confirmed' AND (? = 0 OR moves_left IS NULL OR moves_left > 0)
       AND NOT EXISTS (SELECT 1 FROM bookings x JOIN event_types t ON t.id = x.event_type_id WHERE ${TAKES("x")} AND x.id <> ? AND +x.status IN ('confirmed', 'pending')
         AND x.start_utc - t.buffer_before * 60000 < ? AND x.end_utc + t.buffer_after * 60000 > ?)
       AND ${caps.sql}
       AND (? IS NULL OR (${MONTH_BOOKINGS}) < ?) RETURNING *`,
  ).bind(start, end, guestTz, by === "guest" ? start : null, Date.now(), by === "guest" ? 1 : 0, by === "guest" ? 1 : 0, host.id, ...(to ? [had.location ? JSON.stringify(place) : null, had.location?.kind === "link" ? had.location.url : null] : []), id, user.id, by === "guest" ? 1 : 0, ...takes(busy, start, end), id, end + e.buffer_after * 60_000, start - e.buffer_before * 60_000,
    ...caps.binds, to?.room?.max ?? null, host.id, monthStart(host.timezone), to?.room?.max ?? null).first<Booking>();
  // Two moves sent at once: the other one may have been the last allowed.
  if (!row && by === "guest" && cur.moves_left != null) {
    const left = await db.prepare("SELECT moves_left FROM bookings WHERE id = ?").bind(id).first<Booking>();
    need(!movesUsed(left ?? {}), movesWords(user), 409);
  }
  need(row, "That time was just taken");
  const counted = () => guestRoom(db, cur.guest_email, 1);
  const moved = { id, status: "confirmed", start: new Date(start).toISOString(), end: new Date(end).toISOString() };
  if (to) {
    await counted();
    await Promise.all([
      cur.calendar_event_id && tried("calendar event not deleted", id, () => cal.deleteEvent(user, cur.calendar_event_id!, false, cur.calendar_connection)),
      zoomId && cal.zoom && tried("zoom meeting not deleted", id, () => cal.zoom!.remove(user, zoomId)),
    ]);
    await addMeeting(db, cal, host, e, parsed(row));
    return moved;
  }
  // From the row as changed: an entry or a Zoom meeting saved since the first look is on it, not on cur.
  const event = row.calendar_event_id, meeting = parsed(row).location?.meeting_id;
  // The guest is counted beside the calendar's move: neither needs the other. Both finish before either one's error is said.
  const [count, calendar] = await Promise.allSettled([counted(), (async () => {
    const done = await Promise.all([
      !event || tried("calendar event not moved", id, () => cal.moveEvent(user, event, start, end, movesUsed(row) ? row : undefined)),
      !(meeting && cal.zoom) || tried("zoom meeting not moved", id, () => cal.zoom!.move(user, meeting, start, e.minutes)),
    ]);
    if (done.includes(false)) await calendarLater(db, id);
  })()]);
  // Another move may have come in while these were on their way, and the slower one lands last. The retry then writes the time
  // that counts. After the answer: the guest doesn't wait for this.
  if (event || (meeting && cal.zoom)) after(calendarLater(db, id, start).catch((e) => console.error("later move not checked", id, e)));
  if (count.status === "rejected") throw count.reason;
  if (calendar.status === "rejected") throw calendar.reason;
  return moved;
}

/** The booking, its event type and owner for a guest's manage token, or null. The owner's name covers everyone who joins. */
export async function findByToken(db: D1Database, token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const hash = await hashToken(token), of = (sql: string) => db.prepare(sql).bind(hash), its = (column: string) => `(SELECT ${column} FROM bookings WHERE manage_hash = ?)`;
  // Asked together: the event type and owner are found by the same link as the booking.
  const [bookings, types, users] = await db.batch([
    of("SELECT * FROM bookings WHERE manage_hash = ?"),
    of(TYPE_BY_ID.replace("e.id = ?", "e.id = " + its("event_type_id"))),
    of("SELECT * FROM users WHERE id = " + its("user_id")),
  ]);
  const b = bookings.results[0] as Booking | undefined, et = types.results[0] as EventType | undefined, user = users.results[0] as User | undefined;
  if (!b || !et || !user) return null;
  const mates = et.mode === "collective" ? await matesOf(db, b.id) : [];
  return { b: parsed(b), et: typeFor(parsed(et), b), user: { ...user, name: nameList([user, ...mates].map((u) => u.name)) }, mates, names: [user, ...mates].map((u) => u.name) };
}
