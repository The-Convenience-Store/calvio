// Several lengths and places on one event type: checking them, and the type as one guest picked it.
import { need, type EventType } from "../bookings/booking.ts";
import type { Location } from "./location.ts";

export type Length = { minutes: number };

/** A type with several places has them all in places, and the first as its location. */
export const placesOf = (v: any) => Array.isArray(v) ? { location: v[0], places: v } : { location: v };
export const firstPlace = (l: Location | Location[] | null) => Array.isArray(l) ? l[0]! : l;

/** The event type as this guest picked it: one length, and one place. Everything after works on it like any other. */
export function picked(et: EventType, a: { minutes?: unknown; place?: unknown }): EventType {
  const none = (v: unknown) => v === undefined || v === null || v === "";
  const length = et.lengths && (none(a.minutes) ? et.lengths[0] : et.lengths.find((l) => l.minutes === Number(a.minutes)));
  need(!et.lengths || length, "Pick one of the lengths offered");
  const place = et.places && (none(a.place) ? et.places[0] : et.places.find((p) => p.kind === a.place));
  // The page may have been open since before a place went away, so another is never booked in its stead.
  need(et.places ? place : none(a.place) || et.location?.kind === a.place, "Pick one of the places offered");
  return { ...et, ...(length ? { ...length, lengths: null } : {}), ...(place ? { location: place, places: undefined } : {}) };
}

export function checkLengths(v: unknown): Length[] | null {
  if (v === undefined || v === null) return null;
  need(Array.isArray(v) && v.length <= 8, "Lengths must be a list of up to 8");
  const list = v.map((l: any) => ({ minutes: l?.minutes }));
  for (const l of list) need(Number.isInteger(l.minutes) && l.minutes >= 5 && l.minutes <= 480, "Minutes must be a whole number from 5 to 480");
  need(new Set(list.map((l) => l.minutes)).size === list.length, "Give different lengths");
  return list.length > 1 ? list : null;
}

/** A type with several lengths takes its length from the list, so a new one sent alone would be silently lost. */
export function keptByLengths(cur: EventType, a: { lengths?: unknown; minutes?: unknown }) {
  need(!cur.lengths || a.lengths !== undefined || a.minutes === undefined || a.minutes === cur.minutes, "This has several lengths. Change them in the list of lengths.");
}

/** The dashboard's form holds one place. Saving one of several keeps the others, and what the form doesn't send, such as the area. */
export function withOtherPlaces(places: Location[] | undefined, sent: unknown) {
  const one = sent as Location | null | undefined;
  return places && one && !Array.isArray(one) && places.some((p) => p.kind === one.kind) ? places.map((p) => (p.kind === one.kind ? { ...p, ...one } : p)) : sent;
}
