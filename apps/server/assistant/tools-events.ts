// Event types.
import { keepLive, liveEventTypes, needRoom } from "../plan/plan.ts";
import * as B from "../bookings/booking.ts";
import { meetReady } from "../calendar/google.ts";
import { teamsReady } from "../calendar/outlook.ts";
import { zoomReady } from "../calendar/zoom.ts";
import * as E from "../teams/team-events.ts";
import * as G from "../teams/managed.ts";
import { type Tool, NEEDS_OK, str, int, QUESTIONS, LOCATION, LIMITS, AFTER, WRITE, HOSTS, checkedType, spelled, canAsk, RELEASE_OK, newPlace } from "./shapes.ts";

export const EVENT_TOOLS: Tool[] = [
  {
    name: "list_event_types", description: "List the owner's event types. paused: true means the owner's plan allows fewer than they have, or for a managed one that its team suspended them, so that one takes no new bookings. It is kept, not deleted, and its existing bookings still work. managed means a team's admin gave it to the owner. locked is what only the admin can change, and needs is what the owner has to connect before showing it on their page.",
    inputSchema: { type: "object", properties: {} },
    run: async (env, o) => {
      const [list, live] = await Promise.all([B.listEventTypes(env.DB, o), liveEventTypes(env, o)]);
      const managed = await G.managedInfo(env, o, list);
      return list.map((et) => ({ ...spelled(et), kept_at: undefined, managed_id: undefined, ...(managed.has(et.id) && { managed: managed.get(et.id) }), ...(live && !live.has(et.id) && { paused: true }) }));
    },
  },
  {
    name: "create_event_type", description: "Create a bookable event type, such as a 30 minute call. Booking limits are optional and default to none. The location defaults to Google Meet when Google Calendar is connected, otherwise none. With team_id it belongs to a team instead: an admin gives host_ids, and guests book it at one shared link, or with mode each every host gets their own copy. A team's one takes one guest per time and has no location unless given. A location, an after_booking page or a write_calendar needs confirm: true after the user agrees.",
    inputSchema: { type: "object", required: ["slug", "title", "minutes"], properties: { confirm: { type: "boolean" }, team_id: { type: "string", description: "From list_teams, to make a team's event type" }, ...HOSTS, slug: str, title: str, minutes: int, description: str, ...LOCATION, ...QUESTIONS, ...LIMITS, ...AFTER, ...WRITE } },
    run: async (env, o, { confirm, ...a }) => {
      canAsk(env, a);
      const asks = { ...(a.release_hours != null && { ...RELEASE_OK, release_hours: a.release_hours }), ...await newPlace(env, o, a, null, a.team_id !== undefined || a.mode !== undefined) };
      if (confirm !== true && Object.keys(asks).length) return { status: NEEDS_OK, ...asks };
      if (a.mode === "each") return G.createManaged(env, o, await checkedType(env, o, a));
      if (a.locked !== undefined) throw new B.UserError("Only an event type given to each member, with mode each, can be locked");
      if (a.team_id !== undefined) return spelled(await E.createTeamEvent(env, o, await checkedType(env, o, a) as Parameters<typeof E.createTeamEvent>[2]));
      if (a.host_ids !== undefined) throw new B.UserError("Give team_id too. Only a team's event type has hosts.");
      const room = await needRoom(env, o, "event_types");
      return spelled(await B.createEventType(env.DB, o, await checkedType(env, o, a), await meetReady(env, o), await zoomReady(env, o), await teamsReady(env, o), room));
    },
  },
  {
    name: "update_event_type", description: "Change an event type's title, length, link slug, description, location, booking questions, booking limits or what guests see after booking. keep_live: true makes a paused one take new bookings. When the plan is full another one pauses instead, named in now_paused, so tell the user. A team's event type is changed by an admin of the team, and host_ids sets who hosts new bookings. For one given to each member, leaving someone out of host_ids takes theirs away, so ask the user to confirm that first. Changing the location, after_booking or write_calendar, or switching requires_approval off, needs confirm: true after the user agrees.",
    inputSchema: { type: "object", required: ["id"], properties: { confirm: { type: "boolean" }, ...HOSTS, keep_live: { type: "boolean" }, id: str, slug: str, title: str, minutes: int, description: str, ...LOCATION, ...QUESTIONS, ...LIMITS, ...AFTER, ...WRITE } },
    run: async (env, o, { id, confirm, keep_live, ...a }) => {
      canAsk(env, a);
      const shared = await G.managedFor(env, o, id);
      if (shared) {
        if (confirm !== true) {
          const place = await newPlace(env, o, a, shared.fields, true);
          // Asking here would hide the question about who loses theirs.
          if (Object.keys(place).length && a.host_ids !== undefined) throw new B.UserError("Change who it's given to in a call of its own, then the place or what guests see after booking");
          const asks = { ...(a.release_hours != null && !shared.fields.release_hours && { ...RELEASE_OK, release_hours: a.release_hours }), ...place };
          if (Object.keys(asks).length) return { status: NEEDS_OK, ...asks };
        }
        const done = await G.updateManaged(env, o, shared, await checkedType(env, o, a), confirm === true);
        return "takes_away_from" in done ? { status: NEEDS_OK, ...done } : done;
      }
      if (a.locked !== undefined) throw new B.UserError("Only an event type given to each member can be locked");
      const team = await E.teamTypeFor(env, o, id);
      if (team) {
        // Keeping one live can pause another of the owner's, so only they choose.
        if (keep_live === true && team.page.owner.id !== o.id) throw new B.UserError("Only the team's owner can choose which event types stay live", 403);
        const asks = { ...(a.release_hours != null && !team.et.release_since && { ...RELEASE_OK, release_hours: a.release_hours }), ...await newPlace(env, o, a, team.et, true) };
        if (confirm !== true && Object.keys(asks).length) return { status: NEEDS_OK, ...asks };
        const et = Object.keys(a).length ? spelled(await E.updateTeamEvent(env, team, await checkedType(env, o, a))) : { id };
        return { ...et, kept_at: undefined, ...(keep_live === true && await keepLive(env, o, id)) };
      }
      if (a.host_ids !== undefined) throw new B.UserError("Only a team's event type has hosts");
      if (keep_live === true && !Object.keys(a).length) return { id, ...await keepLive(env, o, id) };
      const cur = ["release_hours", "location", "after_booking", "write_calendar", "requires_approval"].some((k) => a[k] !== undefined) ? (await B.listEventTypes(env.DB, o)).find((e) => e.id === id) : undefined;
      // An id that isn't there is refused below, so there is nothing to ask about.
      const asks = { ...(a.release_hours != null && !cur?.release_since && { ...RELEASE_OK, release_hours: a.release_hours }), ...(cur && await newPlace(env, o, a, cur, false)) };
      if (confirm !== true && Object.keys(asks).length) return { status: NEEDS_OK, ...asks };
      const et = spelled(await B.updateEventType(env.DB, o, id, await checkedType(env, o, a), await meetReady(env, o), await zoomReady(env, o), await teamsReady(env, o)));
      return { ...et, kept_at: undefined, managed_id: undefined, ...(keep_live === true && await keepLive(env, o, id)) };
    },
  },
  {
    name: "delete_event_type", description: "Delete an event type so it can no longer be booked. Ask the user to confirm first.",
    inputSchema: { type: "object", required: ["id"], properties: { id: str, confirm: { type: "boolean" } } },
    run: async (env, o, a) => {
      const shared = await G.managedFor(env, o, a.id);
      if (shared) return { ...(a.confirm !== true && { status: NEEDS_OK }), ...await G.deleteManaged(env, shared, a.confirm === true) };
      const team = await E.teamTypeFor(env, o, a.id);
      return a.confirm === true ? B.deleteEventType(env.DB, team?.page.owner ?? o, a.id) : { status: NEEDS_OK, delete: a.id };
    },
  },
];
