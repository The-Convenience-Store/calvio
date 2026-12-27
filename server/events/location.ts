// Where a meeting happens. Stored as JSON on the event type and copied onto each booking.
import { UserError } from "../bookings/booking.ts";
import { say } from "../pages/words.ts";

export type Location =
  | { kind: "google_meet" }
  | { kind: "zoom" }
  | { kind: "teams" }
  | { kind: "phone"; caller: "owner" | "guest"; number?: string }
  | { kind: "in_person"; address: string; /** What guests see before booking. */ area?: string }
  | { kind: "link"; url: string };
/** A booking's copy, with the guest's number when the owner calls, and its own Zoom meeting. */
export type BookedLocation = Location & { guest_phone?: string; meeting_id?: string; join_url?: string };

export const KINDS = ["google_meet", "zoom", "teams", "phone", "in_person", "link", "none"] as const;
export const PHONE = /^[+]?[0-9 ().-]{5,30}$/;

function bad(msg: string): never {
  throw new UserError(msg);
}

/** Checks a location from the owner. None means no location. Google Meet needs a connected Google Calendar, Zoom a connected Zoom,
 * and Microsoft Teams an Outlook calendar that can hold Teams meetings. */
export function checkLocation(v: unknown, meetReady: boolean, zoomReady = false, teamsReady = false): Location | null {
  if (v == null) return null;
  const l = (typeof v === "object" ? v : {}) as Record<string, unknown>;
  switch (l.kind) {
    case "none":
      return null;
    case "google_meet":
      if (!meetReady) bad("Connect Google Calendar first to use Google Meet");
      return { kind: "google_meet" };
    case "zoom":
      if (!zoomReady) bad("Connect Zoom first to use Zoom");
      return { kind: "zoom" };
    case "teams":
      if (!teamsReady) bad("Connect an Outlook work or school calendar first to use Microsoft Teams");
      return { kind: "teams" };
    case "phone": {
      if (l.caller === "owner") return { kind: "phone", caller: "owner" };
      if (l.caller !== "guest") bad("Say who calls, owner or guest");
      const number = String(l.number ?? "").trim();
      if (!PHONE.test(number)) bad("Add the phone number guests should call");
      return { kind: "phone", caller: "guest", number };
    }
    case "in_person": {
      const address = String(l.address ?? "").trim();
      if (!address || address.length > 300) bad("Add an address, up to 300 characters");
      const area = String(l.area ?? "").trim();
      if (area.length > 80) bad("Keep the area to 80 characters");
      return { kind: "in_person", address, ...(area ? { area } : {}) };
    }
    case "link": {
      const url = String(l.url ?? "").trim();
      let ok = false;
      try { ok = ["https:", "http:"].includes(new URL(url).protocol); } catch { /* not a URL */ }
      if (!ok || url.length > 500) bad("Meeting link must be a full web address, like https://example.com/room");
      return { kind: "link", url };
    }
    default:
      return bad("Location kind must be one of " + KINDS.join(", "));
  }
}

/** One place, or several for the guest to pick from: at most one of each kind. */
export function checkPlaces(v: unknown, meetReady: boolean, zoomReady = false, teamsReady = false): Location | Location[] | null {
  if (!Array.isArray(v)) return checkLocation(v, meetReady, zoomReady, teamsReady);
  const list = v.map((x) => checkLocation(x, meetReady, zoomReady, teamsReady)).filter((l) => l !== null);
  if (new Set(list.map((l) => l.kind)).size !== list.length) bad("Add each kind of place once each");
  return list.length > 1 ? list : list[0] ?? null;
}

/** What guests see before booking. The link and the owner's number come after. */
export function locationLabel(l: Location | null, host: string): string | null {
  if (!l) return null;
  switch (l.kind) {
    case "google_meet": return "Google Meet";
    case "zoom": return "Zoom";
    case "teams": return "Microsoft Teams";
    case "phone": return l.caller === "owner" ? say("Phone call, {name} calls you", { name: host }) : say("Phone call, you call {name}", { name: host });
    case "in_person": return l.area ? say("In person, {place}", { place: l.area }) : say("In person");
    case "link": return say("Video call");
  }
}

/** What the guest is told once booked. Google Meet's link arrives with the calendar invite. */
export function guestDetail(l: BookedLocation | null, host: string): string | null {
  if (!l) return null;
  switch (l.kind) {
    case "google_meet": return null;
    case "zoom": return l.join_url ? say("Join on Zoom at {url}", { url: l.join_url }) : say("{name} will send you the Zoom link.", { name: host });
    case "teams": return "Microsoft Teams";
    case "phone": return l.caller === "owner" ? say("{name} will call you on {number}.", { name: host, number: l.guest_phone ?? "" }) : say("Call {name} on {number}.", { name: host, number: l.number ?? "" });
    case "in_person": return say("Meet at {place}.", { place: l.address });
    case "link": return say("Join at {url}", { url: l.url });
  }
}

/** A neutral line for the owner's list and the calendar event, which both sides see. */
export function bookingNote(l: BookedLocation | null, host: string, guest: string): string | null {
  if (!l) return null;
  switch (l.kind) {
    case "google_meet": return "Google Meet";
    case "zoom": return l.join_url ? "Zoom at " + l.join_url : "Zoom";
    case "teams": return "Microsoft Teams";
    case "phone": return l.caller === "owner" ? `Phone call, ${host} calls ${guest} on ${l.guest_phone}` : `Phone call, ${guest} calls ${host} on ${l.number}`;
    case "in_person": return "In person at " + l.address;
    case "link": return "Video call at " + l.url;
  }
}

/** The same for an event that takes several: a call the owner makes has one guest's own number as its place. */
export const sharedWhere = (l: BookedLocation | null) => l?.kind === "phone" && l.caller === "owner" ? undefined : calendarWhere(l);

/** The calendar event's location field. */
export function calendarWhere(l: BookedLocation | null): string | undefined {
  if (!l) return undefined;
  switch (l.kind) {
    case "google_meet": return undefined;
    case "zoom": return l.join_url;
    case "teams": return undefined;
    case "phone": return l.caller === "owner" ? l.guest_phone : l.number;
    case "in_person": return l.address;
    case "link": return l.url;
  }
}
