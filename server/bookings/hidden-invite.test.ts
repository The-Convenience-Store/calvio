// A one-guest type that hides its guests sends the calendar entry that way, whoever else is on it.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { DAY, HOUR, setup as solo } from "../test/owner.fake.ts";
import { setup as team } from "../test/team.fake.ts";
import { seal } from "../calendar/google.ts";

// Nothing leaves this file, not even an email still being sent when a test ends.
const noNetwork = (async (u: any) => { throw new Error("no network here: " + u); }) as typeof fetch;
globalThis.fetch = noNetwork;
const G = "https://g.test";
const GOOGLE = { TOKEN_KEY: "11".repeat(32), GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gs", GOOGLE_TOKEN_URL: G + "/token", GOOGLE_API_URL: G };
const start = new Date(Math.floor(Date.now() / DAY) * DAY + 3 * DAY + 10 * HOUR).getTime();
afterEach(() => { globalThis.fetch = noNetwork; });

/** A Google calendar that keeps what each entry with a guest list was sent. */
function google() {
  const lists: any[] = [], before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== G) return before(input, init);
    if (url.pathname === "/token") return Response.json({ access_token: "a", expires_in: 3600 });
    if (url.pathname === "/calendar/v3/freeBusy") return Response.json({ calendars: Object.fromEntries(JSON.parse(String(init!.body)).items.map(({ id }: any) => [id, { busy: [] }])) });
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (body?.attendees) lists.push(body);
    return Response.json({ id: "ev1" });
  }) as typeof fetch;
  return lists;
}
const said = (lists: any[]) => [...new Set(lists.map((b) => b.guestsCanSeeOtherGuests))];

test("a guest who adds a colleague gets an entry with the guests hidden", async () => {
  // Guests can add colleagues only where the server sends email.
  const w = solo({ ...GOOGLE, RESEND_API_KEY: "re_x", EMAIL_FROM: "B <b@example.com>" }), lists = google(), u = w.owner("ava");
  w.insert("calendar_connections", { user_id: "ava", account_email: "ava@example.com", refresh_token_enc: await seal(w.env, "r"), access_expires: 0, created_at: 0 });
  await w.call(u, "create_event_type", { slug: "one", title: "One", minutes: 60, hide_guests: true });
  const res = await w.req("/api/book", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "ava", slug: "one", start, name: "Gia", email: "gia@example.com", timezone: "UTC", guests: ["col@example.com"] }) });
  assert.equal(res.status, 201, await res.clone().text());
  assert.deepEqual(((await res.json()) as any).guests, ["col@example.com"]);
  assert.deepEqual(said(lists), [false]);
});

test("a team meeting with every host gets an entry with the guests hidden", async () => {
  const s = await team(GOOGLE), lists = google();
  s.raw.prepare("INSERT INTO calendar_connections (id, user_id, account_email, refresh_token_enc, access_expires, created_at) VALUES ('c1', 'ava', 'ava@example.com', ?, 0, 0)").run(await seal(s.env, "r"));
  await s.make({ mode: "collective", hide_guests: true });
  const made = await s.reserve(start);
  assert.equal(made.status, 201, made.text);
  assert.ok(lists.some((b) => b.attendees.length > 1), "the other hosts are on the entry");
  assert.deepEqual(said(lists), [false]);
});
