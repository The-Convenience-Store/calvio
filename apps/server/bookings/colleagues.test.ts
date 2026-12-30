// Colleagues a guest adds: their own mail and file, never the manage link, and only where the server sends email.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { exportData } from "../account/account.ts";
import { eraseGuest, findGuest } from "../account/erase.ts";
import { runTool } from "../assistant/mcp.ts";
import { DAY, setup } from "../test/owner.fake.ts";
import { flush } from "../mail/email.ts";
import type { EventType } from "./booking.ts";
import { addedTo, withAdding } from "./colleagues.ts";

async function host(env: object = {}) {
  const s = setup(env), ava = s.owner("ava");
  const run = (tool: string, args: Record<string, unknown> = {}) => runTool(s.env, ava, tool, args) as Promise<any>;
  await run("create_event_type", { slug: "coach", title: "Coaching", minutes: 30 });
  const slot = async (i = 0) => ((await (await s.req(`/api/slots?handle=ava&slug=coach&from=${new Date(Date.now() + DAY).toISOString()}&days=7`)).json()) as { slots: number[] }).slots[i];
  const post = async (path: string, body: object) => { const r = await s.req(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { ...(await r.json() as any), status: r.status }; };
  const book = async (guests: unknown, more: object = {}) => post("/api/book", { handle: "ava", slug: "coach", start: await slot(), name: "Gia", email: "gia@example.com", guests, ...more });
  const added = () => s.raw.prepare("SELECT email FROM booking_guests ORDER BY email").all().map((r) => r.email);
  const theirs = (to: string) => s.raw.prepare("SELECT mail FROM emails WHERE to_addr = ? ORDER BY created_at, id").all(to).map((r) => JSON.parse(String(r.mail)));
  return { ...s, ava, run, slot, post, book, added, theirs };
}

test("colleagues get the booking, the move and the cancellation, with no manage link", async () => {
  const s = await host();
  await s.run("block_guest", { value: "no@example.com" });
  const made = await s.book([" Kai@Example.com ", "kai@example.com", "gia@example.com", "no@example.com", "noor@example.com"]);
  assert.equal(made.status, 201);
  assert.deepEqual(s.added(), ["kai@example.com", "noor@example.com"]);
  const token = made.manage_url.split("/").pop();
  assert.equal((await s.post(`/api/manage/${token}/reschedule`, { start: await s.slot(3) })).status, 200);
  assert.equal((await s.post(`/api/manage/${token}/cancel`, {})).status, 200);
  const mails = s.theirs("kai@example.com");
  assert.equal(mails.length, 3);
  assert.deepEqual(mails.map((m) => m.ics.method), ["REQUEST", "REQUEST", "CANCEL"]);
  for (const m of mails) assert.ok(!/\/manage\/|\{\{|gia@example/i.test(m.text + m.html + m.ics.body), m.subject);
});

test("adding guests is refused without email, on phone calls, and past ten", async () => {
  const off = await host({ EMAIL_FROM: "" });
  assert.equal((await off.book(["kai@example.com"])).status, 400);
  const s = await host();
  assert.match((await s.book(Array.from({ length: 11 }, (_, i) => `c${i}@example.com`))).error, /up to 10/);
  assert.equal((await s.book(["not an address"])).status, 400);
  const { id } = s.raw.prepare("SELECT id FROM event_types WHERE slug = 'coach'").get() as { id: string };
  await s.run("update_event_type", { id, guests_off: true });
  assert.match((await s.book(["kai@example.com"])).error, /can't add guests/);
  await s.run("update_event_type", { id, guests_off: false, location: { kind: "phone", caller: "owner" } });
  assert.match((await s.book(["kai@example.com"], { phone: "+1 555 0100" })).error, /can't add guests/);
  assert.deepEqual(s.added(), []);
});

test("a colleague can be exported and deleted by their own address, and goes with the booker's details", async () => {
  const s = await host();
  await s.book(["kai@example.com", "noor@example.com"]);
  assert.equal((await exportData(s.env, s.ava) as any).booking_guests.length, 2);
  const found = await findGuest(s.env, s.ava, "kai@example.com") as any;
  assert.deepEqual([found.bookings, found.added_to, found.emails], [0, 1, 1]);
  // The guest who booked, the owner and both colleagues each got one.
  assert.equal((await findGuest(s.env, s.ava, "gia@example.com")).emails, 4);
  await eraseGuest(s.env, s.ava, { email: "kai@example.com", bookings: 0 });
  assert.deepEqual(s.added(), ["noor@example.com"]);
  assert.equal(s.theirs("kai@example.com").length, 0);
  await eraseGuest(s.env, s.ava, { email: "gia@example.com", bookings: 1 });
  assert.deepEqual(s.added(), []);
});

test("a repeating booking tells colleagues once, about every meeting", async () => {
  const s = await host();
  const { id } = s.raw.prepare("SELECT id FROM event_types WHERE slug = 'coach'").get() as { id: string };
  await s.run("update_event_type", { id, repeats: { every: [1], max: 4 } });
  const first = await s.slot();
  assert.equal((await s.book(["kai@example.com"], { start: first, repeat: { every_weeks: 1, starts: [first, first + 7 * DAY] } })).status, 201);
  assert.equal(s.added().length, 2);
  const mails = s.theirs("kai@example.com");
  assert.equal(mails.length, 1);
  assert.equal(mails[0].ics.body.match(/BEGIN:VEVENT/g).length, 2);
});

test("a try that fails doesn't count against a colleague", async () => {
  const s = await host(), taken = await s.slot();
  assert.equal((await s.book([], { start: taken })).status, 201);
  for (let i = 0; i < 6; i++) assert.equal((await s.book(["kai@example.com"], { start: taken })).status, 400);
  assert.equal((await s.book(["kai@example.com"])).status, 201);
  assert.deepEqual(s.added(), ["kai@example.com"]);
});

test("the guest hears who was really added, and nothing about one who was left out", async () => {
  const s = await host();
  await s.run("block_guest", { value: "no@example.com" });
  const made = await s.book(["noor@example.com", "no@example.com", "kai@example.com"]);
  assert.deepEqual(made.guests, ["kai@example.com", "noor@example.com"]);
  assert.deepEqual(await addedTo(s.env.DB, made.id), made.guests);
  assert.ok(!("guests" in await s.book(undefined)));
  const { id } = s.raw.prepare("SELECT id FROM event_types WHERE slug = 'coach'").get() as { id: string };
  await s.run("update_event_type", { id, repeats: { every: [1], max: 4 } });
  const first = await s.slot();
  assert.deepEqual((await s.book(["kai@example.com"], { start: first, repeat: { every_weeks: 1, starts: [first, first + 7 * DAY] } })).guests, ["kai@example.com"]);
});

test("the page and the host are told when adding is off, or wouldn't work", async () => {
  const on = await host(), off = await host({ EMAIL_FROM: "" });
  assert.deepEqual([(await on.run("get_profile")).colleague_guests, (await off.run("get_profile")).colleague_guests], ["on", "off"]);
  const shut = (env: any, more: object) => withAdding(env, { guests_off: 0, seats: 1, location: null, ...more } as EventType).guests_off;
  const call = { kind: "phone", caller: "owner" };
  assert.equal(shut(on.env, {}), 0);
  assert.equal(shut(on.env, { location: call, places: [call, { kind: "zoom" }] }), 0);
  for (const [env, more] of [[off.env, {}], [on.env, { guests_off: 1 }], [on.env, { seats: 5 }], [on.env, { location: call }]] as const) assert.equal(shut(env, more), 1);
});

// Holds the clock, so midnight UTC can't start a new day halfway.
const noon = (t: TestContext) => t.mock.timers.enable({ apis: ["Date"], now: Date.now() - Date.now() % DAY + DAY / 2 });

test("a visitor can add 30 colleagues in a day, and no more", async (t) => {
  noon(t);
  const s = await host(), ten = (n: number) => Array.from({ length: 10 }, (_, i) => `c${n}-${i}@example.com`);
  for (const n of [1, 2, 3]) assert.equal((await s.book(ten(n), { email: `gia${n}@example.com` })).status, 201);
  assert.equal((await s.book(["one-more@example.com"], { email: "gia4@example.com" })).status, 429);
  assert.equal(s.added().length, 30);
  assert.equal(s.theirs("one-more@example.com").length, 0);
});

test("a colleague is added five times in a day at most, whoever does it", async (t) => {
  noon(t);
  const s = await host();
  for (let n = 1; n <= 6; n++) assert.deepEqual((await s.book(["kai@example.com"], { email: `gia${n}@example.com` })).guests, n < 6 ? ["kai@example.com"] : []);
  assert.equal(s.theirs("kai@example.com").length, 5);
});

test("a colleague's address isn't sent to webhooks or Zapier, and the privacy page says what it's for", async () => {
  const s = await host(), off = await host({ EMAIL_FROM: "" }), page = async (x: typeof s) => (await x.req("/privacy")).text();
  s.raw.prepare("INSERT INTO webhooks (id, user_id, url, events, secret, created_at) VALUES ('wh', ?, 'https://hooks.example.com', '[\"booked\"]', 'x', 0)").run(s.ava.id);
  assert.equal((await s.book(["kai@example.com"])).status, 201);
  const sent = s.raw.prepare("SELECT payload FROM webhook_deliveries").all().map((r) => String(r.payload));
  assert.ok(sent.length && sent.every((p) => p.includes("gia@example.com") && !p.includes("kai@")));
  assert.match(await page(s), /only to email them about that meeting/);
  assert.doesNotMatch(await page(off), /add colleagues/);
});

test("a made-up length can't lower a visitor's count of added colleagues", async () => {
  const s = await host(), count = () => s.raw.prepare("SELECT * FROM rate_limits WHERE key LIKE 'adds:%'").all();
  assert.equal((await s.book(["kai@example.com"])).status, 201);
  const before = count();
  assert.equal(before.length, 1);
  assert.equal((await s.book({ length: -1000 })).status, 400);
  assert.deepEqual(count(), before);
});

test("the host sees who was added, in their email and their bookings, until that colleague is deleted", async () => {
  const s = await host(), listed = async () => (await s.run("list_bookings")).map((b: any) => b.colleagues);
  await s.run("block_guest", { value: "no@example.com" });
  assert.equal((await s.book(["noor@example.com", "kai@example.com", "no@example.com"])).status, 201);
  assert.deepEqual(await listed(), [["kai@example.com", "noor@example.com"]]);
  const [mail] = s.theirs("ava@example.com");
  assert.match(mail.text, /Added by the guest\s+kai@example\.com\s+noor@example\.com/);
  assert.ok(!mail.text.includes("no@example.com"));
  assert.ok(!s.theirs("gia@example.com").some((m) => /kai@example/.test(m.text)));
  await eraseGuest(s.env, s.ava, { email: "kai@example.com", bookings: 0 });
  assert.deepEqual(await listed(), [["noor@example.com"]]);
  assert.equal(s.raw.prepare("SELECT COUNT(*) AS n FROM emails WHERE mail LIKE '%kai@example.com%'").get()!.n, 0);
  // The guest's own confirmation stays.
  assert.equal(s.theirs("gia@example.com").length, 1);
  assert.equal((await s.book([])).status, 201);
  assert.deepEqual(await listed(), [["noor@example.com"], undefined]);
});

test("a mail that fails is logged without the colleague's address", async (t: TestContext) => {
  const s = await host(), log = t.mock.method(console, "error", () => {});
  await s.book(["kai@example.com"]);
  // The booking's own run may have sent them already.
  s.raw.prepare("UPDATE emails SET status = 'pending', next_at = 0").run();
  await flush(s.env, async () => { throw new Error("Resend 500"); });
  const said = log.mock.calls.map((c) => c.arguments.join(" ")).join("\n");
  assert.match(said, /:with try 1/);
  assert.ok(!said.includes("@"), said);
});
