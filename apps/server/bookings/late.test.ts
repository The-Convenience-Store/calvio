// The checks inside the write itself: another booking lands after the time was looked at and right before it's saved, every time.
// Requests sent together in safety.test.ts seldom get that far, as the first look turns the loser away.
import { test } from "node:test";
import assert from "node:assert/strict";
import { day, setup } from "../test/team.fake.ts";

const H = 3_600_000, WEEK = 7 * 86_400_000, OK = { confirm: true };
const at = (hour: number, d = 2) => day(d) + hour * H;
/** Words found only in the statement that saves it. */
const WRITE = { single: "INSERT INTO bookings", poll: "json_extract(j.value, '$.hash')", move: "UPDATE bookings SET start_utc", repeat: "INSERT INTO bookings" };

async function host(type: Record<string, unknown> = {}) {
  const s = await setup(), add = (slug: string, a = {}, who = s.ava) => s.call(who, "create_event_type", { slug, title: slug, minutes: 60, ...a });
  const et = await add("chat", type), quick = await add("quick"), wide = await add("wide", { buffer_before: 30, buffer_after: 30 }), bos = await add("solo", {}, s.bo);
  let n = 0;
  const rival = (start: number, o: { type?: string; status?: string; user?: string } = {}) => s.raw.prepare("INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, answers, manage_hash, created_at, status) VALUES (?, ?, ?, ?, ?, 'R', 'r@example.com', '[]', ?, 0, ?)")
    .run("rival" + ++n, o.type ?? quick.id, o.user ?? "ava", start, start + H, "h" + n, o.status ?? "confirmed");
  let done = 0;
  /** Runs go once, right as the write is prepared. */
  const justBefore = (what: keyof typeof WRITE, go: () => unknown) => { const { prepare } = s.env.DB; s.env.DB.prepare = (sql: string) => { if (sql.includes(WRITE[what])) { s.env.DB.prepare = prepare; done++; go(); } return prepare(sql); }; };
  const book = (start: number, more: object = {}) => s.web("/api/book", { handle: "ava", slug: "chat", start, name: "G", email: `g${++n}@example.com`, ...more });
  const move = (r: any, start: number) => s.web("/api" + new URL(r.json.manage_url).pathname + "/reschedule", { start });
  const poll = async (hour: number) => {
    const p = await s.call(s.ava, "create_poll", { event_type_id: et.id, times: [hour, hour + 3].map((h) => new Date(at(h)).toISOString()) });
    for (const name of ["ann", "ben"]) assert.equal((await s.web("/api/poll/" + p.url.split("/poll/")[1], { name, email: name + "@example.com", timezone: "UTC", choices: Object.fromEntries(p.options.map((o: any) => [o.id, "yes"])) })).status, 201);
    return () => s.call(s.ava, "confirm_poll", { id: p.id, option_id: p.options[0].id, ...OK });
  };
  const ours = () => s.n("SELECT COUNT(*) AS n FROM bookings WHERE id NOT LIKE 'rival%' AND status IN ('confirmed', 'pending')");
  const startOf = (r: any) => (s.raw.prepare("SELECT start_utc, status FROM bookings WHERE id = ?").get(r.json.id) as any);
  return { ...s, et, quick, wide, bos, rival, justBefore, book, move, poll, ours, startOf, hit: () => assert.equal(done, 1, "the write was reached") };
}
type S = Awaited<ReturnType<typeof host>>;
/** Rivals that must stop a meeting from start to start + 1 hour. */
const RIVALS: [string, object, (s: S, start: number) => unknown][] = [
  ["the same time", {}, (s, t) => s.rival(t)],
  ["a request for that time", {}, (s, t) => s.rival(t, { status: "pending" })],
  ["a meeting right after with its own buffer before", {}, (s, t) => s.rival(t + H, { type: s.wide.id })],
  ["a meeting right after, inside this one's buffer", { buffer_after: 30 }, (s, t) => s.rival(t + H)],
  ["a daily cap filled at that moment", { daily_cap: 1 }, (s, t) => s.rival(t + 3 * H, { type: s.et.id })],
  ["a daily cap filled by a waiting request", { daily_cap: 1 }, (s, t) => s.rival(t + 3 * H, { type: s.et.id, status: "pending" })],
];
for (const [name, type, land] of RIVALS) {
  test("single: " + name, async () => {
    const s = await host(type);
    s.justBefore("single", () => land(s, at(10)));
    const r = await s.book(at(10)); s.hit(); assert.ok(r.status >= 400 && r.status < 500, r.text); assert.equal(s.ours(), 0);
  });
  test("poll: " + name, async () => {
    const s = await host(type), confirm = await s.poll(10);
    s.justBefore("poll", () => land(s, at(10)));
    await assert.rejects(confirm()); s.hit(); assert.equal(s.ours(), 0);
  });
  test("move: " + name, async () => {
    const s = await host(type), b = await s.book(at(10, 3)); assert.equal(b.status, 201, b.text);
    s.justBefore("move", () => land(s, at(10)));
    const r = await s.move(b, at(10)); s.hit(); assert.ok(r.status >= 400 && r.status < 500, r.text); assert.equal(s.startOf(b).start_utc, at(10, 3));
  });
  test("repeat: " + name + ", on the second date", async () => {
    const s = await host({ ...type, repeats: { every: [1], max: 4 } }), starts = [0, 1, 2].map((i) => at(10) + i * WEEK);
    s.justBefore("repeat", () => land(s, starts[1]));
    const r = await s.book(starts[0], { repeat: { every_weeks: 1, starts } }); s.hit(); assert.equal(r.status, 409, r.text); assert.equal(s.ours(), 0, "none of the dates");
  });
}
test("single: the last place in a group goes at that moment", async () => {
  const s = await host({ seats: 2 });
  assert.equal((await s.book(at(10))).status, 201);
  s.justBefore("single", () => s.rival(at(10), { type: s.et.id }));
  const r = await s.book(at(10)); s.hit(); assert.ok(r.status >= 400 && r.status < 500, r.text); assert.equal(s.ours(), 1);
});
test("poll: more people than places left", async () => {
  const s = await host({ seats: 3 }), confirm = await s.poll(10);
  s.justBefore("poll", () => { s.rival(at(10), { type: s.et.id }); s.rival(at(10), { type: s.et.id }); });
  await assert.rejects(confirm()); s.hit(); assert.equal(s.ours(), 0);
});
test("move: a booking cancelled at that moment stays cancelled", async () => {
  const s = await host(), b = await s.book(at(10, 3));
  s.justBefore("move", () => s.raw.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(b.json.id));
  const r = await s.move(b, at(10)); s.hit(); assert.ok(r.status >= 400 && r.status < 500, r.text); assert.deepEqual({ ...s.startOf(b) }, { start_utc: at(10, 3), status: "cancelled" });
});
test("move: with everyone, one of the others is booked at that moment", async () => {
  const s = await host(); await s.make({ mode: "collective" });
  const b = await s.reserve(at(10, 3)); assert.equal(b.status, 201, b.text);
  s.justBefore("move", () => s.rival(at(10), { type: s.bos.id, user: "bo" }));
  const r = await s.move(b, at(10)); s.hit(); assert.ok(r.status >= 400 && r.status < 500, r.text); assert.equal(s.startOf(b).start_utc, at(10, 3));
});
test("a time outside the opening hours is refused, also for a move and one date of a repeat", async () => {
  const s = await host({ repeats: { every: [1], max: 4 } }), b = await s.book(at(10, 3)); assert.equal(b.status, 201, b.text);
  // Open 9 to 17: an hour from 8:30 starts too early, and one from 16:30 ends too late.
  for (const start of [at(8.5), at(16.5), at(20)]) {
    for (const r of [await s.book(start), await s.move(b, start)]) assert.ok(r.status >= 400 && r.status < 500, r.text);
  }
  s.raw.prepare("DELETE FROM availability WHERE user_id = 'ava' AND weekday = ?").run(new Date(at(10)).getUTCDay());
  const off = await s.book(at(10)); assert.ok(off.status >= 400 && off.status < 500, off.text);
  const starts = [0, 1].map((i) => at(20, 3) + i * WEEK), run = await s.book(starts[0], { repeat: { every_weeks: 1, starts } });
  assert.ok(run.status >= 400 && run.status < 500, run.text);
  assert.equal(s.ours(), 1); assert.equal(s.startOf(b).start_utc, at(10, 3));
});
