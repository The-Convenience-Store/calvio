// Own domain, texts, calendars and other services.
import { calendarRoom } from "../plan/plan.ts";
import { calendarStatus, disconnect, setCalendars, type GoogleRow } from "../calendar/google.ts";
import { listCalendars, setDefaultCalendar } from "../calendar/calendar.ts";
import { pick } from "../calendar/connections.ts";
import { disconnectOutlook, outlookStatus, setOutlookCalendars, type OutlookRow } from "../calendar/outlook.ts";
import { caldavStatus, connectCaldav, disconnectCaldav, setCaldavCalendars, type CaldavRow } from "../calendar/caldav.ts";
import { disconnectZoom, zoomStatus } from "../calendar/zoom.ts";
import { hosted } from "../auth/auth.ts";
import type { Env, User } from "../bookings/base.ts";
import * as D from "../domains/domains.ts";
import * as X from "../texts/texts.ts";
import { type Tool, NEEDS_OK, str, ACCOUNT } from "./shapes.ts";

async function zapierStatus(env: Env, user: User) {
  // The hosted app offers Zapier only when ZAPIER_URL is set. Someone's own server can use the app in apps/zapier.
  const url = env.ZAPIER_URL || null, configured = Boolean(url) || !hosted(env);
  const key = await env.DB.prepare("SELECT id, created_at, last_used_at FROM mcp_tokens WHERE user_id = ? AND scope = 'zapier'").bind(user.id).first<{ id: string; created_at: number; last_used_at: number | null }>();
  const zaps = (await env.DB.prepare("SELECT events, COUNT(*) AS n FROM webhooks WHERE user_id = ? AND token_id IS NOT NULL GROUP BY events").bind(user.id).all<{ events: string; n: number }>()).results;
  return { provider: "zapier", configured, connected: Boolean(key), url, key, listening: Object.fromEntries(zaps.map((z) => [JSON.parse(z.events)[0], z.n])) as Record<string, number> };
}

export const CONNECTION_TOOLS: Tool[] = [
  {
    name: "get_custom_domain", description: "Show the owner's own web address for their booking pages, such as book.theirname.com: whether it's waiting, live or failed, what's wrong if anything, and the two DNS records to add. available: false means this server isn't set up for it, and in_plan: false that the owner's plan doesn't include it.",
    inputSchema: { type: "object", properties: {} },
    run: (env, o) => D.getDomain(env, o),
  },
  {
    name: "set_custom_domain", description: "Put the owner's booking pages at a web address of their own, such as book.theirname.com. One per owner, with a name in front (not a bare yourname.com), in small letters. The first answer says what will happen, so ask the user to confirm. Then it gives two DNS records for them to add where their address is managed. It goes live by itself once both are seen and the certificate is ready, which can take an hour. Call it again with the same hostname to look now. Guests' links and emails use it once it's live. The dashboard and sign-in stay where they are.",
    inputSchema: { type: "object", required: ["hostname"], properties: { hostname: { type: "string", description: "Only the address, such as book.theirname.com" }, confirm: { type: "boolean" } } },
    run: async (env, o, a) => { const r = await D.setDomain(env, o, a, a.confirm === true); return "what_happens" in r ? { status: NEEDS_OK, ...r } : r; },
  },
  {
    name: "remove_custom_domain", description: "Take away the owner's own web address. Their pages stop opening there, and links sent with it stop working. Links on this server's address keep working, and new ones use it. Ask the user to confirm first.",
    inputSchema: { type: "object", properties: { confirm: { type: "boolean" } } },
    run: async (env, o, a) => (a.confirm === true ? D.removeDomain(env, o, true) : { status: NEEDS_OK, ...await D.removeDomain(env, o, false) }),
  },
  {
    name: "get_text_setup", description: "Show whether the owner can send text reminders: whether Twilio is connected, the number texts come from, the calling codes texts may go to, the monthly limit and how many went this month. replies_url is the address to paste into the Twilio number's incoming message setting, so a guest's STOP is heard here. available: false means this server isn't set up for texts, and in_plan: false that the owner's plan doesn't include them.",
    inputSchema: { type: "object", properties: {} },
    run: (env, o) => X.getSetup(env, o),
  },
  {
    name: "connect_twilio", description: "Connect the owner's own Twilio account, so text reminders are sent through it and billed to it. Needs the Account SID, the Auth Token and the Twilio number or Messaging Service SID texts come from. Nothing is sent until the owner turns on countries (set_text_setup) and adds a text reminder (add_workflow with channel text).",
    byHand: "settings",
    inputSchema: { type: "object", required: ["account_sid", "auth_token", "sender"], properties: { account_sid: { type: "string", description: "Starts with AC" }, auth_token: str, sender: { type: "string", description: "A number in full international form such as +14155550123, or a Messaging Service SID starting with MG" } } },
    run: (env, o, a) => X.connect(env, o, a),
  },
  {
    name: "set_text_setup", description: "Change where text reminders may go and how many may be sent. countries is the whole list of calling codes, such as [\"+1\", \"+44\"], and none are on to start with. Some countries need the sender registered with Twilio first. monthly_cap is the most texts in a calendar month, 0 to 10000. Reaching it stops texts until next month, never emails, and the owner gets one email. Needs confirm: true after the user agrees.",
    inputSchema: { type: "object", properties: { countries: { type: "array", items: { type: "string" } }, monthly_cap: { type: "integer" }, confirm: { type: "boolean" } } },
    run: async (env, o, a) => (a.confirm === true ? X.updateSetup(env, o, a) : { status: NEEDS_OK, countries: a.countries, monthly_cap: a.monthly_cap }),
  },
  {
    name: "disconnect_twilio", description: "Disconnect the owner's Twilio account. No more texts are sent and guests are no longer asked for a number. Emails aren't affected. Ask the user to confirm first.",
    inputSchema: { type: "object", properties: { confirm: { type: "boolean" } } },
    run: async (env, o, a) => (a.confirm === true ? X.disconnect(env, o, true) : { status: NEEDS_OK, ...await X.disconnect(env, o, false) }),
  },
  {
    name: "list_calendars",
    description: "List every connected calendar account (Google, Outlook, and iCloud or other CalDAV): its connection_id, whether it needs reconnecting, which of its calendars count as busy, and which account gets new bookings (gets_new_bookings). Busy times on all of them block bookings. Up to 5 accounts can be connected.",
    inputSchema: { type: "object", properties: {} },
    run: (env, o) => listCalendars(env, o),
  },
  {
    name: "set_default_calendar",
    description: "Choose which connected account gets new bookings, and which calendar in it. Leave out calendar_id for the one the account already uses. An event type can have its own with write_calendar. Google Meet bookings still go to a Google account and Microsoft Teams ones to Outlook. Needs confirm: true after the user agrees.",
    inputSchema: { type: "object", required: ["connection_id"], properties: { connection_id: str, calendar_id: str, confirm: { type: "boolean" } } },
    run: async (env, o, a) => (a.confirm === true ? setDefaultCalendar(env, o, a) : { status: NEEDS_OK, connection_id: a.connection_id, calendar_id: a.calendar_id }),
  },
  {
    name: "calendar_status",
    description: "Show whether Google Calendar is connected, which calendars count as busy, which gets new bookings, and whether it needs reconnecting. Connecting or reconnecting needs the owner to sign in to Google in a browser, at /dashboard#hours.",
    inputSchema: { type: "object", properties: { connection_id: ACCOUNT } },
    run: (env, o, a) => calendarStatus(env, o, a.connection_id),
  },
  {
    name: "set_calendars",
    description: "Choose which Google calendars count as busy time and which one gets new bookings. Use calendar IDs, such as primary or an address from the calendar's settings. Each is checked with Google first. Needs confirm: true after the user agrees.",
    inputSchema: { type: "object", properties: { busy_calendars: { type: "array", items: str, description: "1 to 10 calendar IDs" }, new_events_calendar: str, connection_id: ACCOUNT, confirm: { type: "boolean" } } },
    run: async (env, o, a) => (a.confirm === true ? setCalendars(env, o, a) : { status: NEEDS_OK, busy_calendars: a.busy_calendars, new_events_calendar: a.new_events_calendar }),
  },
  {
    name: "disconnect_calendar", description: "Disconnect a Google Calendar account. Ask the user to confirm first.",
    inputSchema: { type: "object", properties: { confirm: { type: "boolean" }, connection_id: ACCOUNT } },
    run: async (env, o, a) => a.confirm === true ? disconnect(env, o, a.connection_id)
      : { status: NEEDS_OK, disconnect: "google", account: (await pick<GoogleRow>(env, o, "google", a.connection_id))?.account_email },
  },
  {
    name: "outlook_status",
    description: "Show whether an Outlook or Microsoft 365 calendar is connected, its calendars, which count as busy, which gets new bookings, whether Microsoft Teams can be a location (teams_ready), and whether it needs reconnecting. Connecting or reconnecting needs the owner to sign in to Microsoft in a browser, at /dashboard#hours.",
    inputSchema: { type: "object", properties: { connection_id: ACCOUNT } },
    run: (env, o, a) => outlookStatus(env, o, a.connection_id),
  },
  {
    name: "set_outlook_calendars",
    description: "Choose which Outlook calendars count as busy time, and which one gets new bookings. Use the names or ids outlook_status lists. Set new_events_calendar to an empty string to add bookings to none. Needs confirm: true after the user agrees.",
    inputSchema: { type: "object", properties: { busy_calendars: { type: "array", items: str, description: "1 to 10 calendars" }, new_events_calendar: str, connection_id: ACCOUNT, confirm: { type: "boolean" } } },
    run: async (env, o, a) => (a.confirm === true ? setOutlookCalendars(env, o, a) : { status: NEEDS_OK, busy_calendars: a.busy_calendars, new_events_calendar: a.new_events_calendar }),
  },
  {
    name: "disconnect_outlook", description: "Disconnect an Outlook account. Ask the user to confirm first.",
    inputSchema: { type: "object", properties: { confirm: { type: "boolean" }, connection_id: ACCOUNT } },
    run: async (env, o, a) => a.confirm === true ? disconnectOutlook(env, o, a.connection_id)
      : { status: NEEDS_OK, disconnect: "outlook", account: (await pick<OutlookRow>(env, o, "outlook", a.connection_id))?.account_email },
  },
  {
    name: "caldav_status",
    description: "Show whether a CalDAV calendar (iCloud, Fastmail, Nextcloud and others) is connected, the calendars found on it, which count as busy, which gets new bookings, whether it needs reconnecting, and which calendars have events that can't be read exactly (all the time those could cover is kept busy). list_calendars shows which account gets new bookings.",
    inputSchema: { type: "object", properties: { connection_id: ACCOUNT } },
    run: (env, o, a) => caldavStatus(env, o, a.connection_id),
  },
  {
    name: "connect_caldav",
    description: "Connect a CalDAV calendar with its server address, username and an app password. For iCloud use https://caldav.icloud.com, the Apple ID email, and an app-specific password made at account.apple.com. Every calendar found counts as busy, and the first one that can be edited gets new bookings; change that with set_caldav_calendars. Connecting the same account again, such as with a new password, keeps its choices. Another account is added beside it.",
    byHand: "hours",
    inputSchema: { type: "object", required: ["server_url", "username", "password"], properties: { server_url: str, username: str, password: str } },
    run: async (env, o, a) => connectCaldav(env, o, a, await calendarRoom(env, o, "caldav")),
  },
  {
    name: "set_caldav_calendars",
    description: "Choose which CalDAV calendars count as busy time, and which one gets new bookings. Use the names or addresses caldav_status lists. Set new_events_calendar to an empty string to add bookings to none. Needs confirm: true after the user agrees.",
    inputSchema: { type: "object", properties: { busy_calendars: { type: "array", items: str }, new_events_calendar: str, connection_id: ACCOUNT, confirm: { type: "boolean" } } },
    run: async (env, o, a) => (a.confirm === true ? setCaldavCalendars(env, o, a) : { status: NEEDS_OK, busy_calendars: a.busy_calendars, new_events_calendar: a.new_events_calendar }),
  },
  {
    name: "disconnect_caldav", description: "Disconnect a CalDAV account and forget its app password. Ask the user to confirm first.",
    inputSchema: { type: "object", properties: { confirm: { type: "boolean" }, connection_id: ACCOUNT } },
    run: async (env, o, a) => a.confirm === true ? disconnectCaldav(env, o, a.connection_id)
      : { status: NEEDS_OK, disconnect: "caldav", account: (await pick<CaldavRow>(env, o, "caldav", a.connection_id))?.username },
  },
  {
    name: "zoom_status",
    description: "Show whether Zoom is connected, so event types can use Zoom, and whether it needs reconnecting. Connecting needs the owner to sign in to Zoom in a browser, at /dashboard#settings.",
    inputSchema: { type: "object", properties: {} },
    run: (env, o) => zoomStatus(env, o),
  },
  {
    name: "disconnect_zoom", description: "Disconnect Zoom. Booked meetings stay in Zoom, and new Zoom bookings get no link until it's connected again. Ask the user to confirm first.",
    inputSchema: { type: "object", properties: { confirm: { type: "boolean" } } },
    run: async (env, o, a) => (a.confirm === true ? disconnectZoom(env, o) : { status: NEEDS_OK, disconnect: "zoom" }),
  },
  {
    name: "zapier_status", description: "Show whether the owner has made a Zapier key, when it was last used, and how many of their Zaps are listening to each event. The owner makes the key in Settings. revoke_agent_token with the key's id disconnects Zapier.",
    inputSchema: { type: "object", properties: {} },
    run: (env, o) => zapierStatus(env, o),
  },
];
