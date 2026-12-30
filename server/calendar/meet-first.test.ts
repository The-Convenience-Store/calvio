// A link made before Google was connected gets Google Meet when the first account arrives, unless its host chose a place or none.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { setup, HOUR, DAY } from "../test/owner.fake.ts";
import { exportData } from "../account/account.ts";
import { finishConnect } from "./google.ts";

const G = "https://google.test";
const SCOPE = "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy https://www.googleapis.com/auth/calendar.calendarlist.readonly";
let s: ReturnType<typeof setup>, account = "work", before: typeof fetch;
beforeEach(() => {
  s = setup({ APP_NAME: "booking", TOKEN_KEY: "11".repeat(32), GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: "g", GOOGLE_API_URL: G, GOOGLE_TOKEN_URL: G + "/token" });
  account = "work";
  before = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = new URL(String(input)), method = init.method ?? "GET";
    if (url.origin !== G) return Response.json({ id: "x" });
    if (url.pathname === "/token") return Response.json({ access_token: "a", refresh_token: "r", expires_in: 3600, scope: SCOPE, id_token: "h." + btoa(JSON.stringify({ email: account + "@example.com" })) + ".s" });
    if (url.pathname === "/calendar/v3/freeBusy") return Response.json({ calendars: { primary: { busy: [] } } });
    if (method === "GET") return Response.json({ accessRole: "owner" });
    // Google makes a Meet link only when the event asks for one.
    return Response.json({ id: "ev", ...(String(init.body).includes("conferenceData") && { hangoutLink: "https://meet.test/abc" }) });
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = before; });

const me = () => s.raw.prepare("SELECT * FROM users WHERE id = 'ava'").get() as any;
const connect = (who = "work") => (account = who, finishConnect(s.env, new URL("https://book.test/oauth/google/callback?code=c"), "ava"));
const link = async () => { s.owner("ava"); await s.call(me(), "quick_start", { timezone: "UTC" }); return (s.raw.prepare("SELECT id FROM event_types").get() as any).id as string; };
const make = async (args: Record<string, unknown> = {}) => (await s.call(me(), "create_event_type", { confirm: true, slug: "t" + Math.random().toString(36).slice(2, 8), title: "T", minutes: 30, ...args })).id as string;
const place = (id: string) => (s.raw.prepare("SELECT location FROM event_types WHERE id = ?").get(id) as any).location;
const MEET = '{"kind":"google_meet"}';
let n = 0;
const book = async (slug: string) => {
  // The first Monday at least two days away: hosts start with weekday hours, and day 0 was a Thursday.
  const day = Math.ceil(Date.now() / DAY + 2), at = (day + (11 - day % 7) % 7) * DAY + (9 + n++) * HOUR;
  await s.call(me(), "book", { slug, start: new Date(at).toISOString(), name: "Guest", email: "guest@example.org", confirm: true });
  return (s.raw.prepare("SELECT meet_url FROM bookings ORDER BY rowid DESC").get() as any).meet_url;
};

test("link, then Google: a booking has a Meet link", async () => {
  await link();
  assert.equal(await book("30min"), null);
  await connect();
  assert.equal(await book("30min"), "https://meet.test/abc");
});

test("link, a title change, then Google: still a Meet link", async () => {
  const id = await link();
  await s.call(me(), "update_event_type", { id, title: "Chat" });
  // The editor sends its empty list of places with every save.
  await s.call(me(), "update_event_type", { id, title: "Hello", location: [] });
  await connect();
  assert.equal(place(id), MEET);
});

test("a type the editor saved with no places, group, several lengths and approval all get Meet", async () => {
  await link();
  const ids = [await make({ location: [] }), await make({ seats: 5 }), await make({ lengths: [{ minutes: 30 }, { minutes: 60 }] }), await make({ requires_approval: true })];
  await connect();
  assert.deepEqual(ids.map(place), ids.map(() => MEET));
});

test("a host who chose no place, or another one, keeps it", async () => {
  const first = await link();
  await s.call(me(), "update_event_type", { id: first, location: { kind: "none" }, confirm: true });
  const none = await make({ location: { kind: "none" } }), phone = await make({ location: { kind: "phone", caller: "owner" } });
  await connect();
  assert.deepEqual([place(first), place(none), place(phone)], ["null", "null", '{"kind":"phone","caller":"owner"}']);
});

test("a second account and a reconnect change nothing", async () => {
  await link();
  await connect();
  const id = await make();
  s.raw.prepare("UPDATE event_types SET location = NULL WHERE id = ?").run(id);
  await connect("work");
  await connect("home");
  assert.equal(place(id), null);
});

test("team types, managed copies, deleted types and a host with another calendar are left alone", async () => {
  const id = await link();
  s.raw.exec("PRAGMA foreign_keys = OFF");
  for (const [other, cols] of [["team", { team_id: "tm" }], ["managed", { managed_id: "et_m" }], ["gone", { active: 0 }]] as const)
    s.insert("event_types", { id: other, user_id: "ava", slug: other, title: other, minutes: 30, ...cols });
  s.insert("outlook_connections", { id: "o", user_id: "ava", refresh_token_enc: "x", created_at: 0 });
  await connect();
  assert.deepEqual([id, "team", "managed", "gone"].map(place), [null, null, null, null]);
});

test("the export and the pages read a place that was never set", async () => {
  const id = await link();
  assert.equal(place(id), null);
  assert.equal((await exportData(s.env, me())).event_types[0].location, null);
  assert.equal((await s.call(me(), "list_event_types"))[0].location, null);
  assert.equal((await s.req("/ava/30min")).status, 200);
});

test("an assistant sending back location: null leaves it never chosen, so Google Meet still arrives", async () => {
  const id = await link();
  await s.call(me(), "update_event_type", { id, location: null });
  await connect();
  assert.equal(place(id), MEET);
});
