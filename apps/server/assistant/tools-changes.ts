// Requests, moves, cancels and series.
import * as B from "../bookings/booking.ts";
import { ownerCalendar } from "../calendar/calendar.ts";
import { notify } from "../mail/email.ts";
import { cancelRun, listRuns, restOf } from "../bookings/series.ts";
import * as E from "../teams/team-events.ts";
import { type Tool, NEEDS_OK, str, hostedBy } from "./shapes.ts";

export const CHANGE_TOOLS: Tool[] = [
  {
    name: "list_requests", description: "List bookings waiting for the owner's approval, soonest first. Each holds its time until approved or declined, and is declined by itself if nobody answers before it starts.",
    inputSchema: { type: "object", properties: {} },
    run: ({ DB: db }, o) => B.listRequests(db, o),
  },
  {
    name: "approve_booking", description: "Approve a waiting request. The guest is booked, invited and emailed. Ask the user to confirm first.",
    inputSchema: { type: "object", required: ["id"], properties: { id: str, confirm: { type: "boolean" } } },
    run: async (env, o, a) => {
      const h = await E.holderOf(env, o, a.id);
      if (a.confirm !== true) return { status: NEEDS_OK, approve: a.id, ...hostedBy(o, h) };
      const done = await B.approveBooking(env.DB, ownerCalendar(env), h, a.id);
      await notify(env, "booked", a.id, { origin: env.origin });
      return done;
    },
  },
  {
    name: "decline_booking", description: "Decline a waiting request and free its time. The guest is told, with the reason if given. Ask the user to confirm first.",
    inputSchema: { type: "object", required: ["id"], properties: { id: str, reason: { type: "string", description: "Optional, up to 500 characters. The guest sees it." }, confirm: { type: "boolean" } } },
    run: async (env, o, a) => {
      const h = await E.holderOf(env, o, a.id);
      if (a.confirm !== true) return { status: NEEDS_OK, decline: a.id, reason: a.reason ?? null, ...hostedBy(o, h) };
      const done = await B.declineBooking(env.DB, h, a.id, a.reason);
      await notify(env, "declined", a.id, { by: "owner", actor: o, reason: String(a.reason ?? "").trim() || null, origin: env.origin });
      return done;
    },
  },
  {
    name: "reschedule_booking", description: "Move a booking to another open time of the same event type. Find times with find_slots and exclude_booking. The guest's calendar invite moves too. When a team's event type picks a free host and this one isn't free then, another host who is takes it over, and host says who. Ask the user to confirm first.",
    inputSchema: { type: "object", required: ["id", "start"], properties: { id: str, start: { type: "string", description: "UTC ISO from find_slots" }, confirm: { type: "boolean" } } },
    run: async (env, o, a) => {
      const h = await E.holderOf(env, o, a.id);
      if (a.confirm !== true) return { status: NEEDS_OK, reschedule: a.id, new_start: a.start, ...hostedBy(o, h),
        ...((await E.takers(env, h, String(a.id ?? ""))).length > 1 ? { if_not_free: `Another host takes it over when ${h.id === o.id ? "the user" : h.name} isn't free then` } : {}) };
      const { moved, from } = await E.moveBooking(env, h, a.id, a.start);
      await notify(env, "moved", a.id, { by: "owner", actor: o, origin: env.origin, from });
      return moved;
    },
  },
  {
    name: "cancel_booking", description: "Cancel a booking by id. Ask the user to confirm first.",
    inputSchema: { type: "object", required: ["id"], properties: { id: str, confirm: { type: "boolean" } } },
    run: async (env, o, a) => {
      const h = await E.holderOf(env, o, a.id);
      if (a.confirm !== true) return { status: NEEDS_OK, cancel: a.id, ...hostedBy(o, h) };
      const done = await B.cancelBooking(env.DB, ownerCalendar(env), h, a.id);
      await notify(env, "cancelled", a.id, { by: "owner", actor: o, origin: env.origin });
      return done;
    },
  },
  {
    name: "list_series", description: "List the owner's repeating bookings that still have a meeting ahead, each with its guest, how many weeks apart it is, and every date with its booking_id. Move or cancel one of its meetings like any booking.",
    inputSchema: { type: "object", properties: {} },
    run: (env, o) => listRuns(env, o),
  },
  {
    name: "cancel_series", description: "Cancel the rest of a repeating booking. With from, that meeting and the ones after it. Without, every meeting still ahead. Earlier ones stay. The guest gets one email. Ask the user to confirm first, with the meetings the first call lists.",
    inputSchema: { type: "object", required: ["id"], properties: { id: { type: "string", description: "The series id from list_series or list_bookings" }, from: { type: "string", description: "The booking id of the first one to cancel" }, confirm: { type: "boolean" } } },
    run: async (env, o, a) => {
      const id = String(a.id ?? ""), from = a.from === undefined ? null : String(a.from);
      const known = await env.DB.prepare("SELECT 1 FROM bookings WHERE series_id = ?1 AND user_id = ?2 AND (?3 IS NULL OR id = ?3)").bind(id, o.id, from).first();
      if (!known) throw new B.UserError(from ? "No such booking in that series" : "No series with that id", 404);
      if (a.confirm === true) return cancelRun(env, o, id, from, "owner");
      const { list } = await restOf(env, id, from, "owner");
      return { status: NEEDS_OK, cancel: list.map((b) => ({ booking_id: b.id, number: b.series_no, start: new Date(b.start_utc).toISOString() })) };
    },
  },
];
