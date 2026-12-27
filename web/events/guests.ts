// When the "Guests can see each other" switch shows. Only Google and Outlook invites can list guests.
export const showsInvitees = (provider?: string) => provider === "google" || provider === "outlook";

type Writes = { connection_id: string; gets_new_bookings: boolean; provider: string; teams_ready?: boolean; new_events_calendar?: string | null };

/** The account a booking is written to, in the server's order (targets in calendar.ts): the event type's own, else the one new
 * bookings go to. A Google Meet or Teams place goes to the first of those that can make the meeting. */
export function writesTo<A extends Writes>(accounts: A[], id?: string, place?: string): A | undefined {
  const all = [...accounts.filter((a) => a.connection_id === id), ...[...accounts].sort((a, b) => +b.gets_new_bookings - +a.gets_new_bookings).filter((a) => a.new_events_calendar !== null)];
  return all.find((a) => place === "google_meet" ? a.provider === "google" : place === "teams" ? a.provider === "outlook" && a.teams_ready : true) ?? all[0];
}

/** A team's hosts have their own calendars, which the page doesn't know, so a team gets the switch. */
export function editorSwitch({ seats, team, listed, provider }: { seats: number; team: boolean; listed: boolean; provider?: string }): "switch" | "line" | null {
  if (!(seats > 1) || !(team || listed)) return null;
  return team || showsInvitees(provider) ? "switch" : "line";
}

/** The server hides a poll's guests whenever its event type does, so the switch can't say otherwise. */
export const pollSwitch = (typeHides: boolean, picked: boolean) => ({ hide: typeHides || picked, locked: typeHides });
