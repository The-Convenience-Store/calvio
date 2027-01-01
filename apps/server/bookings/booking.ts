// Every action lives here once; the public API, the page and the MCP tools all call these.
import { checkHours, limitBroken, localDay, openTimes, periodsOf, sharedPiece, sharedStarts, zonedToUtc, type Limits, type Window } from "../slots/slots.ts";
import { checkTimezone, BY_HANDLE } from "../account/profile.ts";
import { checkAnswers, checkQuestions, type Answer, type Question } from "../events/questions.ts";
import { PLACES } from "../events/places.ts";
import { capFull, capSql, inRoom } from "./caps.ts";
import { colleagues } from "./colleagues.ts";
import { changesClosed, closedWords, movesUsed, movesWords } from "./cutoff.ts";
import { checkLengths, firstPlace, keptByLengths, picked, placesOf, withOtherPlaces, type Length } from "../events/lengths.ts";
import { datesInAll, hoursId, openElsewhere } from "../events/hours.ts";
import { refuseBlocked } from "./blocked.ts";
import { bookingNote, sharedWhere, checkLocation, checkPlaces, PHONE, type BookedLocation, type Location } from "../events/location.ts";
import { manageToken } from "../mail/email.ts";
import { outOfCalls } from "../hooks/webhooks.ts";
import type { AfterBooking } from "./after.ts";
import { LOCKS, type Lock } from "../shared/locks.ts";
import { keepLang, say } from "../pages/words.ts";

export type Env = {
  DB: D1Database; PHOTOS?: R2Bucket; ASSETS?: Fetcher; APP_NAME: string; OWNER_TOKEN?: string; OWNER_HANDLE?: string;
  TOKEN_KEY?: string; GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string;
  MICROSOFT_CLIENT_ID?: string; MICROSOFT_CLIENT_SECRET?: string; MICROSOFT_TENANT?: string;
  MICROSOFT_AUTH_URL?: string; MICROSOFT_TOKEN_URL?: string; MICROSOFT_API_URL?: string;
  GOOGLE_AUTH_URL?: string; GOOGLE_TOKEN_URL?: string; GOOGLE_REVOKE_URL?: string; GOOGLE_API_URL?: string;
  /** Lets CalDAV servers use plain http, for local testing only. */
  CALDAV_ALLOW_HTTP?: string;
  ZOOM_CLIENT_ID?: string; ZOOM_CLIENT_SECRET?: string; ZOOM_OAUTH_URL?: string; ZOOM_API_URL?: string;
  /** Where owners add the hosted app in Zapier: its public page or an invite link. */
  ZAPIER_URL?: string;
  RESEND_API_KEY?: string; EMAIL_FROM?: string; RESEND_API_URL?: string;
  /** Cloudflare's send_email binding, used instead of Resend when it's there. EMAIL_DAILY_CAP is the most mails in a day, either way. */
  EMAIL?: SendEmail; EMAIL_DAILY_CAP?: string;
  /** Signs the delivery results Resend sends to /email/events. Unset: that address is off and nothing is said about delivery. */
  RESEND_WEBHOOK_SECRET?: string;
  /** The store's Platform (its issuer). Unset on a self-hosted server, which has its own sign-in (signin.ts) instead. */
  ACCOUNT_URL?: string; ACCOUNT_CLIENT_ID?: string; ACCOUNT_CLIENT_SECRET?: string;
  /** With Platform: this app's row id and API audience, Platform's public keys, and its service binding. */
  APP_ID?: string; APP_AUDIENCE?: string; PLATFORM_JWKS?: string; PLATFORM?: import("../platform/platform.ts").PlatformApi;
  /** Self-hosted sign-in. Who may make an account: emails and "@domain" entries, comma separated. Empty: only the first-run setup. */
  ALLOWED_EMAILS?: string;
  /** This server's public address, like https://book.example. Sign-in links in emails use it instead of the request's host. */
  APP_URL?: string;
  /** Who may sign up: "open" or "allowlist". Unset: open on a local server, ALLOWED_EMAILS on a public one. */
  SIGNUP?: string;
  /** Install reports (telemetry.ts). INSTALL_REPORTS=off or DO_NOT_TRACK=1 stops them; TELEMETRY_RECEIVE=on takes other servers' reports. */
  INSTALL_REPORTS?: string; DO_NOT_TRACK?: string; TELEMETRY_URL?: string; TELEMETRY_RECEIVE?: string;
  /** Guest languages nobody who speaks them has read yet, turned on anyway, such as "de,fr". See docs/languages.md. */
  GUEST_LANGS?: string;
  GITHUB_CLIENT_ID?: string; GITHUB_CLIENT_SECRET?: string;
  /** A company's own OpenID Connect provider. Shown only as a small link on the sign-in page. */
  OIDC_ISSUER?: string; OIDC_CLIENT_ID?: string; OIDC_CLIENT_SECRET?: string; OIDC_NAME?: string; OIDC_TRUST_EMAIL?: string;
  /** Cloudflare Access in front of the server: its team domain (team.cloudflareaccess.com) and the application's AUD tag. */
  CF_ACCESS_TEAM_DOMAIN?: string; CF_ACCESS_AUD?: string;
  /** Makes guests' manage links. Falls back to OWNER_TOKEN, so self-hosted links keep working. */
  LINK_KEY?: string;
  /** Who runs this server and how to reach them, for the privacy and terms pages. */
  OPERATOR_NAME?: string; CONTACT_EMAIL?: string;
  /** Days to keep a routing form's answers from people who never booked. Unset: 180. */
  FORM_RETENTION_DAYS?: string;
  /** Cloudflare Turnstile on the public booking form. Both set turns it on. */
  TURNSTILE_SITE_KEY?: string; TURNSTILE_SECRET?: string;
  /** Owners' own web addresses (domains.ts), through Cloudflare custom hostnames. All three set, with APP_URL, turns them on.
   * CUSTOM_HOST_TARGET is what an owner's CNAME record points at. */
  CF_ZONE_ID?: string; CF_API_TOKEN?: string; CUSTOM_HOST_TARGET?: string; CF_API_URL?: string; TWILIO_API_URL?: string; DNS_URL?: string;
  /** Per request on an owner's own web address: the only owner whose things it may show. */
  only?: string;
  /** Per request: where this owner's guests go, when that's their own web address. */
  site?: string;
  /** Per request: an assistant that may only read, so it gets no private link that could change something. */
  readOnly?: boolean;
  /** Per request: the site's address (APP_URL where set, so emailed links can't be pointed at another host), a way to finish work after the response, and whether this server is local (signin.ts isLocal). */
  /** New visits to booking pages counted in a day, on the whole server: a number, or "off" for no limit. */
  VISITS_A_DAY?: string;
  origin?: string; waitUntil?: (p: Promise<unknown>) => void; local?: boolean;
};
export type User = { id: string; handle: string; name: string; email: string; timezone: string; welcome: string; hour12: number; photo_key: string | null; logo_key?: string | null; brand_color?: string | null; open_color?: string | null; hide_app_name?: number; /** One language for all their guests. Null: each guest's own. */ guest_lang?: string | null; account_verified?: number; remind_24h: number; remind_1h: number; notify_minutes?: number; setup_step?: number; /** When they first copied a link to their page. Null: search engines are asked not to list it. */ shared_at?: number | null; token_name?: string; /** The calendar account that gets new bookings. Null: the first one connected. */ write_connection?: string | null };
export type EventLimits = { buffer_before: number; buffer_after: number; min_notice: number; max_days_ahead: number; daily_cap: number; week_cap: number; month_cap: number };
export type EventType = { hide_guests?: boolean; /** Set for a group's booking page when guests will see each other. */ guests_seen?: boolean; guests_off?: number; lengths?: Length[] | null; /** The set of hours it's offered in. Null: the owner's first. */ hours_id?: string | null; /** Minutes from one start to the next: 15 or 30. Null: the meeting's length. */ start_every?: number | null; /** Set when there are several. location is the first. */ places?: Location[]; /** Guests can cancel or move until this many hours before. Null: any time before. */ change_hours?: number | null; /** How often a guest can move one booking. Null: any number of times. */ max_moves?: number | null; id: string; user_id: string; slug: string; title: string; minutes: number; description: string; questions: Question[]; location: Location | null; requires_approval: number; hidden: number; seats: number;
  /** Hours before the start that guests are asked whether they're coming. Null: not asked. */
  confirm_hours?: number | null;
  /** Hours before the start that an unconfirmed booking's time is freed. Null: never. release_since is when that was turned on. */
  release_hours?: number | null; release_since?: number | null;
  /** What guests see once they've booked. Null: the usual confirmation. */
  after_booking?: AfterBooking | null;
  /** How guests can book it again and again at the same time, every so many weeks and up to max meetings. Null: one at a time. */
  repeats?: Repeats | null;
  /** 1 when guests who find no time can ask to hear if one opens up. */
  waitlist?: number;
  /** The calendar its bookings go to. Null: the owner's default. */
  write_calendar?: { connection_id: string; calendar_id: string } | null;
  /** The team it belongs to, and whether a free host takes each booking or every host joins. Null for a person's own. */
  team_id?: string | null; mode?: Mode | null;
  /** The team's shared event type a member's copy follows. See managed.ts. */
  managed_id?: string | null;
  /** Where to book it again, without the leading slash. Null: the owner's own page. Only on a booking's event type. */
  page?: string | null } & EventLimits;
/** Weeks between the meetings of a run, and the most meetings in one. */
export const EVERY = [1, 2, 4], MAX_RUN = 26;
export type Repeats = { every: number[]; max: number };
export const MODES = ["round_robin", "collective"] as const;
export type Mode = (typeof MODES)[number];

const LIMIT_RANGES: Record<keyof EventLimits, [number, number, string]> = {
  buffer_before: [0, 240, "Buffer before must be 0 to 240 minutes"],
  buffer_after: [0, 240, "Buffer after must be 0 to 240 minutes"],
  min_notice: [0, 43200, "Minimum notice must be 0 to 43200 minutes (30 days)"],
  max_days_ahead: [0, 730, "Days ahead must be 0 (no limit) to 730"],
  daily_cap: [0, 100, "Daily cap must be 0 (no limit) to 100"],
  week_cap: [0, 700, "Bookings per week must be 0 (no limit) to 700"],
  month_cap: [0, 3100, "Bookings per month must be 0 (no limit) to 3100"],
};
const LIMIT_KEYS = Object.keys(LIMIT_RANGES) as (keyof EventLimits)[];

const limitsOf = (et: EventLimits): Limits => ({
  bufferBefore: et.buffer_before, bufferAfter: et.buffer_after, minNotice: et.min_notice,
  maxDaysAhead: et.max_days_ahead,
});
export type Booking = {
  /** 1 when this booking's invite hid its guests from each other. */
  guests_hidden?: number;
  /** Colleagues the guest added, for their own page. */
  guests?: string[];
  change_hours?: number | null;
  /** How many more times the guest can move it. Null: any number. */
  moves_left?: number | null;
  /** Set when the owner booked this from a poll. Everyone from one poll shares its meeting. */
  poll_id?: string | null;
  /** What the guest reads, such as de. Null is English. */
  guest_lang?: string | null;
  id: string; event_type_id: string; user_id: string; start_utc: number; end_utc: number;
  guest_name: string; guest_email: string; status: string; created_at: number;
  calendar_event_id?: string | null; /** The connected account holding that event. */ calendar_connection?: string | null; meet_url?: string | null; answers: Answer[]; location?: BookedLocation | null;
  cancel_reason?: string | null; cancelled_by?: string | null; scheduled_at?: number | null;
  /** The start time the guest said they're coming to. */
  confirmed_for?: number | null;
  /** When this time is freed unless the guest confirms. Null: it won't be. */
  release_at?: number | null;
  /** When the owner said the guest didn't come. */
  no_show_at?: number | null;
  /** The other hosts, when a whole team joins. */
  mates?: { name: string; email: string }[];
  /** The run it was booked in, and its place there. */
  series_id?: string | null; series_no?: number | null;
  /** While its calendar event is made: one email tells the guest about the whole run, so the calendar doesn't. */
  quiet?: boolean;
  /** Only on the booking just made: the guest's manage token. The database keeps its hash. */
  manage_token?: string;
};

// D1 hands back JSON columns as text.
export const parsed = <T extends { questions?: unknown; answers?: unknown; location?: unknown; after_booking?: unknown; write_calendar?: unknown; repeats?: unknown; team_id?: unknown; slug?: unknown; hide_guests?: unknown }>(row: T): T => ({
  ...row,
  ...(row.team_id && typeof row.slug === "string" ? { slug: row.slug.split("~")[0] } : {}),
  ...("questions" in row ? { questions: JSON.parse(String(row.questions ?? "[]")) } : {}),
  ...("answers" in row ? { answers: JSON.parse(String(row.answers ?? "[]")) } : {}),
  ...("location" in row ? placesOf(JSON.parse(String(row.location ?? "null"))) : {}),
  ...("lengths" in row ? { lengths: JSON.parse(String(row.lengths ?? "null")) } : {}),
  ...("hide_guests" in row ? { hide_guests: Boolean(row.hide_guests) } : {}),
  ...("after_booking" in row ? { after_booking: JSON.parse(String(row.after_booking ?? "null")) } : {}),
  ...("write_calendar" in row ? { write_calendar: JSON.parse(String(row.write_calendar ?? "null")) } : {}),
  ...("repeats" in row ? { repeats: JSON.parse(String(row.repeats ?? "null")) } : {}),
});

/** SQL for whether a user is suspended from a team. */
export function suspended(team: string, u: string) { return `EXISTS (SELECT 1 FROM team_suspended s WHERE s.team_id = ${team} AND s.member IN (${u}.id, ${u}.account_sub))`; }
/** A team event type's slug as people see it. Takes the event type's table name. */
export const slugOf = (t: string) => `CASE WHEN ${t}.team_id IS NULL THEN ${t}.slug ELSE substr(${t}.slug, 1, instr(${t}.slug, '~') - 1) END`;
/** An event type by id, with where to book it again. */
export const TYPE_BY_ID = `SELECT e.*, (SELECT 'team/' || p.handle || CASE WHEN e.active = 1 THEN '/' || ${slugOf("e")} ELSE '' END FROM team_pages p WHERE p.team_id = e.team_id) AS page FROM event_types e WHERE e.id = ?`;
/** Bookings that take up any of these people's time, held or joined. Bind with takes(). */
// Each side of "their own or co-hosted" goes through its own index. An OR here made SQLite read everybody's history.
export const TAKES = (b: string) => `${b}.id IN (SELECT id FROM bookings WHERE user_id IN (SELECT value FROM json_each(?)) AND start_utc > ? AND start_utc < ?
  UNION ALL SELECT booking_id FROM booking_hosts WHERE user_id IN (SELECT value FROM json_each(?)) AND start_utc > ? AND start_utc < ?)`;
/** A booking is at most 8 hours with 4 hours of buffer each side (the schema's limits), so one that reaches a range starts less than a day from it. */
export const takes = (ids: string, from = -8.64e15, to = 8.64e15) => [ids, from - DAY, to + DAY, ids, from - DAY, to + DAY];
export const idsOf = (people: User[]) => JSON.stringify(people.map((u) => u.id));
export const typeById = async (db: D1Database, id: string) => { const et = await db.prepare("SELECT * FROM event_types WHERE id = ?").bind(id).first<EventType>(); return et && parsed(et); };
/** Names as a sentence has them. */
export const nameList = (names: string[], last = say("and")) => {
  const all = names.length > 4 ? [...names.slice(0, 3), say("{n} others", { n: names.length - 3 })] : names;
  return all.length < 2 ? all[0] ?? "" : `${all.slice(0, -1).join(", ")} ${last} ${all.at(-1)}`;
};
/** The people who join a booking besides the one who holds it, in the order they were chosen. */
export const matesOf = async (db: D1Database, bookingId: string) =>
  (await db.prepare(`SELECT u.* FROM booking_hosts h JOIN users u ON u.id = h.user_id WHERE h.booking_id = ? ORDER BY h.rowid`).bind(bookingId).all<User>()).results;

/** The event type as this booking uses it: everyone booked from a poll shares one meeting, like a group session, whatever the event type's own places. */
export const typeFor = (et: EventType, b: { poll_id?: string | null; start_utc?: number; end_utc?: number }): EventType => ({
  ...et,
  // A booking keeps the length it was made with.
  ...(b.end_utc ? { minutes: (b.end_utc - b.start_utc!) / 60_000 } : {}),
  ...(b.poll_id && et.seats <= 1 ? { seats: 2 } : {}),
});

/** An outside calendar the owner connected. Busy times block slots; bookings become events. */
export type Calendar = {
  busy(user: User, fromMs: number, toMs: number): Promise<{ start: number; end: number }[]>;
  /** Reads these people's calendar accounts in one query, for the busy calls that follow. */
  ready?(users: User[]): Promise<void>;
  createEvent(user: User, et: EventType, b: Booking): Promise<{ id: string; meetUrl: string | null; connection?: string } | null>;
  /** noMoves: the booking, once its guest's moves are used up, so the entry stops offering one. */
  moveEvent(user: User, eventId: string, startMs: number, endMs: number, noMoves?: Booking): Promise<void>;
  /** quiet: without telling the guests. Outlook can't be quiet. */
  /** connection: the account holding it, once the booking no longer says. */
  deleteEvent(user: User, eventId: string, quiet?: boolean, connection?: string | null): Promise<void>;
  /** Removes a booking's event whose id was never heard, where it can be worked out from the booking. */
  forgetEvent?(user: User, et: EventType, b: Booking): Promise<void>;
  /** Mails the guest the link of a meeting made after they were told of the booking: one mail for all of these, and one for each mark. */
  tellLink?(bookingIds: string[], mark: number): Promise<void>;
  /** Replaces a group event's guest list, when guests join or leave. */
  setGuests?(user: User, eventId: string, guests: { name: string; email: string }[] | undefined, quiet?: boolean, hide?: boolean, shared?: Shared): Promise<void | "gone">;
  /** Makes each Zoom booking's own meeting. */
  zoom?: Meetings;
};
export type Meetings = {
  create(user: User, et: EventType, b: Booking): Promise<{ id: string; url: string }>;
  move(user: User, id: string, startMs: number, minutes: number): Promise<void>;
  remove(user: User, id: string): Promise<void>;
};

/** Room left on the owner's plan: its limit, and the refusal to give if a request racing this one takes the last of it. */
export type Room = { max: number; full: UserError };

/** Bookings that count against the plan: made since a month start (bound second), aside from those a guest cancelled. */
export const MONTH_BOOKINGS = "SELECT COUNT(*) FROM bookings WHERE user_id = ? AND created_at >= ? AND (status IN ('confirmed', 'pending') OR (status = 'cancelled' AND COALESCE(cancelled_by, '') NOT IN ('guest', 'unconfirmed')))";

/** Midnight on the 1st of this month in the owner's timezone, as UTC ms. */
export function monthStart(tz: string, now = Date.now()) {
  return periodsOf(now, tz)[2]![0];
}

/** A mistake the person can fix, shown to them as it is. `status` is the HTTP status the API answers with. */
export class UserError extends Error {
  readonly status: 400 | 402 | 403 | 404 | 409 | 429 | 502 | 503;
  /** For a reason the store's delete page shows: it names this app and says what to do, in 200 characters at most. */
  readonly onPage?: string;
  /** Sent beside the words, for a page that shows this refusal in its own way. */
  readonly code?: string;
  constructor(message: string, status: 400 | 402 | 403 | 404 | 409 | 429 | 502 | 503 = 400, onPage?: string, code?: string) {
    super(message);
    this.status = status;
    this.onPage = onPage;
    this.code = code;
  }
}

const DAY = 86_400_000;
/** New bookings in a day. Each one mails the guest, so an account can't mail a long list of strangers: the owner and their
 * assistant make at most this many. */
export const OWNER_BOOKINGS_PER_DAY = 100;
/** Guests' own bookings are counted apart, and higher, so one stranger can't close an owner's page to everyone else. */
export const GUEST_MADE_PER_DAY = 1000;
/** Booking tries in a day from one visitor with one owner. */
export const VISITOR_TRIES_PER_DAY = 20;
/** Bookings and moves for one guest address in a UTC day. Each sends a confirmation and up to two reminders, so at most 30 mails. */
export const GUEST_BOOKINGS_PER_DAY = 10;
const MAX_DAYS = 62;
/** Further from now than this is a typing mistake, and far enough out dates stop working. */
const FAR = 3660 * DAY;
/** Most of each that one owner keeps, so a script can't fill the database. */
export const MAX_EVENT_TYPES = 200;
/** Event types that count towards an owner: their own, and those shared with members of a team they own. Takes their id twice. */
export const TYPES_USED = "(SELECT COUNT(*) FROM event_types WHERE user_id = ? AND active = 1 AND managed_id IS NULL) + (SELECT COUNT(*) FROM managed_types WHERE user_id = ?)";
const MAX_ONCE_LINKS = 200, MAX_OVERRIDE_DAYS = 1830;
/** Whether owners can have their own web address on this server. */
export const ownAddresses = (env: Env) => Boolean(env.CF_ZONE_ID && env.CF_API_TOKEN && env.CUSTOM_HOST_TARGET && URL.canParse(env.APP_URL ?? ""));
/** Where links for this owner's guests start: their own web address while it's live, else this server's. */
export const siteOf = (env: { site?: string; origin?: string }) => env.site ?? env.origin ?? "";
/** The same for work with no request, such as emails: the owner's own web address while it's live, else `fallback`. */
export async function guestSite(env: Env, userId: string, fallback: string) {
  if (!ownAddresses(env)) return fallback;
  const d = await env.DB.prepare("SELECT hostname FROM custom_domains WHERE user_id = ? AND status = 'live'").bind(userId).first<{ hostname: string }>();
  return d ? "https://" + d.hostname : fallback;
}

export const SLUG = /^[a-z0-9][a-z0-9-]{0,40}$/;
/** A dot at the end is the same address, so it would get round a block. */
export const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]+[^\s@.]$/;

export function need(ok: unknown, msg: string, status: 400 | 402 | 404 | 409 | 429 = 400): asserts ok {
  if (!ok) throw new UserError(msg, status);
}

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

/** An ending that opens another page on an owner's own web address (onOwnAddress in index.ts). A SlugTaken, so a member's copy gets a number instead. Leave out handle when it's no one's link yet. */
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

/** meetReady: Google Calendar is connected, so Google Meet can be the location. It's also the default then. zoomReady: the same for Zoom. */
/** room: the plan's event type limit, checked in the insert so parallel requests can't pass it. */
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

export async function getAvailability(db: D1Database, user: User, hoursIdArg?: unknown) {
  const setId = await hoursId(db, user, hoursIdArg);
  const rows = (await db.prepare("SELECT weekday, start_min AS startMin, end_min AS endMin FROM availability WHERE user_id = ? AND set_id IS ? ORDER BY weekday, start_min")
    .bind(user.id, setId).all<Window>()).results;
  return { timezone: user.timezone, windows: rows };
}

type DayHours = { startMin: number; endMin: number };
const HOURS_BAD = {
  weekday: "Weekday must be 0 (Sunday) to 6",
  window: "Each window needs startMin before endMin, in minutes from 0 to 1440",
  overlap: "Hours on the same day can't overlap",
};

/** Hours the engine accepts, or why not. */
function checkSavedHours(windows: Window[]) {
  const bad = checkHours(windows);
  if (bad) throw new UserError(HOURS_BAD[bad]);
}

export async function setAvailability(db: D1Database, user: User, a: { timezone?: string; windows: Window[]; hours_id?: unknown }) {
  const setId = await hoursId(db, user, a.hours_id);
  const tz = checkTimezone(a.timezone ?? user.timezone);
  need(Array.isArray(a.windows) && a.windows.length <= 50, "Windows must be a list of up to 50");
  checkSavedHours(a.windows);
  await db.batch([
    db.prepare("UPDATE users SET timezone = ? WHERE id = ?").bind(tz, user.id),
    db.prepare("DELETE FROM availability WHERE user_id = ? AND set_id IS ?").bind(user.id, setId),
    ...a.windows.map((w) => db.prepare("INSERT INTO availability (user_id, set_id, weekday, start_min, end_min) VALUES (?, ?, ?, ?, ?)")
      .bind(user.id, setId, w.weekday, w.startMin, w.endMin)),
  ]);
  return { timezone: tz, windows: a.windows };
}

type OverrideRow = { date: string; startMin: number | null; endMin: number | null };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const isoDay = (dayMs: number) => new Date(dayMs).toISOString().slice(0, 10);
const todayIn = (tz: string) => isoDay(localDay(Date.now(), tz));

function groupOverrides(rows: OverrideRow[]) {
  const out = new Map<string, DayHours[]>();
  for (const r of rows) {
    if (!out.has(r.date)) out.set(r.date, []);
    if (r.startMin != null && r.endMin != null) out.get(r.date)!.push({ startMin: r.startMin, endMin: r.endMin });
  }
  return out;
}

/** Upcoming dates whose hours replace the weekly hours, soonest first. Past dates are left out. */
export async function listDateOverrides(db: D1Database, user: User, hoursIdArg?: unknown) {
  const setId = await hoursId(db, user, hoursIdArg);
  const [rows, inAll, openIn] = await Promise.all([
    db.prepare("SELECT date, start_min AS startMin, end_min AS endMin FROM date_overrides WHERE user_id = ? AND set_id IS ? AND date >= ? ORDER BY date, start_min")
      .bind(user.id, setId, todayIn(user.timezone)).all<OverrideRow>().then((r) => r.results),
    datesInAll(db, user),
    openElsewhere(db, user, setId),
  ]);
  return [...groupOverrides(rows)].map(([date, windows]) => ({ date, day_off: windows.length === 0, windows, in_all_hours: inAll.has(date), open_in: windows.length ? [] : openIn(date) }));
}

/** Replace one date's hours. No windows means a day off. Bookings already on that date are kept and reported. */
export async function setDateOverride(db: D1Database, user: User, a: { date: string; windows?: DayHours[]; hours_id?: unknown; all_hours?: unknown }) {
  const setId = await hoursId(db, user, a.hours_id);
  const allHours = a.all_hours === true;
  const date = String(a.date ?? "");
  need(DATE.test(date) && isoDay(Date.parse(date + "T00:00:00Z") || 0) === date, "Date must be a real date written as YYYY-MM-DD");
  need(date >= todayIn(user.timezone), "Date must be today or later");
  need(date <= isoDay(Date.now() + MAX_OVERRIDE_DAYS * DAY), "Date must be within five years");
  const windows = a.windows ?? [];
  need(Array.isArray(windows) && windows.length <= 10, "Windows must be a list of up to 10");
  checkSavedHours(windows.map((w) => ({ weekday: 0, startMin: w.startMin, endMin: w.endMin })));
  // Which sets there are is asked inside the batch: one added while this is being saved gets the day too.
  const values = windows.length ? windows.map((w) => [w.startMin, w.endMin]) : [[null, null]];
  await db.batch([
    allHours
      ? db.prepare("DELETE FROM date_overrides WHERE user_id = ? AND date = ?").bind(user.id, date)
      : db.prepare("DELETE FROM date_overrides WHERE user_id = ? AND set_id IS ? AND date = ?").bind(user.id, setId, date),
    ...values.flatMap(([from, to]) => [
      db.prepare("INSERT INTO date_overrides (user_id, set_id, date, start_min, end_min) VALUES (?, ?, ?, ?, ?)").bind(user.id, allHours ? null : setId, date, from, to),
      ...(allHours ? [db.prepare("INSERT INTO date_overrides (user_id, set_id, date, start_min, end_min) SELECT user_id, id, ?, ?, ? FROM hour_sets WHERE user_id = ?").bind(date, from, to, user.id)] : []),
    ]),
  ]);
  const day = Date.parse(date + "T00:00:00Z"), tz = user.timezone, at = (m: number) => zonedToUtc(day + m * 60_000, tz);
  const bySet = allHours ? "" : ` AND ((e.team_id IS NOT NULL AND ? IS NULL) OR (e.team_id IS NULL AND e.hours_id IS ?))`;
  const onDate = (await db.prepare(`SELECT b.id, b.start_utc, b.end_utc, b.guest_name, e.title AS event_title FROM bookings b JOIN event_types e ON e.id = b.event_type_id
    WHERE b.user_id = ? AND b.status IN ('confirmed', 'pending') AND b.start_utc >= ? AND b.start_utc < ?${bySet} ORDER BY b.start_utc`)
    .bind(...(allHours ? [user.id, at(0), at(1440)] : [user.id, at(0), at(1440), setId, setId])).all<{ id: string; start_utc: number; end_utc: number; guest_name: string; event_title: string }>()).results;
  const bookings_outside = onDate.filter((b) => !windows.some((w) => b.start_utc >= at(w.startMin) && b.end_utc <= at(w.endMin)));
  return { date, day_off: windows.length === 0, windows, bookings_outside };
}

export async function removeDateOverride(db: D1Database, user: User, date: string, hoursIdArg?: unknown) {
  const setId = await hoursId(db, user, hoursIdArg);
  const d = String(date ?? ""), inAll = (await datesInAll(db, user)).has(d);
  const res = inAll
    ? await db.prepare("DELETE FROM date_overrides WHERE user_id = ? AND date = ?").bind(user.id, d).run()
    : await db.prepare("DELETE FROM date_overrides WHERE user_id = ? AND set_id IS ? AND date = ?").bind(user.id, setId, d).run();
  need(res.meta.changes > 0, "No override on that date");
  return { date: d, removed: true };
}

/** Open times, the weeks and months that are full, and for a group event type the places left at each, keyed by start in UTC ms. excludeId: a booking being moved, so its own time counts as open. */
export async function openSlots(db: D1Database, cal: Calendar, user: User, et: EventType, fromMs: number, days: number, excludeId = "") {
  const [found] = await openSlotsOf(db, cal, [[user, et]], fromMs, days, excludeId);
  if (found.status === "rejected") throw found.reason;
  return found.value;
}

/** openSlots for several people, each with their own event type settings. Their rows come in one batch and their calendar accounts in
 * another, so a team stays far under the 50 queries D1's free plan gives a request. */
export async function openSlotsOf(db: D1Database, cal: Calendar, people: [User, EventType][], fromMs: number, days: number, excludeId = "") {
  need(Math.abs(fromMs - Date.now()) <= FAR, "From must be a date within ten years");
  days = Math.trunc(Number(days));
  need(Number.isFinite(days), "Days must be a whole number");
  const toMs = fromMs + Math.min(Math.max(1, days), MAX_DAYS) * DAY;
  // Look past both ends by the buffers, and a day either side so the daily cap sees whole days.
  const span = (et: EventType) => ({ lo: fromMs - et.buffer_before * 60_000 - DAY, hi: toMs + et.buffer_after * 60_000 + DAY });
  const reads = db.batch(people.flatMap(([user, et]) => {
    const { lo, hi } = span(et), setId = et.team_id ? null : et.hours_id ?? null;
    return [
      db.prepare("SELECT weekday, start_min AS startMin, end_min AS endMin FROM availability WHERE user_id = ? AND set_id IS ? ORDER BY weekday, start_min").bind(user.id, setId),
      db.prepare(`SELECT b.event_type_id AS et, b.start_utc AS start, b.end_utc AS end, e.buffer_before AS bb, e.buffer_after AS ba FROM bookings b JOIN event_types e ON e.id = b.event_type_id
        WHERE ${TAKES("b")} AND +b.status IN ('confirmed', 'pending') AND b.id <> ? AND b.start_utc < ? AND b.end_utc > ?`)
        .bind(...takes(idsOf([user]), lo, hi), excludeId, hi, lo),
      // The booking being moved still sits on the outside calendar; its time shouldn't count against itself.
      // Asked of that one booking: TAKES would list this person's whole history to find it.
      db.prepare(`SELECT b.start_utc AS start, b.end_utc AS "end" FROM bookings b WHERE b.id = ? AND (b.user_id = ? OR EXISTS (SELECT 1 FROM booking_hosts h WHERE h.booking_id = b.id AND h.user_id = ?))`)
        .bind(excludeId, user.id, user.id),
      db.prepare("SELECT date, start_min AS startMin, end_min AS endMin FROM date_overrides WHERE user_id = ? AND set_id IS ? AND date >= ? AND date <= ?")
        .bind(user.id, setId, isoDay(localDay(lo, user.timezone)), isoDay(localDay(hi, user.timezone))),
    ];
  }));
  // If this fails, each calendar check asks for its own accounts.
  const ready = cal.ready?.(people.map(([user]) => user)).catch((e) => console.error(e));
  return Promise.allSettled(people.map(async ([user, et], i) => {
    const { lo, hi } = span(et);
    const [all, busy] = await Promise.all([
      reads,
      Promise.resolve(ready).then(() => cal.busy(user, lo, hi)).catch((e) => {
        if (e instanceof UserError) throw e;
        console.error(e);
        throw Object.assign(new UserError("The calendar could not be checked. Try again in a moment.", 503), { cause: e });
      }),
    ]);
    const [windows, rows, [self = null], overrideRows] = all.slice(i * 4, i * 4 + 4).map((r) => r.results) as
      [Window[], { et: string; start: number; end: number; bb: number; ba: number }[], { start: number; end: number }[], OverrideRow[]];
    // Hours, limits, busy times, other bookings, group sessions and the daily cap are all weighed in the slot engine.
    const open = openTimes({
      windows, tz: user.timezone, minutes: et.minutes, step: et.start_every, fromMs, toMs, nowMs: Date.now(), busy, limits: limitsOf(et),
      overrides: groupOverrides(overrideRows), dailyCap: et.daily_cap, seats: et.seats, hole: self,
      // Another type's booking keeps its own buffers; this type's sessions get theirs in the engine.
      booked: rows.map((r) => r.et === et.id ? { sameType: true, start: r.start, end: r.end } : { sameType: false, start: r.start - r.bb * 60_000, end: r.end + r.ba * 60_000 }),
    });
    const places: Record<number, number> = et.seats > 1 ? Object.fromEntries(open.map((o) => [o.start, o.places])) : {};
    return { ...await inRoom(db, et, user.id, open.map((o) => o.start), user.timezone, fromMs, toMs, excludeId), places };
  }));
}

/** Times when all these people are free, on the first one's hours. The others' hours can start at other minutes or be half an hour off in
 * their timezone, so their time is read in small pieces and every piece of the meeting has to be open. */
export async function sharedSlots(db: D1Database, cal: Calendar, hosts: User[], et: EventType, fromMs: number, days: number, excludeId = "") {
  const [first, ...rest] = hosts;
  if (!rest.length) return openSlots(db, cal, first, et, fromMs, days, excludeId);
  const ids = idsOf(hosts);
  const marks = (await db.prepare(`SELECT start_min AS a, end_min AS b FROM availability WHERE user_id IN (SELECT value FROM json_each(?1)) AND set_id IS NULL
    UNION SELECT COALESCE(start_min, 0), COALESCE(end_min, 0) FROM date_overrides WHERE user_id IN (SELECT value FROM json_each(?1)) AND set_id IS NULL`).bind(ids).all<{ a: number; b: number }>()).results;
  const piece = sharedPiece(et.minutes, marks.flatMap((m) => [m.a, m.b]));
  const found = await openSlotsOf(db, cal, [[first, et], ...rest.map((u): [User, EventType] => [u, { ...et, minutes: piece, start_every: null }])], fromMs, days, excludeId);
  const [mine, ...theirs] = found.map((r) => { if (r.status === "rejected") throw r.reason; return r.value.slots; });
  return { slots: sharedStarts(mine, theirs, et.minutes, piece), places: {} as Record<number, number> };
}

/** The rules a new or moved booking must meet. excludeId is the booking being moved, and mates are the others who join it. */
export async function checkTime(db: D1Database, cal: Calendar, user: User, et: EventType, start: number, excludeId = "", mates: User[] = []) {
  need(Number.isFinite(start), "Start must be a date and time");
  need(Math.abs(start - Date.now()) <= FAR, "Start must be within ten years");
  // Clear reasons for the limits that don't depend on other bookings; the rest fall to "no longer open".
  const why = limitBroken(start, Date.now(), user.timezone, limitsOf(et));
  need(why !== "notice", et.min_notice ? `That time is too soon. Book at least ${notice(et.min_notice)} ahead.` : "That time has passed");
  need(why !== "ahead", `That date is too far ahead. Book within ${et.max_days_ahead} days.`);
  const full = await capFull(db, et, user.id, [start], user.timezone, excludeId);
  need(!full, full!);
  const { slots: open } = await sharedSlots(db, cal, [user, ...mates], et, start, 1, excludeId);
  need(open.includes(start), "That time is no longer open");
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join("");
export const hashToken = async (token: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
export function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/[+]/g, "-").replace(/[/]/g, "_").replace(/=+$/, "");
}

/* Single-use links: each books its event type once. */
export type OnceLink = { token: string; event_type_id: string; created_at: number; used_at: number | null; booking_id: string | null };

/** `ready` runs once the event type is known to be the owner's, and can refuse. */
export async function createOnceLink(db: D1Database, user: User, eventTypeId: string, ready = async () => {}) {
  const et = await db.prepare("SELECT id FROM event_types WHERE id = ? AND user_id = ? AND team_id IS NULL AND active = 1").bind(String(eventTypeId ?? ""), user.id).first();
  need(et, "No such event", 404);
  await ready();
  const link = { token: newToken(), event_type_id: String(eventTypeId), created_at: Date.now(), used_at: null, booking_id: null };
  const made = await db.prepare("INSERT INTO once_links (token, user_id, event_type_id, created_at) SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM once_links WHERE user_id = ? AND used_at IS NULL) < ?")
    .bind(link.token, user.id, link.event_type_id, link.created_at, user.id, MAX_ONCE_LINKS).run();
  need(made.meta.changes === 1, `You have ${MAX_ONCE_LINKS} unused links. Revoke some first.`);
  return link;
}

/** Newest first, with each link's event type. Links of deleted event types are left out, since they can't be used. */
export async function listOnceLinks(db: D1Database, user: User) {
  return (await db.prepare(`SELECT l.token, l.event_type_id, l.created_at, l.used_at, l.booking_id, e.title AS event_title FROM once_links l
    JOIN event_types e ON e.id = l.event_type_id WHERE l.user_id = ? AND e.active = 1 ORDER BY l.created_at DESC LIMIT 200`)
    .bind(user.id).all<OnceLink & { event_title: string }>()).results;
}

export async function revokeOnceLink(db: D1Database, user: User, token: string) {
  const res = await db.prepare("DELETE FROM once_links WHERE token = ? AND user_id = ?").bind(String(token ?? ""), user.id).run();
  need(res.meta.changes === 1, "No such link", 404);
  return { token, revoked: true };
}

/** The link, its owner and event type, or null when the link or its event type is gone. */
export async function findOnce(db: D1Database, token: string) {
  const link = await db.prepare("SELECT * FROM once_links WHERE token = ?").bind(String(token ?? "")).first<OnceLink & { user_id: string }>();
  if (!link) return null;
  const [et, user] = await Promise.all([
    db.prepare("SELECT * FROM event_types WHERE id = ? AND active = 1").bind(link.event_type_id).first<EventType>(),
    db.prepare("SELECT * FROM users WHERE id = ?").bind(link.user_id).first<User>(),
  ]);
  return et && user ? { link, et: parsed(et), user } : null;
}

/** Books through a single-use link. The link is claimed first, so two guests can't both use it, and released if the booking fails. */
/** `ready` runs once the owner is known, before the link is used up, so a refusal leaves the link as it was. */
export async function bookOnce(db: D1Database, cal: Calendar, token: string, a: Parameters<typeof book>[4], linkKey = "", ready: (owner: User, et: EventType) => Promise<Room | void> = async () => {}, guest = false, live = async (_owner: User, et: EventType) => et) {
  const found = await findOnce(db, token);
  need(found, "No such link", 404);
  const et = picked(await live(found.user, found.et), a), room = await ready(found.user, et);
  const claimed = await db.prepare("UPDATE once_links SET used_at = ? WHERE token = ? AND used_at IS NULL").bind(Date.now(), token).run();
  need(claimed.meta.changes === 1, "This link has already been used");
  try {
    const b = await book(db, cal, found.user, et, a, linkKey, guest, room || undefined);
    await db.prepare("UPDATE once_links SET booking_id = ? WHERE token = ?").bind(b.id, token).run();
    return { ...found, et, b };
  } catch (e) {
    await db.prepare("UPDATE once_links SET used_at = NULL WHERE token = ?").bind(token).run();
    throw e;
  }
}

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

/** guest: they book for themselves, rather than the owner for them. */
/** mates: the others who join, for a team event type everyone hosts. They have to be free too. */
/** room: the plan's monthly booking limit, checked in the insert so parallel requests can't pass it. */
export async function book(db: D1Database, cal: Calendar, user: User, et: EventType, a: GuestInput, linkKey = "", guest = false, room?: Room, from?: FromForm | null, mates: User[] = []) {
  const start = typeof a.start === "number" ? a.start : Date.parse(a.start);
  const { name, email, answers, own, guestTz, location } = await checkGuest(db, user, et, a, guest, from, 1, mates);
  await checkTime(db, cal, user, et, start, "", mates);
  // After the time is known to be open, so a try that fails doesn't count against a colleague.
  const others = guest ? await colleagues(db, [user, ...mates], et, location, email, a.guests) : [];
  const b: Booking = {
    id: "bk_" + crypto.randomUUID(), event_type_id: et.id, user_id: user.id, start_utc: start, end_utc: start + et.minutes * 60_000,
    guest_name: name, guest_email: email, status: et.requires_approval ? "pending" : "confirmed", created_at: Date.now(), answers,
    location, meet_url: location?.kind === "link" ? location.url : null, guest_lang: keepLang(user, a.guest_lang),
  };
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
       AND (? IS NULL OR (${MONTH_BOOKINGS}) < ?)`,
  ).bind(b.id, b.event_type_id, b.user_id, b.start_utc, b.end_utc, b.guest_name, b.guest_email, ...answered.binds, JSON.stringify(location), b.meet_url, await hashToken(token), guestTz, b.created_at, b.status, b.created_at, guest ? "guest" : "owner", b.guest_lang ?? null, et.change_hours ?? null, et.max_moves ?? null, et.id, et.id, b.start_utc,
    // Only a group session shares its time. For a team, someone else may hold a meeting at the same start that one of these people joins.
    ...takes(busy, b.start_utc, b.end_utc), b.end_utc + et.buffer_after * 60_000, b.start_utc - et.buffer_before * 60_000, et.team_id ? "" : et.id, b.start_utc,
    et.id, user.id, b.start_utc, et.seats,
    ...caps.binds, et.id,
    hold, user.id, email, b.created_at, HOLDS_PER_GUEST,
    room?.max ?? null, user.id, since, room?.max ?? null),
    ...(from ? [db.prepare("UPDATE form_responses SET booking_id = ?1 WHERE id = ?2 AND user_id = ?3 AND booking_id IS NULL AND EXISTS (SELECT 1 FROM bookings WHERE id = ?1)").bind(b.id, from.id, user.id)] : []),
    ...mates.map((m) => db.prepare("INSERT INTO booking_hosts (booking_id, user_id) SELECT id, ? FROM bookings WHERE id = ?").bind(m.id, b.id)),
    ...others.map((e) => db.prepare("INSERT INTO booking_guests (booking_id, email) SELECT id, ? FROM bookings WHERE id = ?").bind(e, b.id)),
    counted,
    // For the calendar entry, read here rather than on a trip of its own.
    db.prepare(`SELECT ${timeHidden()} AS hidden`).bind(et.id, et.id, b.start_utc)]);
  const res = done[0], hidden = (done.at(-1)!.results[0] as { hidden: number }).hidden === 1;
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
    db.prepare(`INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, answers, location, manage_hash, guest_tz, scheduled_at, status, created_at, poll_id, guest_lang, change_hours, moves_left, guests_hidden)
      SELECT json_extract(j.value, '$.id'), ?, ?, ?, ?, json_extract(j.value, '$.name'), json_extract(j.value, '$.email'), '[]', ?, json_extract(j.value, '$.hash'), json_extract(j.value, '$.tz'), ?, 'confirmed', ?, ?, json_extract(j.value, '$.lang'), ?, ?, (SELECT hide_guests FROM polls WHERE id = ?) OR ${timeHidden()}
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

/** A confirmed booking's Zoom meeting and calendar event. It stands even if these fail: the guest has their time and the owner sees it. */
/** hidden: already read with the booking. A shared time reads it again, after waiting its turn. */
async function addMeeting(db: D1Database, cal: Calendar, user: User, et: EventType, b: Booking, hidden?: boolean) {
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

const CALENDAR_TRIES = 8;
/** A change's own statement notes, ten minutes ahead, that its calendar, mails and webhooks are owed, so a run that's cut off
 * is finished by retryCalendar. A count below zero says the mails and webhooks are too; notify clears it. */
const OWED_AT = "(unixepoch() + 600) * 1000";
export const OWED = `calendar_tries = -1, calendar_retry_at = ${OWED_AT}`;
/** Notes that a booking's calendar change failed, for retryCalendar. The wait doubles from 5 minutes, about a day in all.
 * wrote: the time just sent there, and was: the status it went by. Then it's noted only when the booking has since left either. */
const calendarLater = (db: D1Database, id: string, wrote?: number, was = "confirmed") =>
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
    let zoomDown: unknown;
    // Before the calendar, and on its own: a Zoom that fails mustn't hold the calendar back.
    if (zoomId && cal.zoom && b.status === "confirmed" && b.end_utc > now) {
      try { await cal.zoom.move(user, zoomId, b.start_utc, (b.end_utc - b.start_utc) / 60_000); } catch (e) { console.error("zoom meeting not moved", b.id, e); zoomDown = e; }
    }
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

/** What a shared event's entry says, the same for everyone on it. `where` is left out to keep the place as it is. */
/** What is left out stays as it is on the entry. */
export type Shared = { title?: string; notes?: string; where?: string; teams?: boolean;
  /** Teams only, whose body goes back as it came: what its first guest answered, to be taken out of it. */
  first?: { answers: { question: string; answer: string }[]; lang: string | null } };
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
async function shareGuests(db: D1Database, cal: Calendar, user: User, eventId: string) {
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

/** Requests waiting for the owner, soonest first. */
export async function listRequests(db: D1Database, user: User) {
  return (await listBookings(db, user)).filter((b) => b.status === "pending");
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

type Tell = (kind: "booked" | "requested" | "declined" | "moved" | "cancelled", id: string, extra: { by?: "owner" | "guest"; reason?: string | null; origin?: string; run?: string[]; of?: number }) => Promise<unknown>;

/** Sends what a cut-off change still owes. A run's cancelled meetings share one mail, as they would have. */
async function tellOwed(db: D1Database, tell: Tell | undefined, row: Booking) {
  const b = row as Booking & { series_id?: string | null; ics_seq: number; cancelled_by?: "owner" | "guest"; cancel_reason?: string | null; origin?: string };
  // Not if it was told with its run, or has changed again since: the newer change keeps its own note.
  // shortcut: a handover that's cut off never tells the host who had it.
  if (!await db.prepare("SELECT 1 FROM bookings WHERE id = ? AND calendar_tries < 0 AND status = ? AND ics_seq = ?").bind(b.id, b.status, b.ics_seq).first()) return;
  const run = b.series_id && b.status === "cancelled"
    ? (await db.prepare("SELECT id FROM bookings WHERE series_id = ? AND status = 'cancelled' AND calendar_tries < 0 ORDER BY start_utc").bind(b.series_id).all<{ id: string }>()).results.map((r) => r.id) : [];
  const kind = b.status === "pending" ? "requested" : b.status === "confirmed" ? (b.ics_seq ? "moved" : "booked") : b.status as "cancelled" | "declined";
  await tell?.(kind, run[0] ?? b.id, { by: b.cancelled_by ?? undefined, reason: b.cancel_reason, origin: b.origin ?? undefined, of: b.ics_seq, ...(run.length > 1 ? { run } : {}) });
  // The others have had no calendar work yet: told now, each is an ordinary retry.
  if (tell && run.length > 1) await db.prepare("UPDATE bookings SET calendar_tries = 0, calendar_retry_at = ? WHERE id IN (SELECT value FROM json_each(?)) AND id <> ? AND calendar_tries < 0").bind(Date.now(), JSON.stringify(run), b.id).run();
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
export const EXPIRED = "It wasn't confirmed in time.";

const notice = (m: number) => (m % 60 ? `${m} minutes` : m === 60 ? "1 hour" : `${m / 60} hours`);

/** The id of the email that told the guest booking b's present time. */
export const TIME_MAIL = "CASE WHEN b.ics_seq > 0 THEN 'moved:' || b.id || ':' || b.ics_seq ELSE 'booked:' || b.id END || ':guest'";
/** The id of the email that asked the guest whether they're coming at that time. */
export const CONFIRM_MAIL = "'confirm:' || b.id || ':' || b.start_utc || ':' || b.scheduled_at || ':guest'";
/** The id of the last notice to the guest before their time is freed. The deadline is part of it, so a new deadline means a new notice. */
export const NOTICE_MAIL = "'release:' || b.id || ':' || b.start_utc || ':' || b.scheduled_at || ':' || b.release_at || ':guest'";
/** Whether booking b may ever be freed: made by a guest who hasn't confirmed, with the owner's setting on since before they booked, a way to
 * reach the owner, and a confirm email known to be delivered. Anything unknown is a no. */
const MAY_RELEASE = `b.status = 'confirmed' AND b.confirmed_for IS NOT b.start_utc AND b.made_by = 'guest'
      AND EXISTS (SELECT 1 FROM event_types e JOIN users u ON u.id = e.user_id WHERE e.id = b.event_type_id AND e.active = 1 AND e.confirm_hours IS NOT NULL
        AND e.release_hours IS NOT NULL AND e.release_since <= b.created_at AND COALESCE(u.email, '') <> '')`;
export const RELEASABLE = `(${MAY_RELEASE} AND EXISTS (SELECT 1 FROM emails m WHERE m.id = ${CONFIRM_MAIL} AND m.delivery = 'delivered'))`;
/** How the latest of the first two that we know about fared. NULL when nothing is known; 'failed' when it never left here. */
export const EMAIL_DELIVERY = `(SELECT CASE WHEN m.status = 'failed' THEN 'failed' ELSE m.delivery END FROM emails m WHERE m.id IN (${TIME_MAIL}, ${CONFIRM_MAIL})
      AND (m.status = 'failed' OR m.delivery IS NOT NULL) ORDER BY m.created_at DESC LIMIT 1) AS email_delivery`;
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
  let failed = false;
  if (b.calendar_event_id) {
    try { await cal.deleteEvent(user, b.calendar_event_id, quiet); } catch (e) { console.error("calendar event not deleted", id, e); failed = true; }
  }
  if (zoomId && cal.zoom) {
    try { await cal.zoom.remove(user, zoomId); } catch (e) { console.error("zoom meeting not deleted", id, e); failed = true; }
  }
  if (failed) await calendarLater(db, id);
  return { id, status: "cancelled" };
}

/** Gives a guest who is about to be asked a deadline, when their booking may be freed. At least two hours away, and at least one before the start. */
export async function planRelease(db: D1Database, id: string, scheduled: number) {
  const H = 3_600_000;
  await db.prepare(`UPDATE bookings AS b SET release_at = MAX(b.start_utc - (SELECT release_hours FROM event_types WHERE id = b.event_type_id) * ${H}, ?1)
      WHERE b.id = ?2 AND b.scheduled_at = ?3 AND ?1 <= b.start_utc - ${H} AND ${MAY_RELEASE}`).bind(Date.now() + 2 * H, id, scheduled).run();
}

/** Moves or drops a deadline, unless it changed meanwhile. */
export async function setRelease(db: D1Database, id: string, from: number, to: number | null) {
  return (await db.prepare("UPDATE bookings SET release_at = ? WHERE id = ? AND release_at = ? AND status = 'confirmed' AND confirmed_for IS NOT start_utc").bind(to, id, from).run()).meta.changes === 1;
}

/** The owner keeps a meeting whose guest hasn't confirmed. Moving it asks the guest again, with a new deadline. */
export async function keepBooking(db: D1Database, user: User, id: string) {
  const res = await db.prepare("UPDATE bookings SET release_at = NULL WHERE id = ? AND user_id = ? AND status = 'confirmed' AND release_at IS NOT NULL").bind(id, user.id).run();
  need(res.meta.changes === 1, "No booking with that id is about to be freed", 404);
  return { id, kept: true };
}

/** Cancels an unconfirmed booking at its deadline. False if anything speaks against it. Every check is in the one statement, so a guest confirming at the same moment wins. */
export async function releaseBooking(db: D1Database, cal: Calendar, user: User, id: string, deadline: number) {
  const now = Date.now();
  const b = await db.prepare(`UPDATE bookings AS b SET status = 'cancelled', cancelled_by = 'unconfirmed', ics_seq = ics_seq + 1
      WHERE b.id = ? AND b.user_id = ? AND b.release_at = ? AND b.release_at <= ? AND b.start_utc > ? AND ${RELEASABLE}
        AND EXISTS (SELECT 1 FROM emails m WHERE m.id = ${NOTICE_MAIL} AND m.delivery = 'delivered' AND m.delivery_at <= ?) RETURNING calendar_event_id, location`)
    .bind(id, user.id, deadline, now, now, now - 3_600_000).first<{ calendar_event_id: string | null; location: string | null }>();
  if (!b) return false;
  await clearMeeting(db, cal, user, id, b);
  return true;
}

/** Whether to ask this guest if they're coming: it's time to, they booked before then, and they haven't said yes. queueReminders asks by the same rule. */
export function asksGuest(b: Booking, et: EventType, now = Date.now()) {
  if (et.confirm_hours == null || b.status !== "confirmed" || b.confirmed_for === b.start_utc) return false;
  const due = b.start_utc - et.confirm_hours * 3_600_000;
  return now >= due && now < b.start_utc && (b.scheduled_at ?? b.created_at) < due;
}

/** The guest is coming. start is the time they were shown, so a move at the same moment isn't confirmed for them. */
export async function markComing(db: D1Database, id: string, userId: string, start: number | null = null) {
  const b = await db.prepare("UPDATE bookings SET confirmed_for = start_utc, release_at = NULL WHERE id = ? AND user_id = ? AND status = 'confirmed' AND end_utc > ? AND (? IS NULL OR start_utc = ?) RETURNING id, start_utc")
    .bind(id, userId, Date.now(), start, start).first<{ id: string; start_utc: number }>();
  need(b, start === null ? "No upcoming booking with that id" : "This meeting changed. Check its time, then confirm again.", start === null ? 404 : 409);
  return { id: b.id, attendance: "coming", start: new Date(b.start_utc).toISOString() };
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
    if (cur.calendar_event_id) try { await cal.deleteEvent(user, cur.calendar_event_id, false, cur.calendar_connection); } catch (err) { console.error("calendar event not deleted", id, err); }
    if (zoomId && cal.zoom) try { await cal.zoom.remove(user, zoomId); } catch (err) { console.error("zoom meeting not deleted", id, err); }
    await addMeeting(db, cal, host, e, parsed(row));
    return moved;
  }
  // From the row as changed: an entry or a Zoom meeting saved since the first look is on it, not on cur.
  const event = row.calendar_event_id, meeting = parsed(row).location?.meeting_id;
  // The guest is counted beside the calendar's move: neither needs the other. Both finish before either one's error is said.
  const [count, calendar] = await Promise.allSettled([counted(), (async () => {
    if (event) {
      try { await cal.moveEvent(user, event, start, end, movesUsed(row) ? row : undefined); } catch (err) { console.error("calendar event not moved", id, err); await calendarLater(db, id); }
    }
    if (meeting && cal.zoom) {
      try { await cal.zoom.move(user, meeting, start, e.minutes); } catch (err) { console.error("zoom meeting not moved", id, err); await calendarLater(db, id); }
    }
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

// Today's secret, read once per running Worker so a visit doesn't cost a database trip.
const salts = new WeakMap<D1Database, { day: number; salt: string }>();

/** The rate-limit key for a client address: a hash keyed with today's secret, so the address itself is never stored. */
export async function ipKey(db: D1Database, ip: string) {
  const day = Math.floor(Date.now() / 86_400_000);
  let kept = salts.get(db);
  if (kept?.day !== day) {
    const read = () => db.prepare("SELECT salt FROM ip_salts WHERE day = ?").bind(day).first<{ salt: string }>();
    let row = await read();
    if (!row) {
      // Made here too, so a server whose background job doesn't run still forgets.
      await forgetAddresses(db);
      await db.prepare("INSERT OR IGNORE INTO ip_salts (day, salt) VALUES (?, ?)").bind(day, newToken()).run();
      row = await read();
    }
    salts.set(db, kept = { day, salt: row!.salt });
  }
  return (await hashToken(kept.salt + block(ip))).slice(0, 32);
}

/** Deletes earlier days' secrets and counts over a day old, so neither is kept for 48 hours. */
export async function forgetAddresses(db: D1Database) {
  const minute = Math.floor(Date.now() / 60_000);
  await db.batch([
    db.prepare("DELETE FROM ip_salts WHERE day < ?").bind(Math.floor(minute / 1440)),
    db.prepare("DELETE FROM rate_limits WHERE at < ?").bind(minute - 1440),
  ]);
}

/** Many home lines get a whole IPv6 /56, so it's counted by that: the first three groups and half of the fourth. */
function block(ip: string) {
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail = ""] = ip.split("::");
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const groups = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return groups.slice(0, 4).map((g, i) => (parseInt(g, 16) & (i === 3 ? 0xff00 : 0xffff)).toString(16)).join(":") + "::/56";
}

/** Counts a request against key and says whether it's over limit in the current window of `minutes`.
 * Once over, nothing is written, so no row comes back. */
export async function overLimit(db: D1Database, key: string, limit: number, minutes = 1, by = 1) {
  const minute = Math.floor(Date.now() / 60_000);
  const row = await db.prepare(`INSERT INTO rate_limits (key, n, at) VALUES (?1, ?2, ?3)
    ON CONFLICT(key) DO UPDATE SET n = CASE WHEN at = excluded.at THEN n + excluded.n ELSE excluded.n END, at = excluded.at WHERE at <> excluded.at OR n <= ?4 RETURNING n`)
    // D1 takes Infinity as nothing, which no count is under.
    .bind(key, by, minute - (minute % minutes), Math.min(limit, Number.MAX_SAFE_INTEGER)).first<{ n: number }>();
  if (Math.random() < 0.01) await db.prepare("DELETE FROM rate_limits WHERE at < ?").bind(minute - 1440).run();
  return !row || row.n > limit;
}

/** One booked time against its guest's day, for the batch that books it: nothing is counted unless the booking went in. */
async function countGuest(db: D1Database, email: string, bookingId: string) {
  const minute = Math.floor(Date.now() / 60_000);
  return db.prepare(`INSERT INTO rate_limits (key, n, at) SELECT ?1, 1, ?2 FROM bookings WHERE id = ?3
    ON CONFLICT(key) DO UPDATE SET n = CASE WHEN at = excluded.at THEN n + 1 ELSE 1 END, at = excluded.at`).bind(await guestKey(email), minute - (minute % 1440), bookingId);
}
const guestKey = async (email: string) => "guest:" + await hashToken(email.toLowerCase());

/** Refuses a booking or move once the guest address has had its share today; `count` adds that many after it went through.
 * The address comes from a public form, so the count lives in rate_limits under its hash, which deleting an account leaves alone. */
export async function guestRoom(db: D1Database, email: string, count = 0) {
  const key = await guestKey(email);
  if (count) return void await overLimit(db, key, Infinity, 1440, count);
  const day = Math.floor(Date.now() / 60_000);
  const row = await db.prepare("SELECT n FROM rate_limits WHERE key = ? AND at = ?").bind(key, day - (day % 1440)).first<{ n: number }>();
  need((row?.n ?? 0) < GUEST_BOOKINGS_PER_DAY, "This booking can't be made right now. Try again later.", 429);
}

const UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;

/** Keeps the campaign tags the booking page sent. A stranger writes these, so only the five known ones, cut short. */
export async function keepUtm(env: Env, bookingId: string, given: unknown) {
  if (!given || typeof given !== "object") return;
  const utm = Object.fromEntries(UTM.flatMap((k) => { const v = (given as Record<string, unknown>)[k]; return typeof v === "string" && v.trim() ? [[k, v.trim().slice(0, 200)]] : []; }));
  if (Object.keys(utm).length) await env.DB.prepare("UPDATE bookings SET utm = ? WHERE id = ?").bind(JSON.stringify(utm), bookingId).run();
}
