// One set of form answers goes into one booking, or one run, however many are sent at once.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setup, DAY, HOUR } from "../test/owner.fake.ts";

async function form() {
  const s = setup({ APP_NAME: "booking", LINK_KEY: "link-key", origin: "https://book.test" }), u = s.owner("ava");
  const et = await s.call(u, "create_event_type", { slug: "a", title: "Intro", minutes: 30 });
  await s.call(u, "update_event_type", { id: et.id, repeats: { every: [1], max: 4 } });
  await s.call(u, "create_form", { slug: "start", title: "Tell us", confirm: true, fields: [{ id: "q_size", kind: "number", label: "Team size", required: true, min: 1 }], rules: [], fallback: { kind: "event", event_type_id: et.id } });
  let ip = 0;
  const post = (path: string, body: unknown) => s.req(path, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "10.1.1." + ++ip }, body: JSON.stringify(body) });
  const url = ((await (await post("/api/form", { handle: "ava", slug: "start", answers: { q_size: "80" } })).json()) as any).url;
  const r = new URL(url, "https://book.test").searchParams.get("r");
  assert.match(String(r), /^fr_/);
  const at = (d: number) => Math.floor(Date.now() / DAY) * DAY + d * DAY + 10 * HOUR;
  const send = (name: string, d: number, more: object = {}) => post("/api/book", { handle: "ava", slug: "a", start: at(d), name, email: name + "@acme.example", form_response: r, ...more });
  // The bookings carrying the answers, and the one the answer row points to.
  const carrying = () => (s.raw.prepare("SELECT id FROM bookings WHERE answers LIKE '%Team size%' ORDER BY start_utc").all() as any[]).map((b) => b.id);
  const linked = () => (s.raw.prepare("SELECT booking_id AS b FROM form_responses").get() as any).b;
  // The booking the answers point to, with the rest of its run if it has one.
  const winner = () => (s.raw.prepare("SELECT b.id FROM bookings b JOIN bookings l ON l.id = ? WHERE b.id = l.id OR b.series_id = l.series_id ORDER BY b.start_utc").all(linked()) as any[]).map((b) => b.id);
  return { send, at, carrying, linked, winner, count: () => (s.raw.prepare("SELECT COUNT(*) AS n FROM bookings").get() as any).n };
}

test("two bookings sent at once: the form's answers go into one, and both are made", async () => {
  const f = await form();
  const both = await Promise.all([f.send("gia", 2), f.send("hal", 3)]);
  assert.deepEqual(both.map((x) => x.status), [201, 201]);
  assert.equal(f.count(), 2);
  assert.deepEqual(f.carrying(), [f.linked()]);
});

test("a booking and a run sent at once: the answers go into one of them", async () => {
  const f = await form();
  const run = { repeat: { every_weeks: 1, starts: [f.at(4), f.at(11)] } };
  const both = await Promise.all([f.send("gia", 2), f.send("hal", 4, run)]);
  assert.deepEqual(both.map((x) => x.status), [201, 201], await both[1].clone().text());
  assert.equal(f.count(), 3);
  // Either of the two may get there first. A run carries them on every meeting, and nothing outside the winner has them.
  assert.deepEqual(f.carrying(), f.winner());
});

test("a booking that fails leaves the answers for the next one", async () => {
  const f = await form();
  assert.equal((await f.send("gia", -1)).status === 201, false);
  assert.equal((await f.send("gia", 2)).status, 201);
  assert.deepEqual(f.carrying(), [f.linked()]);
});
