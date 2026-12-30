// Small shared words and types for the owner screens.
import type { AfterBooking } from "../server/bookings/after";

export type Profile = {
  name: string; handle: string; photo_url?: string | null; time_format?: "12h" | "24h";
  email?: string | null; welcome?: string; timezone?: string; remind_24h?: boolean; remind_1h?: boolean; notify_minutes?: number; emails?: "on" | "off"; email_results?: "on" | "off"; setup_step?: number;
  logo_url?: string | null; brand_color?: string | null; open_color?: string | null; hide_app_name?: boolean; guest_sender?: string | null;
  /** One language for every guest. Null: each guest's own, out of guest_langs. */
  guest_lang?: string | null; guest_langs?: { code: string; name: string }[]; colleague_guests?: "on" | "off";
};
export type Location = { kind: "google_meet" | "zoom" | "teams" | "phone" | "in_person" | "link" | "none"; caller?: "owner" | "guest"; number?: string; address?: string; /** What guests see before they book. */ area?: string; url?: string };
export type Question = { id?: string; kind: "short" | "long" | "phone" | "choice" | "many" | "email" | "number"; label: string; required: boolean; options?: string[]; min?: number; max?: number };
import type { Lock } from "../server/shared/locks";
/** managed is set on one a team's admin gave to this person. needs is what they still have to connect to host it. */
export type EventType = {
  managed?: { team: string; /** They're suspended from the team, so it takes no bookings. */ suspended?: true; locked: Lock[]; needs: string[]; /** Where the team lets it meet. Null means anywhere. */ places: string[] | null };
  id: string; slug: string; title: string; minutes: number; description: string; location: Location | null; questions: Question[];
  /** Set when guests pick one of several. minutes is the usual one, and first here. */
  lengths?: { minutes: number }[] | null;
  /** Set when guests pick one of several. location is the first. */
  places?: Location[];
  /** Over the plan's limit, so it takes no new bookings. */
  paused?: true;
  /** Guests can book it every so many weeks, up to max in one go. Null: one at a time. */
  repeats: { every: number[]; max: number } | null;
  /** True when a group's guests are kept off one another's invite. */
  hide_guests?: boolean;
  /** 1 when guests can ask to hear if a time opens up. */
  waitlist?: number;
  buffer_before: number; buffer_after: number; min_notice: number; max_days_ahead: number; daily_cap: number; week_cap: number; month_cap: number; /** Guests can cancel or move until this many hours before. Null: any time. */ change_hours: number | null; /** How often a guest can move one booking. Null: any number of times. */ max_moves?: number | null; requires_approval: number; hidden: number; seats: number; /** 1 when guests can't add colleagues to a booking. */ guests_off?: number;
  /** Hours before the start that guests are asked to confirm. Null: not asked. */
  confirm_hours: number | null;
  /** Hours before the start that an unconfirmed booking is cancelled. Null: never. */
  release_hours: number | null;
  /** What guests see once they've booked. Null: the usual confirmation. */
  after_booking: AfterBooking | null;
  /** The calendar its bookings go on. Null is the owner's default. */
  write_calendar?: { connection_id: string; calendar_id: string } | null;
  /** Guests can start every 15 or 30 minutes. Null: same as the meeting's length. */
  start_every?: 15 | 30 | null;
  /** Which set of hours it uses. Null means the first. */
  hours_id?: string | null;
};

export type HoursSet = { id: string; name: string; event_types: { id: string; title: string }[] };

export { PLACES } from "../server/events/places.ts";
export const KINDS: Record<Question["kind"], string> = { short: "Short answer", long: "Long answer", phone: "Phone number", choice: "Single choice", many: "Pick several", email: "Email", number: "Number" };

/** The one place a team's or managed type's form saves: only what belongs to its kind. */
export const sentLocation = (l: Location): Location => l.kind === "phone"
  ? (l.caller === "guest" ? { kind: "phone", caller: "guest", number: l.number } : { kind: "phone", caller: "owner" })
  : l.kind === "in_person" ? { kind: "in_person", address: l.address, area: l.area } : l.kind === "link" ? { kind: "link", url: l.url } : { kind: l.kind };

export const dur = (m: number) => (m % 60 ? m + " min" : m === 60 ? "1 hour" : m / 60 + " hours");

export function limitText(et: EventType) {
  return [
    et.buffer_before ? dur(et.buffer_before) + " free before" : null,
    et.buffer_after ? dur(et.buffer_after) + " free after" : null,
    et.min_notice ? dur(et.min_notice) + " notice" : null,
    et.max_days_ahead ? "up to " + et.max_days_ahead + " days ahead" : null,
    et.start_every === 15 ? "starts every 15 minutes" : et.start_every === 30 ? "starts every 30 minutes" : null,
    et.daily_cap ? "at most " + et.daily_cap + " a day" : null,
    et.week_cap ? "at most " + et.week_cap + " a week" : null,
    et.month_cap ? "at most " + et.month_cap + " a month" : null,
  ].filter(Boolean).join(", ");
}

/** "Ava, Bo and Cy", or "Ava, Bo or Cy" when it's one of them. */
export const names = (l: string[], one = false) => new Intl.ListFormat("en-GB", { type: one ? "disjunction" : "conjunction" }).format(l);

export const START_TIME_CHOICES = [
  { value: "length", label: "Same as the meeting's length", hint: "" },
  { value: "30", label: "Every 30 minutes", hint: "10:00, 10:30, 11:00 and so on." },
  { value: "15", label: "Every 15 minutes", hint: "10:00, 10:15, 10:30 and so on." },
] as const;
export const startTimeHint = (value: string) => START_TIME_CHOICES.find((choice) => choice.value === value)?.hint ?? "";

export const usedByLine = (titles: string[]) => titles.length ? `Used by ${names(titles)}.` : "";

export const dateRowLine = (o: { day_off: boolean; in_all_hours?: boolean; open_in?: string[] }) => {
  if (!o.day_off) return "";
  if (o.in_all_hours) return "Day off in all your hours";
  if (o.open_in?.length) return `Day off here only. Guests can still book you in ${names(o.open_in)}.`;
  return "Day off";
};

export const deleteHoursWords = (types: string[]) => {
  if (!types.length) return { sentence: "", select: "", action: "Delete" };
  if (types.length === 1) return {
    sentence: `${names(types)} uses these hours. Bookings you already have stay.`,
    select: `${names(types)} moves to`,
    action: "Move it and delete",
  };
  return {
    sentence: `${names(types)} use these hours. Bookings you already have stay.`,
    select: "They move to",
    action: "Move them and delete",
  };
};
/** A request the owner has to answer. One a teammate holds is theirs to answer. */
export const waitsForYou = (b: { status: string; host?: { you: boolean } }) => b.status === "pending" && b.host?.you !== false;
let own: string | null = null;
/** Where guests book. The owner's own web address while it's live, else this one. Team pages stay on this one. */
export const guestSite = () => own ?? location.origin;
export const setGuestSite = (d?: { status: string; url: string } | null) => { own = d?.status === "live" ? d.url : null; };

/** The signed-in owner. Their own web address is set first, so the links made from the profile already use it. */
export const loadOwner = <P>(act: (name: string) => Promise<any>): Promise<P> =>
  Promise.all([act("get_custom_domain").then((s) => setGuestSite(s.domain), () => {}), act("get_profile")]).then(([, me]) => me);

// Minutes after midnight, as the time inputs use them.
export const toTime = (m: number) => String(Math.floor(m / 60) % 24).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
export const toMin = (t: string, isEnd = false) => { const [a, b] = t.split(":").map(Number); const m = a * 60 + b; return isEnd && m === 0 ? 1440 : m; };
export const longDate = (iso: string) => new Intl.DateTimeFormat(undefined, { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" }).format(new Date(iso + "T00:00:00Z"));
/** Copies text and says whether it worked. Safari and the Mac app refuse once the click is behind an await, and there's no clipboard at all over plain http. */
export const copyText = async (text: string) => { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } };
/** A calendar day's spoken name. It starts with the number the button shows, so voice users can say what they see. */
export const dayLabel = (d: Date, today = false, selected = false) =>
  [d.getDate(), d.toLocaleDateString(undefined, { weekday: "long" }) + " " + d.toLocaleDateString(undefined, { month: "long", year: "numeric" }), today && "today", selected && "selected"]
    .filter(Boolean).join(", ");

/** A deploy replaces the hashed bundles, so an older open page can fail to load a screen it hasn't opened yet. Reload to pick up the new build, but at most once a minute, so a broken build can't loop. */
export function reloadForNewBuild(store: Pick<Storage, "getItem" | "setItem">, reload: () => void, now = Date.now()) {
  if (now - Number(store.getItem("build-reload") ?? 0) < 60_000) return false;
  store.setItem("build-reload", String(now));
  reload();
  return true;
}
