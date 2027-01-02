import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { insights } from "./insights.ts";
import { runTool } from "../assistant/mcp.ts";
import { zonedToUtc } from "../slots/slots.ts";

/** Enough of D1 for reads, keeping each statement so its query plan can be checked. */
function setup() {
  const raw = new DatabaseSync(":memory:"), dir = join(import.meta.dirname, "../migrations"), ran: [string, any[]][] = [];
  for (const f of readdirSync(dir).sort()) raw.exec(readFileSync(join(dir, f), "utf8"));
  const stmt = (sql: string, args: any[] = []): any => ({ bind: (...a: any[]) => stmt(sql, a), all: async () => { ran.push([sql, args]); return { results: raw.prepare(sql).all(...args) }; } });
  const insert = (table: string, row: Record<string, any>) => raw.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => "?")})`).run(...Object.values(row));
  const user = (id: string, timezone = "UTC") => { insert("users", { id, handle: id, name: id, email: id + "@example.com", timezone }); return { id, timezone } as any; };
  const type = (id: string, user_id: string, active = 1) => insert("event_types", { id, user_id, slug: id, title: "T " + id, minutes: 30, active });
  let n = 0;
  const book = (user_id: string, event_type_id: string, start: number, status = "confirmed", cancelled_by: string | null = null, no_show_at: number | null = null) =>
    insert("bookings", { id: "b" + ++n, event_type_id, user_id, start_utc: start, end_utc: start + 1_800_000, guest_name: "Marker Guest", guest_email: "marker@example.com", status, cancelled_by, no_show_at, created_at: 0 });
  return { raw, ran, user, type, book, db: { prepare: (sql: string) => stmt(sql) } as any };
}
const JAN = { from: "2027-01-01", to: "2027-01-31" };
const at = (d: number, h = 10, m = 0) => Date.UTC(2027, 0, d, h, m);

const none = { total: 0, picked_time: 0, booked: 0, no_free_time: 0 };

test("every status lands in the right number, and only this owner's bookings count", async () => {
  const s = setup(), ava = s.user("ava"), bob = s.user("bob");
  s.type("intro", "ava"); s.type("group", "ava"); s.type("unused", "ava"); s.type("old", "ava", 0); s.type("older", "ava", 0); s.type("bobs", "bob");
  s.book("ava", "intro", at(5)); s.book("ava", "intro", at(12)); s.book("ava", "intro", at(6, 15, 45));
  s.book("ava", "intro", at(7), "cancelled", "owner"); s.book("ava", "intro", at(7), "cancelled", "guest"); s.book("ava", "old", at(8), "cancelled", "guest"); s.book("ava", "intro", at(9), "cancelled"); s.book("ava", "group", at(14), "cancelled", "unconfirmed");
  for (const [st, by] of [["declined", "owner"], ["pending", null]] as const) s.book("ava", "intro", at(10), st, by);
  for (let i = 0; i < 4; i++) s.book("ava", "group", at(13));
  s.book("bob", "bobs", at(5)); s.book("ava", "intro", at(31, 23, 59)); s.book("ava", "intro", at(32, 0)); s.book("ava", "intro", at(0, 23, 59));
  const r = await insights(s.db, ava, JAN, at(32));
  assert.deepEqual(r, {
    ...JAN, timezone: "UTC", bookings: 13, cancelled: { total: 5, by_you: 1, by_guests: 2, unconfirmed: 1 }, declined: 1, no_shows: { total: 0, meetings_over: 8, percent: 0 },
    popular_times: [{ weekday: 3, hour: 10, meetings: 4 }, { weekday: 2, hour: 10, meetings: 2 }, { weekday: 0, hour: 23, meetings: 1 }, { weekday: 3, hour: 15, meetings: 1 }],
    visits: { ...none, sources: [], stopped_days: [] },
    event_types: [{ id: "intro", title: "T intro", deleted: false, bookings: 7, cancelled: 3, no_shows: 0, visits: none }, { id: "group", title: "T group", deleted: false, bookings: 5, cancelled: 1, no_shows: 0, visits: none },
      { id: "old", title: "T old", deleted: true, bookings: 1, cancelled: 1, no_shows: 0, visits: none }, { id: "unused", title: "T unused", deleted: false, bookings: 0, cancelled: 0, no_shows: 0, visits: none }],
  });
  const one = await insights(s.db, ava, { ...JAN, event_type_id: "group" });
  assert.deepEqual([one.bookings, one.cancelled.total, one.event_types.length, one.popular_times], [5, 1, 1, [{ weekday: 3, hour: 10, meetings: 4 }]]);
  assert.equal((await insights(s.db, bob, JAN)).bookings, 1);
  for (const id of ["bobs", "nope", ""]) await assert.rejects(insights(s.db, ava, { ...JAN, event_type_id: id }), (e: any) => e.status === 404);
  assert.doesNotMatch(JSON.stringify(await runTool({ DB: s.db } as any, ava, "get_insights", JAN)), /marker/i);
});

test("no-shows count confirmed meetings that are over, with a percentage from 5 up", async () => {
  const s = setup(), ava = s.user("ava"), bob = s.user("bob"), now = at(20, 10, 30);
  s.type("intro", "ava"); s.type("group", "ava"); s.type("bobs", "bob");
  const get = async (a: object = {}) => { const r = await insights(s.db, ava, { ...JAN, ...a }, now); return [r.no_shows, r.event_types.map((t) => [t.id, t.no_shows])]; };
  for (let i = 0; i < 4; i++) s.book("ava", "group", at(13), "confirmed", null, i < 2 ? now : null); // one group session, two guests missing
  s.book("ava", "intro", at(20, 10, 1)); // still going on
  s.book("ava", "intro", at(25)); // still to come
  s.book("ava", "intro", at(6), "cancelled", "guest", now);
  s.book("bob", "bobs", at(5), "confirmed", null, now);
  assert.deepEqual(await get(), [{ total: 2, meetings_over: 4, percent: null }, [["group", 2], ["intro", 0]]]);
  s.book("ava", "intro", at(20, 10, 0), "confirmed", null, now); // ends this very moment
  assert.deepEqual(await get(), [{ total: 3, meetings_over: 5, percent: 60 }, [["group", 2], ["intro", 1]]]);
  s.book("ava", "intro", at(7));
  assert.deepEqual((await get())[0], { total: 3, meetings_over: 6, percent: 50 });
  assert.deepEqual(await get({ event_type_id: "intro" }), [{ total: 1, meetings_over: 2, percent: null }, [["intro", 1]]]);
});

test("days and hours follow the owner's timezone, clock changes included", async () => {
  for (const [tz, wall, day, popular] of [
    ["Asia/Kolkata", Date.UTC(2027, 0, 31, 23, 30), "2027-01-31", { weekday: 0, hour: 23 }],
    ["America/New_York", Date.UTC(2027, 0, 31, 23, 30), "2027-01-31", { weekday: 0, hour: 23 }],
    ["Asia/Kathmandu", Date.UTC(2027, 0, 31, 0, 0), "2027-01-31", { weekday: 0, hour: 0 }], // 45 minutes off the hour
  ] as const) {
    const s = setup(), u = s.user("u", tz); s.type("e", "u"); s.book("u", "e", zonedToUtc(wall, tz));
    const r = await insights(s.db, u, { from: day, to: day });
    assert.deepEqual(r.popular_times, [{ ...popular, meetings: 1 }], tz);
    assert.equal((await insights(s.db, u, { from: "2027-02-01", to: "2027-02-02" })).bookings, 0, tz);
  }
  // Clocks go forward on Sunday March 14 and back on Sunday November 7, 2027. Nine in the morning stays nine.
  const s = setup(), u = s.user("u", "America/New_York"); s.type("e", "u");
  for (const [m, d] of [[2, 13], [2, 14], [2, 15], [10, 6], [10, 7], [10, 8]]) s.book("u", "e", zonedToUtc(Date.UTC(2027, m, d, 9), "America/New_York"));
  s.book("u", "e", Date.UTC(2027, 2, 14, 6, 30)); s.book("u", "e", Date.UTC(2027, 2, 14, 7, 30)); // 1:30, then 3:30
  const times = (await insights(s.db, u, { from: "2027-03-01", to: "2027-11-30" })).popular_times;
  assert.deepEqual(times, [{ weekday: 0, hour: 9, meetings: 2 }, { weekday: 1, hour: 9, meetings: 2 }, { weekday: 6, hour: 9, meetings: 2 }, { weekday: 0, hour: 1, meetings: 1 }, { weekday: 0, hour: 3, meetings: 1 }]);
});

test("the last 30 days is the default, and bad ranges are refused", async () => {
  const s = setup(), u = s.user("u", "Asia/Kolkata"), now = Date.UTC(2027, 0, 30, 20); // already the 31st in Kolkata
  const range = async (a: object) => { const r = await insights(s.db, u, a, now); return [r.from, r.to]; };
  assert.deepEqual(await range({}), ["2027-01-02", "2027-01-31"]);
  assert.deepEqual(await range({ from: "2027-01-20" }), ["2027-01-20", "2027-01-31"]);
  assert.deepEqual(await range({ from: "2027-03-01" }), ["2027-03-01", "2027-03-01"]);
  assert.deepEqual(await range({ from: "2027-01-01", to: "2028-01-01" }), ["2027-01-01", "2028-01-01"], "366 days");
  await assert.rejects(range({ from: "2027-01-01", to: "2028-01-02" }), /366 days/);
  await assert.rejects(range({ from: "2027-01-02", to: "2027-01-01" }), /on or before/);
  for (const from of ["2027-02-30", "2027-13-01", "1/2/2027", "", 20270101, {}]) await assert.rejects(range({ from, to: "2027-03-01" }), /Dates look like/, String(from));
});

test("a busy year is counted quickly, from this owner's rows only", async () => {
  const s = setup(), u = s.user("u", "Europe/London"); s.type("e", "u");
  s.raw.exec("BEGIN");
  for (let i = 0; i < 36_000; i++) s.book("u", "e", Date.UTC(2027, 0, 1) + (i % 35_000) * 900_000);
  s.raw.exec("COMMIT; ANALYZE");
  const began = performance.now(), r = await insights(s.db, u, { from: "2027-01-01", to: "2027-12-31" });
  assert.equal(r.bookings, 36_000);
  assert.equal(r.popular_times.reduce((t, x) => t + x.meetings, 0), 36_000);
  assert.ok(performance.now() - began < 2000);
  const counts = s.ran.filter(([sql]) => sql.includes("FROM bookings"));
  assert.equal(counts.length, 2);
  for (const [sql, args] of counts)
    assert.match((s.raw.prepare("EXPLAIN QUERY PLAN " + sql).all(...args) as any[]).map((p) => p.detail).join(), /SEARCH bookings USING INDEX bookings_user_time \(user_id=\? AND start_utc>\? AND start_utc<\?\)/);
});

test("event types with as many bookings are in the order of their names, accents and capitals included", async () => {
  const s = setup(), ava = s.user("ava");
  for (const name of ["Zoo", "éclair", "apple", "Fun"]) s.type(name, "ava");
  assert.deepEqual((await insights(s.db, ava, JAN)).event_types.map((t) => t.title), ["T apple", "T éclair", "T Fun", "T Zoo"]);
});

test("a timezone nobody knows counts as UTC, and is refused only when there are hours to work out", async () => {
  const s = setup(), ava = s.user("ava", "Nope/Nowhere"); s.type("intro", "ava");
  s.book("ava", "intro", at(5), "declined", "owner");
  assert.deepEqual([(await insights(s.db, ava, JAN)).declined, (await insights(s.db, ava, {}, at(31, 23))).to], [1, "2027-01-31"]);
  await assert.rejects(insights(s.db, ava, { from: "5 January" }), /Dates look like/);
  s.book("ava", "intro", at(6));
  await assert.rejects(insights(s.db, ava, JAN), RangeError);
});
