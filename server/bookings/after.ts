// What guests see after they book: the owner's own message, or a page on the owner's site.
// The dashboard shows a sample with this file too, so it imports nothing.
/** What an owner may have added to their page's address. Never anything about the guest. */
export const PASS = ["event", "start", "minutes"] as const;
export type AfterBooking =
  | { kind: "message"; text: string; links: { label: string; url: string }[] }
  | { kind: "redirect"; url: string; pass: (typeof PASS)[number][] };

/** The exact address a guest goes to. What the address already has, its query and #part included, stays as it was. */
export function nextUrl(after: { url: string; pass: readonly string[] }, et: { slug: string; minutes: number }, start: number) {
  // A deleted event type's link name has ~ and a code after it.
  const values = { event: et.slug.split("~")[0], start: new Date(start).toISOString(), minutes: String(et.minutes) };
  const add = new URLSearchParams(PASS.filter((k) => after.pass.includes(k)).map((k) => [k, values[k]])).toString();
  const u = new URL(after.url);
  if (add) u.search = (u.search ? u.search + "&" : "?") + add;
  return u.toString();
}
