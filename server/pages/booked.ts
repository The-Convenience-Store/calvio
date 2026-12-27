// What the booked page is told: the card's lines, and ways to add the meeting to a calendar when no invite goes out.
import type { Booking, EventType, User } from "../bookings/booking.ts";
import { calendarWhere, guestDetail, locationLabel } from "../events/location.ts";
import { icsFile } from "../mail/email.ts";
import { say } from "./words.ts";

/** The card's place line. A sentence with a number or a promise in it says more than the place's name. zone: in person, the host's. */
export function card(b: Booking, user: User) {
  const l = b.location, told = l?.kind === "phone" || (l?.kind === "zoom" && !l.join_url);
  const place = !l ? (b.meet_url ? "Google Meet" : null) : told ? guestDetail(l, user.name)!.replace(/\.$/, "") : l.kind === "in_person" ? l.address : locationLabel(l, user.name);
  return { place, online: l ? l.kind !== "phone" && l.kind !== "in_person" : true, ...(l?.kind === "in_person" ? { zone: user.timezone } : {}) };
}

/** Title, time and place only: these addresses reach Google and Microsoft, so nothing about the guest goes in them. */
export function addLinks(b: Booking, et: EventType, user: User, app: string, origin: string) {
  const title = say("{event} with {name}", { event: et.title, name: user.name });
  // A number the guest gave to be called on is theirs, not a place.
  const l = b.location, where = l?.kind === "phone" && l.caller === "owner" ? "" : calendarWhere(l ?? null) ?? b.meet_url ?? "";
  const iso = (ms: number) => new Date(ms).toISOString(), stamp = (ms: number) => iso(ms).replace(/[-:]|\.\d{3}/g, "");
  // Spaces as %20: Outlook may show the plus a form would write.
  const link = (base: string, q: Record<string, string>) => base + "?" + String(new URLSearchParams(q)).replaceAll("+", "%20");
  const file = icsFile("PUBLISH", app, [{ uid: `${b.id}@${new URL(origin).host}`, seq: 0, start: b.start_utc, end: b.end_utc, summary: title, description: "", location: where || undefined }]);
  return {
    google: link("https://calendar.google.com/calendar/render", { action: "TEMPLATE", text: title, dates: `${stamp(b.start_utc)}/${stamp(b.end_utc)}`, location: where }),
    outlook: link("https://outlook.live.com/calendar/0/deeplink/compose", { path: "/calendar/action/compose", rru: "addevent", subject: title, startdt: iso(b.start_utc), enddt: iso(b.end_utc), location: where }),
    // shortcut: in the reply itself, so no new address to guard. A route by the booking's key if a phone won't open it.
    file: "data:text/calendar;charset=utf-8," + encodeURIComponent(file),
  };
}
