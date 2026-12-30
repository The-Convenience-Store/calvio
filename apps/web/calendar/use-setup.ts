/** One connected calendar account, as list_calendars gives it. */
export type Account = {
  provider: "google" | "outlook" | "caldav"; connection_id: string; account: string | null; server?: string; needs_reconnect: boolean; gets_new_bookings: boolean;
  busy_calendars: string[]; new_events_calendar: string | null; unreadable_events_in?: string[];
  teams_ready?: boolean;
  calendars?: { id?: string; url?: string; name: string; can_edit?: boolean; writable?: boolean }[];
};
export type Calendars = { can_connect: Record<Account["provider"], boolean>; meet_ready: boolean; teams_ready: boolean; max_accounts: number; calendars: Account[] };

/** The account's calendars. Google doesn't list them, so there it's only the one that gets bookings. */
export const calendarsOf = (c: Account) => c.calendars?.map((x) => ({ id: x.id ?? x.url!, name: x.name, editable: !!(x.can_edit ?? x.writable) }))
  ?? [{ id: c.new_events_calendar!, name: c.new_events_calendar === "primary" ? c.account ?? "Google Calendar" : c.new_events_calendar!, editable: true }];

/** The name of the calendar that gets the account's bookings, or undefined for none. */
export const calendarName = (c: Account) => calendarsOf(c).find((x) => x.id === c.new_events_calendar)?.name;
