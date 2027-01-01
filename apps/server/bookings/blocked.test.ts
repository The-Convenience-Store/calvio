// Blocked guests: they can't book this owner again, and aren't told why.
import { test } from "node:test";
import assert from "node:assert/strict";
import { exportData, deleteAccount } from "../account/account.ts";
import { runTool } from "../assistant/mcp.ts";
import { DAY, setup } from "../test/owner.fake.ts";
import { day, setup as team } from "../test/team.fake.ts";

async function host() {
  const s = setup(), ava = s.owner("ava");
  const run = (tool: string, args: Record<string, unknown> = {}) => runTool(s.env, ava, tool, args) as Promise<any>;
  await run("create_event_type", { slug: "coach", title: "Coaching", minutes: 30 });
  const slots = async () => ((await (await s.req(`/api/slots?handle=ava&slug=coach&from=${new Date(Date.now() + DAY).toISOString()}&days=7`)).json()) as { slots: number[] }).slots;
  const book = async (email: string) => {
    const r = await s.req("/api/book", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "ava", slug: "coach", start: (await slots())[0], name: "Gia", email }) });
    return { status: r.status, ...(await r.json() as { error?: string }) };
  };
  return { ...s, ava, run, book };
}

test("a blocked address or domain can't book, is told nothing about it, and can be unblocked", async () => {
  const s = await host();
  assert.equal((await s.book("robin@old.example")).status, 201);
  await s.run("block_guest", { value: " Robin@Example.com " });
  await s.run("block_guest", { value: "@spam.example" });
  for (const email of ["ROBIN@example.com", "any@spam.example"]) {
    const no = await s.book(email);
    assert.deepEqual([no.status, no.error], [403, "We couldn't make this booking. Contact Ava Lee another way."]);
  }
  assert.equal((await s.book("kai@example.com")).status, 201);
  assert.equal((await s.book("x@notspam.example")).status, 201);
  assert.deepEqual((await s.run("list_blocked_guests")).map((b: any) => b.value), ["robin@example.com", "spam.example"]);
  assert.deepEqual((await exportData(s.env, s.ava) as any).blocked_guests.map((b: any) => b.value), ["robin@example.com", "spam.example"]);
  await s.run("unblock_guest", { value: "robin@example.com" });
  assert.equal((await s.book("robin@example.com")).status, 201);
  await assert.rejects(s.run("block_guest", { value: "not an address" }), /email address or a domain/);
  while (!(await deleteAccount(s.env, s.ava)).deleted);
  assert.equal(s.raw.prepare("SELECT COUNT(*) AS n FROM blocked_guests").get()!.n, 0);
});

test("an address ending in a dot is refused, so it can't get round a block", async () => {
  const s = await host();
  await s.run("block_guest", { value: "robin@example.com" });
  const no = await s.book("robin@example.com.");
  assert.deepEqual([no.status, no.error], [400, "Email looks wrong"]);
});

test("when everyone must be free, any host's block counts, for the guest and their colleagues", async () => {
  const s = await team({ RESEND_API_KEY: "re_test", EMAIL_FROM: "Booking <hi@example.com>" });
  await s.make({ mode: "collective" });
  await s.call(s.cy, "block_guest", { value: "robin@example.com", confirm: true });
  const [start] = await s.slots();
  assert.equal((await s.reserve(start, { email: "robin@example.com" })).status, 403);
  assert.equal((await s.reserve(start, { guests: ["robin@example.com", "kai@example.com"] })).status, 201);
  assert.deepEqual(s.raw.prepare("SELECT email FROM booking_guests").all().map((r) => r.email), ["kai@example.com"]);
});

test("when any free host will do, one host's block leaves the others", async () => {
  const s = await team();
  await s.make({ host_ids: ["bo", "cy"] });
  await s.call(s.cy, "block_guest", { value: "robin@example.com", confirm: true });
  const [first, second] = await s.slots();
  for (const start of [first, second]) assert.equal((await s.reserve(start, { email: "robin@example.com" })).status, 201);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM bookings WHERE user_id = 'bo'"), 2);
});

test("the refusal carries a code for the page, in every language, that doesn't say why", async () => {
  const s = await host();
  s.env.GUEST_LANGS = "de";
  await s.run("block_guest", { value: "robin@example.com" });
  const post = async (lang: string, email: string) => (await s.req("/api/book", { method: "POST", headers: { "content-type": "application/json", "accept-language": lang }, body: JSON.stringify({ handle: "ava", slug: "coach", start: 1, name: "Gia", email }) })).json() as Promise<{ error: string; code?: string }>;
  const [en, de] = [await post("en", "robin@example.com"), await post("de", "robin@example.com")];
  assert.deepEqual(en, { error: "We couldn't make this booking. Contact Ava Lee another way.", code: "contact_host" });
  assert.equal(de.code, "contact_host");
  assert.notEqual(de.error, en.error);
  assert.ok(!("code" in await post("en", "kai@example.com")));
});

test("a guest can't move a booking to a host who blocked them, and can't tell", async () => {
  const s = await team(), HOUR = 3_600_000;
  await s.make({ host_ids: ["bo", "cy"] });
  // Bo only works mornings, so an afternoon can only be Cy's.
  s.raw.exec("UPDATE availability SET end_min = 720 WHERE user_id = 'bo'");
  const morning = day(2) + 9 * HOUR, afternoon = day(2) + 14 * HOUR, night = day(2) + 22 * HOUR;
  const made = (await s.reserve(morning, { email: "robin@example.com" })).json, at = `/api/manage/${made.manage_url.split("/").pop()}`;
  const mine = async () => (await s.web(`${at}/slots?days=1&from=${new Date(day(2)).toISOString()}`)).json.slots as number[];
  const page = async () => (await s.web(at.replace("/api", "") + "/reschedule")).text.match(/meet one of [^<]+/)?.[0];
  const open = await mine();
  assert.ok(open.includes(afternoon));
  const before = await page();
  assert.ok(before);
  await s.call(s.cy, "block_guest", { value: "Example.com", confirm: true });
  assert.deepEqual(await mine(), open, "a time gone from their own page would tell");
  assert.equal(await page(), before, "a name gone from the page would tell");
  const [no, closed] = [await s.web(`${at}/reschedule`, { start: afternoon }), await s.web(`${at}/reschedule`, { start: night })];
  assert.equal(no.status, 400);
  assert.match(no.text, /That time is no longer open/);
  assert.deepEqual([no.status, no.text], [closed.status, closed.text], "the same answer as any time nobody has");
  assert.equal((await s.web(`${at}/reschedule`, { start: morning + HOUR })).status, 200, "Bo's own times still work");
  // Bo can still give it to Cy.
  assert.ok((await s.call(s.bo, "find_slots", { slug: "intro", exclude_booking: made.id, from: new Date(day(2)).toISOString(), days: 1 })).includes(new Date(afternoon).toISOString()));
  await s.call(s.bo, "reschedule_booking", { id: made.id, start: new Date(afternoon).toISOString(), confirm: true });
  assert.equal((s.raw.prepare("SELECT user_id FROM bookings").get() as any).user_id, "cy");
});
