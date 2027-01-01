// Event types: finding, checking, making and deleting them.
import { BY_HANDLE } from "../account/profile.ts";
import { checkQuestions } from "../events/questions.ts";
import { PLACES } from "../events/places.ts";
import { checkLengths, firstPlace, keptByLengths, placesOf, withOtherPlaces } from "../events/lengths.ts";
import { hoursId } from "../events/hours.ts";
import { checkLocation, checkPlaces, type Location } from "../events/location.ts";
import { type AfterBooking } from "./after.ts";
import { LOCKS, type Lock } from "../shared/locks.ts";
import { type User, type EventLimits, type EventType, EVERY, type Repeats, MODES, type Mode, LIMIT_RANGES, LIMIT_KEYS, parsed, nameList, type Room, UserError, MAX_EVENT_TYPES, TYPES_USED, SLUG, need, MAX_RUN } from "./base.ts";

export async function findPublic(db: D1Database, handle: string, slug: string) {
  // Asked together: the event type finds its owner by the same words as the first read.
  const [users, types] = await db.batch([
    db.prepare("SELECT * FROM users WHERE " + BY_HANDLE).bind(handle),
    db.prepare(`SELECT * FROM event_types WHERE user_id = (SELECT id FROM users WHERE ${BY_HANDLE}) AND slug = ?2 AND team_id IS NULL AND active = 1`).bind(handle, slug),
  ]);
  const user = users.results[0] as User | undefined, et = types.results[0] as EventType | undefined;
  need(user, "No such person", 404);
  need(et, "No such event", 404);
  return { user, et: parsed(et) };
}

/** The owner's own event types. A team's are in team-events.ts. */
export async function listEventTypes(db: D1Database, user: User) {
  return (await db.prepare("SELECT * FROM event_types WHERE user_id = ? AND team_id IS NULL AND active = 1 ORDER BY minutes, title").bind(user.id).all<EventType>()).results.map(parsed);
}

type EventInput = { hide_guests?: unknown; guests_off?: unknown; lengths?: unknown; change_hours?: unknown; hours_id?: unknown; start_every?: unknown; max_moves?: unknown; slug: string; title: string; minutes: number; description?: string; questions?: unknown; location?: unknown; requires_approval?: unknown; hidden?: unknown; seats?: unknown; confirm_hours?: unknown; release_hours?: unknown;
  /** Already checked by checkAfter in address.ts, which needs to know this server's own address. */
  after_booking?: AfterBooking | null;
  /** Already checked by writeChoice in calendar.ts, which knows the owner's calendars. */
  write_calendar?: EventType["write_calendar"];
  repeats?: unknown;
  waitlist?: unknown;
  /** Only for a team's. */
  mode?: unknown } & Partial<EventLimits>;

/** What guests can choose when they book a run. */
function checkRepeats(v: unknown): Repeats | null {
  if (v == null) return null;
  const { every, max } = v as { every?: unknown; max?: unknown };
  need(Array.isArray(every) && every.length && every.every((n) => EVERY.includes(n)), "Repeats can be every 1, 2 or 4 weeks");
  need(Number.isInteger(max) && (max as number) >= 2 && (max as number) <= MAX_RUN, `The most meetings in a row must be 2 to ${MAX_RUN}`);
  return { every: EVERY.filter((n) => every.includes(n)), max: max as number };
}

function checkEvent(a: EventInput) {
  const lengths = checkLengths(a.lengths);
  // The first length is the usual one.
  if (lengths) a = { ...a, minutes: lengths[0]!.minutes };
  need(SLUG.test(a.slug ?? ""), "Slug must be lowercase letters, digits and dashes");
  need(typeof a.title === "string" && a.title.trim() && a.title.length <= 100, "Title is required, up to 100 characters");
  need(Number.isInteger(a.minutes) && a.minutes >= 5 && a.minutes <= 480, "Minutes must be a whole number from 5 to 480");
  const limits = {} as EventLimits;
  for (const k of LIMIT_KEYS) {
    const v = a[k] ?? 0, [lo, hi, msg] = LIMIT_RANGES[k];
    need(Number.isInteger(v) && v >= lo && v <= hi, msg);
    limits[k] = v;
  }
  const seats = a.seats ?? 1;
  need(Number.isInteger(seats) && (seats as number) >= 1 && (seats as number) <= 100, "Guests per time must be a whole number from 1 to 100");
  const change = a.change_hours ?? null;
  need(change === null || (Number.isInteger(change) && (change as number) >= 1 && (change as number) <= 720), "Hours before must be 1 to 720, or empty for any time before");
  const moves = a.max_moves ?? null;
  need(moves === null || (Number.isInteger(moves) && (moves as number) >= 1 && (moves as number) <= 10), "Times a guest can move must be 1 to 10, or empty for as often as they like");
  const step = (a.start_every ?? null) as number | null;
  need(step === null || step === 15 || step === 30, "Start times must be every 15 or 30 minutes, or empty for the length");
  const confirm = a.confirm_hours ?? null;
  need(confirm === null || (Number.isInteger(confirm) && (confirm as number) >= 2 && (confirm as number) <= 72), "Confirm hours must be 2 to 72, or empty to not ask");
  const release = a.release_hours ?? null;
  need(release === null || (Number.isInteger(release) && (release as number) >= 2 && confirm !== null && (release as number) <= (confirm as number) - 2),
    "Release hours must be at least 2, and at least 2 fewer than the confirm hours, or empty to never free the time");
  const mode = (a.mode ?? null) as Mode | null;
  const hours = (a.hours_id ?? null) as string | null;
  need(!lengths || ((seats as number) === 1 && mode === null), "Several lengths only work with one guest per time, on your own event types");
  if (mode !== null) {
    need(MODES.includes(mode), "mode is round_robin or collective");
    need(seats === 1, "A team event type takes one guest per time");
    need(!a.write_calendar, "A team event type's bookings go to each host's own calendar");
    need(hours === null, "A team event type uses each host's first set of hours");
  }
  const repeats = checkRepeats(a.repeats);
  return { hide_guests: Boolean(a.hide_guests), guests_off: a.guests_off ? 1 : 0, lengths, seats: seats as number, slug: a.slug, title: a.title.trim(), minutes: a.minutes, description: String(a.description ?? "").slice(0, 1000), questions: checkQuestions(a.questions ?? []), ...limits, requires_approval: a.requires_approval ? 1 : 0, hidden: a.hidden ? 1 : 0,
    change_hours: change as number | null, hours_id: hours, start_every: step, max_moves: moves as number | null, confirm_hours: confirm as number | null, release_hours: release as number | null, after_booking: a.after_booking ?? null, write_calendar: a.write_calendar ?? null, mode,
    // Every time in a run is booked at once, so it can't wait for approval or be shared, and a team's has no one host to hold them all.
    repeats: a.requires_approval || (seats as number) > 1 || mode !== null ? null : repeats,
    // One guest hears about one time, so it has to be one guest's to take, with one person.
    waitlist: a.waitlist && seats === 1 && mode === null ? 1 : 0 };
}

/** Settings a team shares with its members, checked. They're each member's to host, so any place can be chosen here. */
export function sharedFields(a: Partial<EventInput>, cur: Omit<EventInput, "location"> & { location: Location | null } | null) {
  need(a.write_calendar == null, "Bookings go to each member's own calendar");
  if (a.confirm_hours === null && a.release_hours === undefined) a = { ...a, release_hours: null };
  const { hidden: _, mode: __, write_calendar: ___, waitlist: ____, hours_id: _____, ...f } = checkEvent({ ...cur, ...a, mode: null, hours_id: null } as EventInput);
  need(!f.lengths, "Several lengths only work on your own event types");
  if (f.slug !== cur?.slug) needOpens(f.slug);
  const location = a.location === undefined ? cur?.location ?? null : checkLocation(a.location, true, true, true);
  return { ...f, location };
}

export class SlugTaken extends UserError {}
export async function uniqueSlug<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (String(e).includes("UNIQUE")) throw new SlugTaken("That slug is already used");
    throw e;
  }
}

/** An ending that opens another page on an owner's own web address (onOwnAddress in domains/own-address.ts). A SlugTaken, so a member's copy gets a number instead. Leave out handle when it's no one's link yet. */
function needOpens(slug: string, handle?: string) {
  if (slug === "privacy" || slug === "terms" || slug === handle) throw new SlugTaken("Pick another ending for this link, because privacy, terms and your own handle open other pages.");
}

const stored = (et: { slug: string; team_id?: string | null }) => et.team_id ? `${et.slug}~${et.team_id}` : et.slug;

/** A team's rule on where it meets. One chosen before the rule can stay, so other changes can still be saved. Leave out from for a new event type. */
export async function needPlace(db: D1Database, teamId: string, to: Location | null, from?: Location | null) {
  if (from !== undefined && from?.kind === to?.kind) return;
  const r = await db.prepare("SELECT places FROM team_rules WHERE team_id = ?").bind(teamId).first<{ places: string | null }>(), places = JSON.parse(r?.places ?? "null") as Location["kind"][] | null;
  need(!places || (to && places.includes(to.kind)), `Your team only allows ${nameList((places ?? []).map((k) => PLACES[k]), "or")} as the meeting place`);
}

/** meetReady: Google Calendar is connected, so Google Meet can be the location. It's also the default then. zoomReady: the same for Zoom.
 * room: the plan's event type limit, checked in the insert so parallel requests can't pass it. */
export async function createEventType(db: D1Database, user: User, a: EventInput, meetReady = false, zoomReady = false, teamsReady = false, room?: Room, team: string | null = null, managed: string | null = null) {
  need(Boolean(team) === (a.mode != null), "mode is only for a team's event types");
  const location = a.location === undefined ? (meetReady ? { kind: "google_meet" as const } : null) : checkPlaces(a.location, meetReady, zoomReady, teamsReady);
  need(!Array.isArray(location) || !team, "Several places only work on your own event types");
  // Never chosen is NULL, which the first Google account fills. A chosen "none" is stored as "null". The editor sends [] when nothing was added.
  const unchosen = !meetReady && (a.location === undefined || (Array.isArray(a.location) && !a.location.length));
  const checked = checkEvent({ ...a, hours_id: await hoursId(db, user, a.hours_id) });
  // A team's own don't open on anyone's address.
  if (!team) needOpens(checked.slug, user.handle);
  // Guests of one session share one meeting, so they can't each pick where it is.
  need(!Array.isArray(location) || checked.seats <= 1, "Several places only work with one guest per time");
  const et = { id: "et_" + crypto.randomUUID(), user_id: user.id, ...checked, release_since: checked.release_hours === null ? null : Date.now(), location, team_id: team, managed_id: managed };
  const res = await uniqueSlug(() => db.prepare(`INSERT INTO event_types (id, user_id, slug, title, minutes, description, questions, location, buffer_before, buffer_after, min_notice, max_days_ahead, daily_cap, week_cap, month_cap, change_hours, max_moves, lengths, guests_off, requires_approval, hidden, seats, confirm_hours, release_hours, release_since, after_booking, write_calendar, repeats, waitlist, team_id, mode, managed_id, hide_guests, hours_id, start_every)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${managed ? "NOT EXISTS (SELECT 1 FROM event_types WHERE managed_id = ? AND user_id = ? AND active = 1)" : `(${TYPES_USED}) < ?`}`)
    .bind(et.id, et.user_id, stored(et), et.title, et.minutes, et.description, JSON.stringify(et.questions), unchosen ? null : JSON.stringify(location), ...LIMIT_KEYS.map((k) => et[k]), et.change_hours, et.max_moves, et.lengths && JSON.stringify(et.lengths), et.guests_off, et.requires_approval, et.hidden, et.seats, et.confirm_hours, et.release_hours, et.release_since, et.after_booking && JSON.stringify(et.after_booking), et.write_calendar && JSON.stringify(et.write_calendar), et.repeats && JSON.stringify(et.repeats), et.waitlist, team, et.mode, managed, Number(et.hide_guests), et.hours_id ?? null, et.start_every ?? null,
      ...(managed ? [managed, user.id] : [user.id, user.id, Math.min(room?.max ?? MAX_EVENT_TYPES, MAX_EVENT_TYPES)])).run());
  // They have it already.
  if (managed) return et;
  if (room && room.max <= MAX_EVENT_TYPES && res.meta.changes !== 1) throw room.full;
  need(res.meta.changes === 1, `You can have up to ${MAX_EVENT_TYPES} event types`);
  return et;
}

export async function updateEventType(db: D1Database, user: User, id: string, a: Partial<EventInput>, meetReady = false, zoomReady = false, teamsReady = false) {
  const row = await db.prepare("SELECT * FROM event_types WHERE id = ? AND user_id = ? AND active = 1").bind(id, user.id).first<EventType>();
  need(row, "No such event", 404);
  const cur = parsed(row);
  const hours = a.hours_id === undefined ? cur.hours_id ?? null : await hoursId(db, user, a.hours_id);
  // Nobody is asked any more, so nobody's time can be freed for not answering.
  if (a.confirm_hours === null && a.release_hours === undefined) a = { ...a, release_hours: null };
  keptByLengths(cur, a);
  const next = checkEvent({ ...cur, ...a, hours_id: hours });
  // Only a new ending is checked: one chosen before these were refused must not stop its owner saving anything else.
  if (!cur.team_id && next.slug !== cur.slug) needOpens(next.slug, user.handle);
  need(Boolean(cur.team_id) === (next.mode !== null), "mode is only for a team's event types");
  const release_since = next.release_hours === null ? null : cur.release_since ?? Date.now();
  // Keeping Google Meet is fine even after the calendar is disconnected; choosing it anew needs the calendar.
  // Keeping Google Meet or Zoom is allowed after a disconnect, so other changes can still be saved.
  const had = cur.places ?? (cur.location ? [cur.location] : []), sent = withOtherPlaces(cur.places, a.location);
  const keeps = [sent].flat().every((l) => had.some((h) => h.kind === (l as Location | null | undefined)?.kind));
  const location = sent === undefined ? cur.places ?? cur.location : checkPlaces(sent, meetReady || keeps, zoomReady || keeps, teamsReady || keeps);
  need((!Array.isArray(location) && !next.lengths) || (!cur.team_id && !cur.managed_id), "Several places or lengths only work on your own event types");
  need(!Array.isArray(location) || next.seats <= 1, "Several places only work with one guest per time");
  const m = cur.managed_id ? await db.prepare("SELECT locked, updated_at, team_id FROM managed_types WHERE id = ?").bind(cur.managed_id).first<{ locked: string; updated_at: number; team_id: string }>() : null;
  if (m) {
    const to = { ...next, location: firstPlace(location) }, at = (e: typeof to, f: keyof typeof to) => JSON.stringify(e[f] ?? null);
    const fixed = (JSON.parse(m.locked) as Lock[]).filter((k) => LOCKS[k][1].some((f) => at(to, f) !== at(cur as unknown as typeof to, f)));
    if (fixed.length) throw new UserError("Locked by your team admin: " + fixed.map((k) => LOCKS[k][0].toLowerCase()).join(", "), 403);
    // It was hidden until its owner could host it.
    if (cur.hidden && !next.hidden) checkLocation(firstPlace(location), meetReady, zoomReady, teamsReady);
  }
  const teamId = cur.team_id ?? m?.team_id;
  if (teamId) await needPlace(db, teamId, firstPlace(location), cur.location);
  const res = await uniqueSlug(() => db.prepare(`UPDATE event_types SET slug = ?, title = ?, minutes = ?, description = ?, questions = ?, location = ?,
    buffer_before = ?, buffer_after = ?, min_notice = ?, max_days_ahead = ?, daily_cap = ?, week_cap = ?, month_cap = ?, change_hours = ?, max_moves = ?, lengths = ?, guests_off = ?, requires_approval = ?, hidden = ?, seats = ?, confirm_hours = ?, release_hours = ?, release_since = ?, after_booking = ?, write_calendar = ?, repeats = ?, waitlist = ?, mode = ?, hide_guests = ?, hours_id = ?, start_every = ? WHERE id = ? AND managed_id IS ? AND (managed_id IS NULL OR (SELECT updated_at FROM managed_types WHERE id = managed_id) = ?)`)
    .bind(stored({ slug: next.slug, team_id: cur.team_id }), next.title, next.minutes, next.description, JSON.stringify(next.questions),
      // No place sent, or a type's never chosen one sent back as null or the editor's empty list: the column stays as it is.
      sent === undefined || (row.location === null && (sent === null || (Array.isArray(sent) && !sent.length))) ? row.location ?? null : JSON.stringify(location), ...LIMIT_KEYS.map((k) => next[k]), next.change_hours, next.max_moves, next.lengths && JSON.stringify(next.lengths), next.guests_off, next.requires_approval, next.hidden, next.seats, next.confirm_hours, next.release_hours, release_since, next.after_booking && JSON.stringify(next.after_booking), next.write_calendar && JSON.stringify(next.write_calendar), next.repeats && JSON.stringify(next.repeats), next.waitlist, next.mode, Number(next.hide_guests), next.hours_id ?? null, next.start_every ?? null, id, cur.managed_id ?? null, m?.updated_at ?? null).run());
  need(res.meta.changes === 1, "Your team admin just changed this event type. Open it again, then make your change.", 409);
  // Turned off, so deadlines already given are dropped.
  if (cur.release_since && !release_since) await db.prepare("UPDATE bookings SET release_at = NULL WHERE event_type_id = ? AND release_at IS NOT NULL").bind(id).run();
  return { ...cur, ...next, release_since, places: undefined, ...placesOf(location) };
}

export async function deleteEventType(db: D1Database, user: User, id: string) {
  if (await db.prepare("SELECT 1 FROM event_types WHERE id = ? AND user_id = ? AND active = 1 AND managed_id IS NOT NULL").bind(id, user.id).first()) throw new UserError("Your team admin manages this event type, so only they can take it away. You can hide it from your page.", 403);
  // Hide rather than delete so past bookings keep their event; free the slug for reuse.
  // One that was never booked or polled, and links nobody used, are removed for good.
  const [res] = await db.batch([
    db.prepare("UPDATE event_types SET active = 0, slug = slug || '~' || substr(id, 4, 8) WHERE id = ? AND user_id = ? AND active = 1").bind(id, user.id),
    db.prepare("DELETE FROM once_links WHERE event_type_id = ?1 AND user_id = ?2 AND (used_at IS NULL OR NOT EXISTS (SELECT 1 FROM bookings WHERE event_type_id = ?1))").bind(id, user.id),
    db.prepare("UPDATE polls SET status = 'closed', closed_at = ? WHERE event_type_id = ? AND user_id = ? AND status = 'open'").bind(Date.now(), id, user.id),
    db.prepare("DELETE FROM waitlist_entries WHERE event_type_id = ? AND user_id = ?").bind(id, user.id),
    db.prepare("DELETE FROM event_types WHERE id = ?1 AND user_id = ?2 AND active = 0 AND NOT EXISTS (SELECT 1 FROM bookings WHERE event_type_id = ?1) AND NOT EXISTS (SELECT 1 FROM polls WHERE event_type_id = ?1)").bind(id, user.id),
  ]);
  need(res.meta.changes === 1, "No such event", 404);
  // Its visit totals have no one to show them to now.
  await db.prepare("DELETE FROM visits WHERE event_type_id = ?1 AND NOT EXISTS (SELECT 1 FROM event_types WHERE id = ?1)").bind(id).run();
  return { id, deleted: true };
}
