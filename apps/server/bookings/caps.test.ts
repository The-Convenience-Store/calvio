// Most sessions of an event type in a week (Monday to Sunday) and in a calendar month, in the owner's timezone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runTool } from "../assistant/mcp.ts";
import { DAY, refused, setup } from "../test/owner.fake.ts";
import { monthStart } from "./base.ts";

async function host(limits: object) {
  const s = setup(), ava = s.owner("ava");
  await runTool(s.env, ava, "create_event_type", { slug: "coach", title: "Coaching", minutes: 30, ...limits });
  const slots = async () => ((await (await s.req(`/api/slots?handle=ava&slug=coach&from=${new Date(Date.now() + DAY).toISOString()}&days=62`)).json()) as { slots: number[] }).slots;
  let n = 0;
  const book = async (start: number, more: object = {}) => {
    const r = await s.req("/api/book", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "ava", slug: "coach", start, name: "Gia", email: `g${++n}@example.com`, ...more }) });
    return { status: r.status, ...(await r.json() as { id?: string; error?: string }) };
  };
  const week = (ms: number) => Math.floor((ms / DAY + 3) / 7), month = (ms: number) => new Date(ms).toISOString().slice(0, 7);
  const id = () => (s.raw.prepare("SELECT id FROM event_types WHERE slug = 'coach'").get() as { id: string }).id;
  return { ...s, ava, slots, book, week, month, id };
}

test("a full week shows no times and takes no booking, and the next week still does", async () => {
  const s = await host({ week_cap: 1 });
  const before = await s.slots(), first = before.find((t) => new Date(t).getUTCDay() === 1)!;
  const other = before.find((t) => s.week(t) === s.week(first) && t >= first + DAY)!;
  assert.equal((await s.book(first)).status, 201);
  const after = await s.slots();
  assert.ok(!after.some((t) => s.week(t) === s.week(first)) && after.some((t) => s.week(t) === s.week(first) + 1));
  const no = await s.book(other);
  assert.equal(no.status, 400);
  assert.match(no.error!, /That week is fully booked/);
});

test("a full month shows no times, and a booking can still move within its own month", async () => {
  const s = await host({ month_cap: 1 });
  const before = await s.slots(), next = s.month(before.at(-1)!) === s.month(before[0]) ? s.month(before[0]) : s.month(before.find((t) => s.month(t) !== s.month(before[0]))!);
  const inMonth = before.filter((t) => s.month(t) === next), done = await s.book(inMonth[0]);
  assert.equal(done.status, 201);
  assert.ok(!(await s.slots()).some((t) => s.month(t) === next));
  await runTool(s.env, s.ava, "reschedule_booking", { id: done.id, start: new Date(inMonth.at(-1)!).toISOString() });
});

test("a weekly run can't take more of a month than the month allows", async () => {
  const s = await host({ month_cap: 2, repeats: { every: [1], max: 6 } });
  const before = await s.slots(), first = before.find((t) => s.month(t) !== s.month(before[0]) && new Date(t).getUTCDate() <= 7)!;
  const starts = [0, 1, 2].map((i) => first + i * 7 * DAY);
  const no = await s.book(first, { repeat: { every_weeks: 1, starts } });
  assert.equal(no.status, 409);
  assert.match(no.error!, /That month is fully booked/);
  assert.equal((await s.book(first, { repeat: { every_weeks: 1, starts: starts.slice(0, 2) } })).status, 201);
});

test("limits are whole numbers from 0", async () => {
  const s = await host({});
  await refused(runTool(s.env, s.ava, "update_event_type", { id: s.id(), week_cap: -1 }) as Promise<unknown>, /per week/, 400);
});

test("the page is told which weeks and months are full, and not about ones with no hours or a session to join", async () => {
  const at = async (s: Awaited<ReturnType<typeof host>>, from: number, days: number) => (await (await s.req(`/api/slots?handle=ava&slug=coach&from=${new Date(from).toISOString()}&days=${days}`)).json() as { full: { weeks: string[]; months: string[] } }).full;
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10), none = { weeks: [], months: [] };
  const w = await host({ week_cap: 1 }), monday = (await w.slots()).find((t) => new Date(t).getUTCDay() === 1)!;
  assert.deepEqual(await at(w, monday, 31), none);
  // Booked on the Wednesday; the week goes by its Monday.
  assert.equal((await w.book(monday + 2 * DAY)).status, 201);
  assert.deepEqual((await at(w, monday, 31)).weeks, [day(monday)]);
  assert.deepEqual(await at(w, monday + 7 * DAY, 20), none);
  w.raw.exec("DELETE FROM availability");
  assert.deepEqual((await at(w, monday, 31)).weeks, [day(monday)]);

  const m = await host({ month_cap: 1 }), first = (await m.slots())[0];
  assert.equal((await m.book(first)).status, 201);
  assert.deepEqual(await at(m, first - DAY / 2, 2), { weeks: [], months: [m.month(first)] });

  const g = await host({ week_cap: 1, seats: 2 });
  assert.equal((await g.book(monday)).status, 201);
  assert.deepEqual(await at(g, monday - DAY, 9), none);
  assert.equal((await g.book(monday)).status, 201);
  assert.deepEqual((await at(g, monday - DAY, 9)).weeks, [day(monday)]);

  // The session to join is after the dates asked, as when a week runs into the next month.
  const later = await host({ week_cap: 1, seats: 2 });
  assert.equal((await later.book(monday + 2 * DAY)).status, 201);
  assert.deepEqual(await at(later, monday, 1), none);
});

test("a day's limit follows the owner's day, not UTC's", async () => {
  const s = setup(), ava = s.owner("ava");
  s.raw.prepare("UPDATE users SET timezone = 'Asia/Tokyo' WHERE id = 'ava'").run();
  await runTool(s.env, s.raw.prepare("SELECT * FROM users WHERE id = 'ava'").get() as any, "create_event_type", { slug: "coach", title: "Coaching", minutes: 30, daily_cap: 1 });
  const midnight = (Math.floor(Date.now() / DAY) + 3) * DAY;
  const book = async (hours: number) => (await s.req("/api/book", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "ava", slug: "coach", start: midnight + hours * 3_600_000, name: "Gia", email: `g${hours}@example.com` }) })).status;
  // 14:00 and 16:00 UTC are one day in UTC and two in Tokyo. 16:00 and 02:00 the next day are two in UTC and one there.
  assert.deepEqual([await book(14), await book(16), await book(26)], [201, 201, 400]);
});

test("the plan's month starts at the owner's midnight, not UTC's", () => {
  // 31 January 16:00 UTC is already 1 February in Tokyo.
  assert.equal(monthStart("Asia/Tokyo", Date.UTC(2027, 0, 31, 16)), Date.UTC(2027, 0, 31, 15));
});
