// What the booking files share: types, UserError, need, SQL pieces and tokens. It imports none of them.
import { periodsOf, type Limits } from "../slots/slots.ts";
import { type Answer, type Question } from "../events/questions.ts";
import { placesOf, type Length } from "../events/lengths.ts";
import { type BookedLocation, type Location } from "../events/location.ts";
import { type AfterBooking } from "./after.ts";
import { say } from "../pages/words.ts";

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
  /** New visits to booking pages counted in a day, on the whole server: a number, or "off" for no limit. */
  VISITS_A_DAY?: string;
  /** Per request: the site's address (APP_URL where set, so emailed links can't be pointed at another host), a way to finish work after the response, and whether this server is local (auth/signin-shared.ts isLocal). */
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

export const LIMIT_RANGES: Record<keyof EventLimits, [number, number, string]> = {
  buffer_before: [0, 240, "Buffer before must be 0 to 240 minutes"],
  buffer_after: [0, 240, "Buffer after must be 0 to 240 minutes"],
  min_notice: [0, 43200, "Minimum notice must be 0 to 43200 minutes (30 days)"],
  max_days_ahead: [0, 730, "Days ahead must be 0 (no limit) to 730"],
  daily_cap: [0, 100, "Daily cap must be 0 (no limit) to 100"],
  week_cap: [0, 700, "Bookings per week must be 0 (no limit) to 700"],
  month_cap: [0, 3100, "Bookings per month must be 0 (no limit) to 3100"],
};
export const LIMIT_KEYS = Object.keys(LIMIT_RANGES) as (keyof EventLimits)[];

export const limitsOf = (et: EventLimits): Limits => ({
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
/** The double-booking rule, for a booking x of type e: it takes up one of these people's time, still holds it, and with its buffers reaches into the time asked for.
 * end and start: that time with its own buffers on, as SQL. Select from OTHERS, and bind takes() and then what end and start ask for. */
export const OTHERS = "bookings x JOIN event_types e ON e.id = x.event_type_id";
export const CLASHES = (end = "?", start = "?") => `${TAKES("x")} AND +x.status IN ('confirmed', 'pending') AND x.start_utc - e.buffer_before * 60000 < ${end} AND x.end_utc + e.buffer_after * 60000 > ${start}`;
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
  /** quiet: without telling the guests. Outlook can't be quiet.
   * connection: the account holding it, once the booking no longer says. */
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

/** Whether the plan has room for n more this month. Binds: the most or null, the owner, monthStart(), any in n, the most again. */
export const ROOM = (n = "1") => `(? IS NULL OR (${MONTH_BOOKINGS}) + ${n} <= ?)`;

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

export const DAY = 86_400_000;
/** New bookings in a day. Each one mails the guest, so an account can't mail a long list of strangers: the owner and their
 * assistant make at most this many. */
export const OWNER_BOOKINGS_PER_DAY = 100;
/** Guests' own bookings are counted apart, and higher, so one stranger can't close an owner's page to everyone else. */
export const GUEST_MADE_PER_DAY = 1000;
/** Booking tries in a day from one visitor with one owner. */
export const VISITOR_TRIES_PER_DAY = 20;
/** Bookings and moves for one guest address in a UTC day. Each sends a confirmation and up to two reminders, so at most 30 mails. */
export const GUEST_BOOKINGS_PER_DAY = 10;
export const MAX_DAYS = 62;
/** Further from now than this is a typing mistake, and far enough out dates stop working. */
export const FAR = 3660 * DAY;
/** Most of each that one owner keeps, so a script can't fill the database. */
export const MAX_EVENT_TYPES = 200;
/** Event types that count towards an owner: their own, and those shared with members of a team they own. Takes their id twice. */
export const TYPES_USED = "(SELECT COUNT(*) FROM event_types WHERE user_id = ? AND active = 1 AND managed_id IS NULL) + (SELECT COUNT(*) FROM managed_types WHERE user_id = ?)";
export const MAX_ONCE_LINKS = 200, MAX_OVERRIDE_DAYS = 1830;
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

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join("");
export const hashToken = async (token: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
export function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/[+]/g, "-").replace(/[/]/g, "_").replace(/=+$/, "");
}

/** One host a booking was handed on from (bookings.handed_from). seq: the booking's ics_seq at that handover. gone: their copies are off. */
export type Handed = { user: string; event: string | null; connection: string | null; zoom: string | null; seq: number; gone?: boolean };

export const CALENDAR_TRIES = 8;
/** A change's own statement notes, ten minutes ahead, that its calendar, mails and webhooks are owed, so a run that's cut off
 * is finished by retryCalendar. A count below zero says the mails and webhooks are too; notify clears it. */
export const OWED_AT = "(unixepoch() + 600) * 1000";
export const OWED = `calendar_tries = -1, calendar_retry_at = ${OWED_AT}, tell_tries = 0`;
/** What a shared event's entry says, the same for everyone on it. `where` is left out to keep the place as it is.
 * What is left out stays as it is on the entry. */
export type Shared = { title?: string; notes?: string; where?: string; teams?: boolean;
  /** Teams only, whose body goes back as it came: what its first guest answered, to be taken out of it. */
  first?: { answers: { question: string; answer: string }[]; lang: string | null } };
export const EXPIRED = "It wasn't confirmed in time.";

export const notice = (m: number) => (m % 60 ? `${m} minutes` : m === 60 ? "1 hour" : `${m / 60} hours`);

/** The id of the email that told the guest booking b's present time. */
export const TIME_MAIL = "CASE WHEN b.ics_seq > 0 THEN 'moved:' || b.id || ':' || b.ics_seq ELSE 'booked:' || b.id END || ':guest'";
/** The id of the email that asked the guest whether they're coming at that time. */
export const CONFIRM_MAIL = "'confirm:' || b.id || ':' || b.start_utc || ':' || b.scheduled_at || ':guest'";
/** The id of the last notice to the guest before their time is freed. The deadline is part of it, so a new deadline means a new notice. */
export const NOTICE_MAIL = "'release:' || b.id || ':' || b.start_utc || ':' || b.scheduled_at || ':' || b.release_at || ':guest'";
/** Whether booking b may ever be freed: made by a guest who hasn't confirmed, with the owner's setting on since before they booked, a way to
 * reach the owner, and a confirm email known to be delivered. Anything unknown is a no. */
export const MAY_RELEASE = `b.status = 'confirmed' AND b.confirmed_for IS NOT b.start_utc AND b.made_by = 'guest'
      AND EXISTS (SELECT 1 FROM event_types e JOIN users u ON u.id = e.user_id WHERE e.id = b.event_type_id AND e.active = 1 AND e.confirm_hours IS NOT NULL
        AND e.release_hours IS NOT NULL AND e.release_since <= b.created_at AND COALESCE(u.email, '') <> '')`;
export const RELEASABLE = `(${MAY_RELEASE} AND EXISTS (SELECT 1 FROM emails m WHERE m.id = ${CONFIRM_MAIL} AND m.delivery = 'delivered'))`;
/** How the latest of the first two that we know about fared. NULL when nothing is known; 'failed' when it never left here. */
export const EMAIL_DELIVERY = `(SELECT CASE WHEN m.status = 'failed' THEN 'failed' ELSE m.delivery END FROM emails m WHERE m.id IN (${TIME_MAIL}, ${CONFIRM_MAIL})
      AND (m.status = 'failed' OR m.delivery IS NOT NULL) ORDER BY m.created_at DESC LIMIT 1) AS email_delivery`;
