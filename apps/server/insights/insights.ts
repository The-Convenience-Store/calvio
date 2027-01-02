// Counts of the owner's bookings, worked out from the bookings themselves, and the visits to their booking pages from the daily totals.
import type { User } from "../bookings/booking.ts";
import { ask } from "../rust/engine.ts";
import type { Report } from "./report.ts";

/** Whole days in the owner's timezone, both ends included, matched on when each meeting starts. The last 30 days unless told otherwise. */
export const insights = (db: D1Database, user: User, a: { from?: unknown; to?: unknown; event_type_id?: unknown }, now = Date.now(), visitsADay = Infinity) =>
  // JSON has no Infinity: it arrives as null, which means no end.
  ask<Report>((rust) => rust.insights(db, JSON.stringify({ user_id: user.id, tz: user.timezone, from: a.from, to: a.to, event_type_id: a.event_type_id == null ? null : String(a.event_type_id), now, most: visitsADay })));
