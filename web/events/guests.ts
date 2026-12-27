// When the "Guests can see each other" switch shows. Only Google and Outlook invites can list guests.
export const showsInvitees = (provider?: string) => provider === "google" || provider === "outlook";

/** The calendar a booking is written to: the event type's own, or else the one new bookings go to. */
export const writesTo = <A extends { connection_id: string; gets_new_bookings: boolean }>(accounts: A[], id?: string) =>
  accounts.find((a) => (id ? a.connection_id === id : a.gets_new_bookings));

/** A team's hosts have their own calendars, which the page doesn't know, so a team gets the switch. */
export function editorSwitch({ seats, team, listed, provider }: { seats: number; team: boolean; listed: boolean; provider?: string }): "switch" | "line" | null {
  if (!(seats > 1) || !(team || listed)) return null;
  return team || showsInvitees(provider) ? "switch" : "line";
}

/** The server hides a poll's guests whenever its event type does, so the switch can't say otherwise. */
export const pollSwitch = (typeHides: boolean, picked: boolean) => ({ hide: typeHides || picked, locked: typeHides });
