// What the tools share: their type, the pieces of their inputs and the checks before a change.
import { hosted } from "../auth/auth.ts";
import { withOtherPlaces } from "../events/lengths.ts";
import { checkAfter, publicUrl } from "../mail/address.ts";
import { checkPlaces } from "../events/location.ts";
import { PASS, nextUrl } from "../bookings/after.ts";
import * as B from "../bookings/booking.ts";
import { meetReady } from "../calendar/google.ts";
import { writeChoice } from "../calendar/calendar.ts";
import { teamsReady } from "../calendar/outlook.ts";
import { zoomReady } from "../calendar/zoom.ts";
import { emailOn, hearsBack } from "../mail/email.ts";
import * as F from "../workflows/workflows.ts";
import * as Q from "../forms/forms.ts";
import { LOCK_KEYS } from "../shared/locks.ts";
import * as T from "../teams/teams.ts";
import { isLang, langsOn } from "../pages/words.ts";

export type Tool = {
  name: string; description: string; inputSchema: object;
  run: (env: B.Env, owner: B.User, a: any, person?: boolean) => Promise<unknown>;
  /** The dashboard page for a tool that takes a password or key. An assistant gets that link instead, so secrets never pass through its chat. */
  byHand?: "hours" | "settings";
};

/** A language can only be chosen where guests can have it. */
export const needLang = (env: B.Env, v: unknown) => B.need(v == null || (isLang(v) && langsOn(env).includes(v)), `Guest language must be one of ${langsOn(env).join(", ")}`);
export const NEEDS_OK = "Not done yet. Show the user these details, ask them to confirm, then call again with confirm set to true.";
export const str = { type: "string" };
export const HOURS_ID = { type: "string", description: "A set of hours, an id from list_hours. Left out: the first set" };
export const int = { type: "integer" };
export const QUESTIONS = {
  questions: {
    type: "array", description: "Questions for the booking form, in order. Replaces the whole list. Keep each id to keep it the same question.",
    items: {
      type: "object", required: ["kind", "label"],
      properties: { id: str, kind: { type: "string", enum: ["short", "long", "phone", "choice", "many"] }, label: str, required: { type: "boolean" }, options: { type: "array", items: str, description: "2 to 20 choices, for kind choice (pick one) or many (pick several)" } },
    },
  },
};
export const ACTION = {
  type: "object", required: ["kind"], description: "event needs event_type_id. url needs url, a full https address, and with pass_answers the visitor's answers are added to it, which that site then sees. message and disqualify need text, shown to the visitor; disqualify also marks the answers as not a fit.",
  properties: { kind: { type: "string", enum: ["event", "url", "message", "disqualify"] }, event_type_id: str, url: str, pass_answers: { type: "boolean" }, text: str },
};
export const ROUTING = {
  fields: {
    type: "array", description: "The form's questions in order, 1 to 10. Replaces the whole list. Give each an id such as q_size, so rules can name it. A question worded like one on the event type is filled in there already, and so are Name, an email and a phone number.",
    items: {
      type: "object", required: ["kind", "label"],
      properties: { id: { type: "string", description: "q_ then up to 16 lowercase letters or digits" }, kind: { type: "string", enum: ["short", "long", "phone", "choice", "email", "number"] }, label: str, required: { type: "boolean" }, options: { type: "array", items: str, description: "2 to 20 choices, for kind choice" }, min: { type: "number" }, max: { type: "number" } },
    },
  },
  rules: {
    type: "array", description: "Up to 30, tried in order. The first that fits decides. Replaces the whole list. A question left empty never fits.",
    items: {
      type: "object", required: ["when", "then"],
      properties: {
        match: { type: "string", enum: ["all", "any"], description: "Whether all of when must fit, the default, or any one" },
        when: { type: "array", items: {
          type: "object", required: ["field", "op"], description: "is: short, phone, choice, email, number. in: short, choice. contains: short, long, phone. between: number, with min, max or both. email_domain: email, a list of domains. free_email: email, true for services like Gmail.",
          properties: { field: { type: "string", description: "A question's id" }, op: { type: "string", enum: ["is", "in", "contains", "between", "email_domain", "free_email"] }, value: { description: "Text, or a list for in and email_domain" }, min: { type: "number" }, max: { type: "number" } },
        } },
        then: ACTION,
      },
    },
  },
  fallback: { ...ACTION, description: "Where everyone else goes, and anyone whose rule leads to an event type that's since been deleted or paused. " + ACTION.description },
};
export const TEAM = { team_id: { type: "string", description: "From list_teams. Only needed by someone in more than one team." } };
export const ROLE = { type: "string", enum: T.ROLES, description: "admin invites, removes and changes roles. member is everyone else. read_only is for someone who only looks." };
export const LOCATION = {
  location: {
    type: ["object", "array"], required: ["kind"],
    description: "Where the meeting happens. A list of several lets the guest pick (own event types only, one of each kind). in_person can have an area, which is all guests see before booking. google_meet needs Google Calendar connected, zoom needs Zoom connected, and teams needs an Outlook work or school calendar (see outlook_status teams_ready). Each zoom booking gets its own Zoom meeting. phone needs caller: owner (the guest gives a number when booking) or guest (with the owner's number). in_person needs address. link needs url. none clears it.",
    properties: {
      kind: { type: "string", enum: ["google_meet", "zoom", "teams", "phone", "in_person", "link", "none"] },
      caller: { type: "string", enum: ["owner", "guest"] }, number: str, address: str, area: str, url: str,
    },
  },
};
export const LIMITS = {
  buffer_before: { type: "integer", description: "Free minutes kept before each meeting, 0 to 240" },
  buffer_after: { type: "integer", description: "Free minutes kept after each meeting, 0 to 240" },
  min_notice: { type: "integer", description: "Minutes of notice needed before a meeting can start, 0 to 43200" },
  max_days_ahead: { type: "integer", description: "How many days ahead people can book, 0 for no limit" },
  daily_cap: { type: "integer", description: "Most bookings of this event type per day in the owner's timezone, 0 for no limit" },
  week_cap: { type: "integer", description: "The same per week, from Monday" },
  month_cap: { type: "integer", description: "The same per calendar month" },
  requires_approval: { type: "boolean", description: "Bookings wait for the owner to approve them, holding the time until then" },
  seats: { type: "integer", description: "Guests who can book the same time, 1 to 100. 1 is a one-to-one meeting. Group bookings share one calendar event and meeting, and can't be moved." },
  repeats: { type: ["object", "null"], required: ["every", "max"], properties: { every: { type: "array", items: { type: "integer", enum: B.EVERY }, description: "How many weeks apart guests can choose, any of 1, 2 and 4" }, max: { type: "integer", description: "The most meetings in one go, 2 to 26" } },
    description: "Lets a guest book the same time again and again in one go, such as every week for 8 weeks. How far ahead it reaches follows max_days_ahead. null, the default, is one meeting at a time. It stays null with requires_approval, more than one seat, or a team's shared event type." },
  waitlist: { type: "boolean", description: "Guests who find no time can leave their email and the days that work. When a time opens up, one of them gets an email with a link to it, and the next one after 30 minutes if it's still open. It isn't held. Needs emails on (get_profile). It stays off with more than one seat or for a team's event type, and hidden ones don't offer it. See who's waiting with list_waitlist." },
  hidden: { type: "boolean", description: "Leave it off the owner's public page. Its own link and single-use links still work." },
  lengths: { type: ["array", "null"], items: { type: "object", required: ["minutes"], properties: { minutes: int } }, description: "2 to 8 lengths for the guest to pick. The first is the usual one. Own event types with one guest per time only. null for one length" },
  guests_off: { type: "boolean", description: "True to stop guests adding colleagues to a booking" },
  hide_guests: { type: "boolean", description: "Group event types: true so guests can't see each other's names and emails on the invite (Google and Outlook). A time booked while true stays hidden" },
  hours_id: { type: ["string", "null"], description: "The set of hours it's offered in, an id from list_hours. null or first for the first set. Not for a team's event type, which uses each host's first set" },
  start_every: { type: ["integer", "null"], enum: [15, 30, null], description: "Minutes from one start time to the next. null for the meeting's own length" },
  change_hours: { type: ["integer", "null"], description: "Guests can cancel or move until this many hours before the start, 1 to 720. null for any time before. The owner always can" },
  max_moves: { type: ["integer", "null"], description: "How often a guest can move one booking, 1 to 10. null for as often as they like. The owner's own moves don't count, and guests can still cancel" },
  confirm_hours: { type: ["integer", "null"], description: "Email guests this many hours before the start, 2 to 72, asking them to confirm they're coming. 24 suits most. null to not ask. Needs emails on (get_profile). Guests who already booked are asked too, unless they booked later than that." },
  release_hours: { type: ["integer", "null"], description: "Cancel a booking and free its time this many hours before the start if the guest still hasn't confirmed. At least 2, and at least 2 fewer than confirm_hours; 4 suits most. null, the default, never cancels. The guest and the owner are warned first, and nothing is cancelled unless the emails to the guest are known to be delivered. Bookings the owner made, and ones made before this was turned on, are never cancelled. Needs email_results on (get_profile). Turning it on cancels meetings without asking again, so ask the user to confirm first." },
};

export const ONE = { type: "object", required: ["id"], properties: { id: str, confirm: { type: "boolean" } } };
export const WORKFLOW = {
  trigger: { type: "string", enum: [...F.TRIGGERS] },
  offset_min: { type: "integer", description: "Minutes before the start, 5 to 43200, or after the end, 0 to 43200. 1440 is a day. Not used for no_show, which is sent at once." },
  send_to: { type: "string", enum: [...F.SEND_TO], description: "Defaults to guest" },
  event_type_ids: { type: ["array", "null"], items: { type: "string" }, description: "Only for these event types. null, the default, is all of them." },
  channel: { type: "string", enum: [...F.CHANNELS], description: "email, the default, or text for a text message to the guest's phone. A text is only a reminder before the start, to guests who ticked the box when they booked, and needs Twilio connected (get_text_setup). It can't be changed later." },
  subject: { type: "string", description: "One line, up to 150 characters. Not used for a text." },
  body: { type: "string", description: `Plain text, up to 5000 characters, or one line of up to ${F.MAX_TEXT} for a text. A text's answer carries segments, how many messages it's sent and charged as, so keep it short, and "Reply STOP to end texts." is added by itself. These are filled in: ${F.VARIABLES.map((v) => `{${v}}`).join(", ")}. {manage_link} is the guest's private link to move or cancel, so it only works when send_to is guest. {join_link} is where the meeting happens when there's no video link.` },
  active: { type: "boolean" },
};

export const AFTER = {
  after_booking: {
    type: ["object", "null"], required: ["kind"],
    description: "What guests see after they book. null is the usual confirmation. kind message shows text (up to 1000 characters) and up to 3 links on the confirmation and on the guest's booking page. kind redirect sends guests to url, a page on the owner's own site, once the booking is confirmed. Requests that wait for approval aren't sent on. The answer's sends_to is a sample of the exact address, so show it to the user.",
    properties: {
      kind: { type: "string", enum: ["message", "redirect"] }, text: str,
      links: { type: "array", maxItems: 3, items: { type: "object", required: ["label", "url"], properties: { label: str, url: str } } },
      url: { type: "string", description: "Full address, starting with https://" },
      pass: { type: "array", items: { type: "string", enum: PASS }, description: "Added to the address: event is the link name, start is the UTC start time, minutes is the length. Nothing about the guest can be passed." },
    },
  },
};
export const ACCOUNT = { type: "string", description: "Which account, from list_calendars. Needed only when more than one of this kind is connected." };
export const WRITE = {
  write_calendar: {
    type: ["object", "null"], required: ["connection_id"], properties: { connection_id: str, calendar_id: str },
    description: "Which calendar this event type's bookings go to, from list_calendars. Leave out calendar_id for the one the account already uses. null, the default, is the owner's default. Google Meet bookings still go to a Google account and Microsoft Teams ones to Outlook, since only they make the link.",
  },
};
export const HOSTS = {
  host_ids: { type: "array", items: str, maxItems: 50, description: "For a team's event type, who hosts it, by member id from list_teams. The first one goes first when several could, and holds the meetings everyone joins. Up to 10, or 50 with mode each, which gives it to each of them." },
  mode: { type: "string", enum: [...B.MODES, "each"], description: "For a team's event type. round_robin, the default, gives each booking to a free host, sharing them out evenly over the month. collective only offers times when every host is free, and they all join. each gives every one of them their own copy on their own page and link, with their own hours, and can't be switched to or from the others." },
  locked: { type: "array", items: { type: "string", enum: LOCK_KEYS }, description: "For mode each, what members can't change on their copy. Changes to these reach everyone at once. The rest is only copied when it's given. Starts as title and minutes." },
};
export const TEAM_LINK = { type: "string", description: "The team's handle, for a team's event type, such as studio-one from the path /team/studio-one/intro in list_team_events" };
/** Names the host when an admin is changing someone else's booking. */
export const hostedBy = (o: B.User, h: B.User) => h.id === o.id ? {} : { host: h.name };
/** Checks after_booking and write_calendar when they're being changed. */
export const checkedType = async (env: B.Env, o: B.User, a: any) => ({ ...a,
  ...(a.after_booking !== undefined && { after_booking: checkAfter(a.after_booking, env) }),
  ...(a.write_calendar !== undefined && { write_calendar: await writeChoice(env, o, a.write_calendar) }) });
/** Spells out where guests would go, with a sample start time. */
export const spelled = <T extends Pick<B.EventType, "slug" | "minutes" | "after_booking">>(et: T): T =>
  et.after_booking?.kind === "redirect" ? { ...et, after_booking: { ...et.after_booking, sends_to: nextUrl(et.after_booking, et, Date.UTC(2027, 0, 15, 10)) } } : et;

/** Guests are asked by email, so there's no asking without it. */
export const canAsk = (env: B.Env, a: { confirm_hours?: unknown; release_hours?: unknown; waitlist?: unknown }) => {
  if (a.waitlist && !emailOn(env)) throw new B.UserError(hosted(env) ? "Email isn't ready yet" : "Turn emails on for this server before offering a waitlist");
  if (a.confirm_hours != null && !emailOn(env)) throw new B.UserError(hosted(env) ? "Email isn't ready yet" : "Turn emails on for this server before asking guests to confirm");
  if (a.release_hours != null && !(emailOn(env) && hearsBack(env))) throw new B.UserError(hosted(env) ? "Freeing times isn't ready yet" : "Connect your email provider's delivery results before freeing unconfirmed times");
};
export const RELEASE_OK = { status: NEEDS_OK, turns_on: "Meetings whose guest never confirms will be cancelled automatically, and their time freed" };

/** The place, the page after booking, the calendar and switching approval off, each only when this call would change it from cur. An assistant shows these first. */
export async function newPlace(env: B.Env, o: B.User, a: any, cur: Partial<Pick<B.EventType, "location" | "places" | "after_booking" | "write_calendar" | "requires_approval">> | null, team: boolean) {
  const out: { location?: unknown; after_booking?: unknown; write_calendar?: unknown; requires_approval?: false } = {}, differs = (x: unknown, y: unknown) => JSON.stringify(x) !== JSON.stringify(y ?? null);
  if (a.location !== undefined) {
    // The same refusals as saving it, so nothing is asked about a place that can't be saved.
    const had = cur?.places ?? cur?.location ?? null, sent = withOtherPlaces(cur?.places, a.location);
    const ok = team || [sent].flat().every((l: any) => [had].flat().some((h) => h && h.kind === l?.kind));
    const location = checkPlaces(sent, ok || await meetReady(env, o), ok || await zoomReady(env, o), ok || await teamsReady(env, o));
    if (differs(location, had)) out.location = location;
  }
  if (a.after_booking !== undefined) {
    const after = checkAfter(a.after_booking, env);
    if (differs(after, cur?.after_booking)) out.after_booking = after;
  }
  if (a.write_calendar !== undefined) {
    const to = await writeChoice(env, o, a.write_calendar);
    if (differs(to, cur?.write_calendar)) out.write_calendar = to;
  }
  if (a.requires_approval !== undefined && !a.requires_approval && cur?.requires_approval) out.requires_approval = false;
  return out;
}

/** The outside pages a form would newly send visitors to, or newly pass their answers to. */
export async function newOutside(env: B.Env, o: B.User, a: any) {
  const pages = (f: any) => [...(Array.isArray(f.rules) ? f.rules.map((r: any) => r?.then) : []), f.fallback].filter((x: any) => x?.kind === "url");
  const had = a.id === undefined ? [] : pages(await Q.formOf(env, o, a.id));
  return pages(a).map((x: any) => ({ url: publicUrl(x.url, env, "Addresses for visitors").toString(), pass_answers: x.pass_answers === true }))
    .filter((n) => !had.some((h: any) => h.url === n.url && (h.pass_answers || !n.pass_answers)));
}

export const onceUrl = <T extends { token: string }>(env: { origin?: string; site?: string }, l: T) => ({ ...l, url: B.siteOf(env) + "/once/" + l.token });
