// A host's limit on how often a guest moves one booking.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runTool } from "../assistant/mcp.ts";
import { DAY, refused, setup } from "../test/owner.fake.ts";

async function host(more: object = { max_moves: 1 }) {
  const s = setup(), ava = s.owner("ava");
  const run = (tool: string, args: Record<string, unknown> = {}) => runTool(s.env, ava, tool, args) as Promise<any>;
  await run("create_event_type", { slug: "coach", title: "Coaching", minutes: 30, ...more });
  const post = async (path: string, body: object) => { const r = await s.req(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { ...(await r.json() as any), status: r.status }; };
  const times = ((await (await s.req(`/api/slots?handle=ava&slug=coach&from=${new Date(Date.now() + DAY).toISOString()}&days=21`)).json()) as { slots: number[] }).slots;
  const made = await post("/api/book", { handle: "ava", slug: "coach", start: times[0], name: "Gia", email: "gia@example.com" });
  const id = made.id as string, token = String(made.manage_url).split("/").pop()!;
  const move = (n: number) => post(`/api/manage/${token}/reschedule`, { start: times[n] });
  const left = () => (s.raw.prepare("SELECT moves_left FROM bookings WHERE id = ?").get(id) as { moves_left: number | null }).moves_left;
  return { ...s, run, post, times, id, token, move, left };
}

test("with no limit a guest can keep moving", async () => {
  const s = await host({});
  for (const n of [5, 10, 15]) assert.equal((await s.move(n)).status, 200);
  assert.equal(s.left(), null);
});

test("a guest's moves are counted, then every way of moving is closed and cancelling isn't", async () => {
  const s = await host({ max_moves: 2 });
  assert.equal((await s.move(5)).status, 200);
  assert.equal((await s.move(10)).status, 200);
  assert.equal(s.left(), 0);
  const no = await s.move(15);
  assert.equal(no.status, 409);
  assert.match(no.error, /as often as you can\. To move it again, write to Ava Lee at ava@example\.com\. You can still cancel\./);
  assert.equal((await s.req(`/api/manage/${s.token}/slots`)).status, 409);
  assert.equal((await s.req(`/manage/${s.token}/reschedule`, { redirect: "manual" })).status, 303);
  const page = await (await s.req(`/manage/${s.token}`)).text();
  assert.match(page, /moved this booking as often as you can/);
  assert.ok(!page.includes(`/${s.token}/reschedule"`) && page.includes('id="cancelOpen"'));
  assert.equal((await s.post(`/api/manage/${s.token}/cancel`, {})).status, 200);
});

test("the host's own moves don't count, even once the guest has none left", async () => {
  const s = await host();
  await s.run("reschedule_booking", { id: s.id, start: new Date(s.times[5]).toISOString() });
  assert.equal(s.left(), 1);
  assert.equal((await s.move(10)).status, 200);
  await s.run("reschedule_booking", { id: s.id, start: new Date(s.times[15]).toISOString() });
  assert.equal(s.left(), 0);
});

test("two moves sent at once can't both be the last one", async () => {
  const s = await host();
  const got = await Promise.all([s.move(5), s.move(10)]);
  assert.deepEqual(got.map((r) => r.status).sort(), [200, 409]);
  assert.equal(s.left(), 0);
});

test("a changed limit leaves bookings already made, and only 1 to 10 is taken", async () => {
  const s = await host({});
  const { id } = s.raw.prepare("SELECT id FROM event_types WHERE slug = 'coach'").get() as { id: string };
  await s.run("update_event_type", { id, max_moves: 1 });
  assert.equal(s.left(), null);
  for (const bad of [0, 11, 1.5]) await refused(s.run("update_event_type", { id, max_moves: bad }), /1 to 10/, 400);
});
