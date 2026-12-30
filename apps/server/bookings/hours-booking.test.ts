import { test } from "node:test";
import assert from "node:assert/strict";
import { day, refused, setup } from "../test/team.fake.ts";
import { addHours, datesInAll, listHours } from "../events/hours.ts";
import { book, bookOnce, createOnceLink, rescheduleBooking, createEventType, getAvailability, listDateOverrides, openSlots, removeDateOverride, setAvailability, setDateOverride, sharedFields, typeById, updateEventType, type Calendar, type EventType, type User } from "./booking.ts";
import { bookRun } from "./series.ts";
import { NEEDS_OK, runTool } from "../assistant/mcp.ts";
import { teamSlots } from "../teams/team-events.ts";

const H = 3_600_000, M = 60_000, DAY = 86_400_000;
const quiet = { busy: async () => [], createEvent: async () => null, moveEvent: async () => {}, deleteEvent: async () => {} } as unknown as Calendar;
const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
const iso = (ms: number) => new Date(ms).toISOString();
const at = (d: number, h: number, m = 0) => day(d) + h * H + m * M;
const dateOf = (d: number) => new Date(day(d)).toISOString().slice(0, 10);
const allDays = (startMin: number, endMin: number) => Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMin, endMin }));
type S = Awaited<ReturnType<typeof setup>>;

async function secondSet(s: S, user: User, name: string, windows = allDays(600, 720)) {
  const { id } = await addHours(s.env.DB, user, { name });
  await setAvailability(s.env.DB, user, { hours_id: id, windows });
  return id;
}
const type = async (s: S, id: string) => (await typeById(s.env.DB, id)) as EventType;
function addBooking(s: S, id: string, etId: string, start: number) {
  s.raw.prepare("INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, answers, manage_hash, created_at, status) VALUES (?, ?, 'ava', ?, ?, 'G', 'g@example.com', '[]', ?, 0, 'confirmed')")
    .run(id, etId, start, start + 30 * M, id);
}

test("changing one set leaves the others alone and a stranger's set is refused", async () => {
  const s = await setup(), db = s.env.DB;
  const { id: second } = await addHours(db, s.ava, { name: "Evenings" });
  const firstRows = () => (s.raw.prepare("SELECT weekday, start_min, end_min FROM availability WHERE user_id = 'ava' AND set_id IS NULL ORDER BY weekday, start_min").all() as any[]).map((r) => [r.weekday, r.start_min, r.end_min]);
  const secondRows = () => (s.raw.prepare("SELECT weekday, start_min, end_min FROM availability WHERE user_id = 'ava' AND set_id = ? ORDER BY weekday, start_min").all(second) as any[]).map((r) => [r.weekday, r.start_min, r.end_min]);
  const firstBefore = firstRows();
  await setAvailability(db, s.ava, { hours_id: second, windows: [{ weekday: 1, startMin: 600, endMin: 660 }] });
  assert.deepEqual(firstRows(), firstBefore);
  assert.deepEqual(secondRows(), [[1, 600, 660]]);
  const secondBefore = secondRows();
  await setAvailability(db, s.ava, { hours_id: "first", windows: [{ weekday: 2, startMin: 540, endMin: 600 }] });
  assert.deepEqual(secondRows(), secondBefore);
  assert.deepEqual(firstRows(), [[2, 540, 600]]);
  const windows = async (arg?: unknown) => (await getAvailability(db, s.ava, arg)).windows.map((w) => [w.weekday, w.startMin, w.endMin]);
  assert.deepEqual(await windows(second), [[1, 600, 660]]);
  assert.deepEqual(await windows(), [[2, 540, 600]]);

  const date = dateOf(5);
  const overrideRows = () => (s.raw.prepare("SELECT set_id, start_min, end_min FROM date_overrides WHERE user_id = 'ava' AND date = ?").all(date) as any[]).map((r) => [r.set_id, r.start_min, r.end_min]);
  await setDateOverride(db, s.ava, { date, hours_id: second, windows: [{ startMin: 720, endMin: 780 }] });
  assert.deepEqual(overrideRows(), [[second, 720, 780]]);
  await setDateOverride(db, s.ava, { date, windows: [{ startMin: 840, endMin: 900 }] });
  const both = overrideRows();
  assert.equal(both.length, 2);
  assert.deepEqual(both.find((r) => r[0] === null), [null, 840, 900]);
  assert.deepEqual(both.find((r) => r[0] === second), [second, 720, 780]);

  const bos = (await addHours(db, s.bo, { name: "Bo's" })).id;
  const snapshot = () => JSON.stringify([s.raw.prepare("SELECT * FROM availability WHERE user_id = 'ava' ORDER BY set_id, weekday, start_min").all(), s.raw.prepare("SELECT * FROM date_overrides WHERE user_id = 'ava' ORDER BY set_id, date").all()]);
  const beforeBad = snapshot();
  for (const go of [
    getAvailability(db, s.ava, bos),
    setAvailability(db, s.ava, { hours_id: bos, windows: [] }),
    listDateOverrides(db, s.ava, bos),
    setDateOverride(db, s.ava, { hours_id: bos, date, windows: [] }),
    removeDateOverride(db, s.ava, date, bos),
  ]) await refused(go, /No such hours/, 404);
  assert.equal(snapshot(), beforeBad);
});

test("openSlots follows the event type's set and start step, and teams use first sets", async () => {
  const s = await setup(), db = s.env.DB;
  const second = await secondSet(s, s.ava, "Mornings");
  const call = await createEventType(db, s.ava, { slug: "call", title: "Call", minutes: 60, hours_id: second, start_every: 15 });
  const open = await openSlots(db, quiet, s.ava, await type(s, call.id), day(2), 1);
  assert.deepEqual(open.slots.map(hhmm), ["10:00", "10:15", "10:30", "10:45", "11:00"]);

  const first = await createEventType(db, s.ava, { slug: "first", title: "First", minutes: 60 });
  const firstOpen = await openSlots(db, quiet, s.ava, await type(s, first.id), day(2), 1);
  assert.deepEqual(firstOpen.slots.map(hhmm).slice(0, 2), ["09:00", "10:00"]);
  assert.ok(!firstOpen.slots.map(hhmm).includes("10:15"));

  const team = (await s.make({ slug: "team", title: "Team", minutes: 60, start_every: 15 })).id;
  s.raw.prepare("UPDATE event_types SET hours_id = ? WHERE id = ?").run(second, team);
  const teamOpen = await openSlots(db, quiet, s.ava, await type(s, team), day(2), 1);
  assert.deepEqual(teamOpen.slots.map(hhmm).slice(0, 3), ["09:00", "09:15", "09:30"]);
});

test("booking 10:00 and 10:15 at once on a 15 minute step leaves exactly one", async () => {
  const s = await setup(), db = s.env.DB;
  const second = await secondSet(s, s.ava, "Mornings");
  const call = await createEventType(db, s.ava, { slug: "call", title: "Call", minutes: 60, hours_id: second, start_every: 15 });
  const et = await type(s, call.id);
  const results = await Promise.allSettled([
    book(db, quiet, s.ava, et, { start: at(2, 10), name: "One", email: "one@example.com" }, "link-key", true),
    book(db, quiet, s.ava, et, { start: at(2, 10, 15), name: "Two", email: "two@example.com" }, "link-key", true),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.filter((r) => r.status === "rejected").length, 1);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM bookings WHERE user_id = 'ava'"), 1);
});

test("a repeating booking, a waitlist and a poll time use the second set and 15 minute step", async () => {
  const s = await setup(), db = s.env.DB;
  const second = await secondSet(s, s.ava, "Mornings");
  const run = await createEventType(db, s.ava, { slug: "run", title: "Run", minutes: 60, hours_id: second, start_every: 15, repeats: { every: [1], max: 4 } });
  const et = await type(s, run.id);
  const start = at(2, 10, 15), next = start + 7 * DAY;
  const booked = await bookRun(s.env, s.ava, et, { start, name: "Guest", email: "guest@example.com", repeat: { every_weeks: 1, starts: [start, next] } }, { every: [1], max: 4 }, false);
  assert.deepEqual(booked.bookings.map((b) => hhmm(b.start)), ["10:15", "10:15"]);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM bookings WHERE user_id = 'ava'"), 2);

  const wait = await createEventType(db, s.ava, { slug: "wait", title: "Wait", minutes: 60, hours_id: second, start_every: 15, waitlist: true });
  const waitEt = await type(s, wait.id);
  assert.equal(waitEt.waitlist, 1);
  assert.deepEqual((await openSlots(db, quiet, s.ava, waitEt, day(3), 1)).slots.map(hhmm), ["10:00", "10:15", "10:30", "10:45", "11:00"]);

  const poll = await createEventType(db, s.ava, { slug: "poll", title: "Poll", minutes: 60, hours_id: second, start_every: 15 });
  const made = await s.call(s.ava, "create_poll", { event_type_id: poll.id, times: [iso(at(3, 10, 15)), iso(at(4, 10, 15)), iso(at(5, 10, 15))] });
  assert.ok(made);
});

test("round robin and collective team slots use each host's first set with a 15 minute step", async () => {
  const s = await setup(), db = s.env.DB;
  const sets = new Map<string, string>();
  for (const [key, u, name] of [["ava", s.ava, "Ava 2"], ["bo", s.bo, "Bo 2"], ["cy", s.cy, "Cy 2"]] as const) sets.set(key, await secondSet(s, u, name));
  const rr = (await s.make({ slug: "rr", title: "RR", minutes: 60, start_every: 15, mode: "round_robin" })).id;
  const cc = (await s.make({ slug: "cc", title: "CC", minutes: 60, start_every: 15, mode: "collective" })).id;
  for (const id of [rr, cc]) s.raw.prepare("UPDATE event_types SET hours_id = ? WHERE id = ?").run(sets.get("ava")!, id);
  const hosts = [s.ava, s.bo, s.cy];
  const expected = Array.from({ length: 29 }, (_, i) => hhmm(at(2, 9) + i * 15 * M));
  for (const id of [rr, cc]) {
    const slots = await teamSlots(s.env, { et: await type(s, id), hosts }, day(2), 1);
    assert.deepEqual(slots.map(hhmm), expected);
  }
});

test("a 45 minute meeting everyone joins keeps its 30 minute start times", async () => {
  const s = await setup();
  const id = (await s.make({ slug: "both", title: "Both", minutes: 45, start_every: 30, mode: "collective" })).id;
  const slots = await teamSlots(s.env, { et: await type(s, id), hosts: [s.ava, s.bo] }, day(2), 1);
  // The other hosts' hours are read in smaller pieces, so only the first host's times follow the step.
  assert.deepEqual(slots.map(hhmm), Array.from({ length: 15 }, (_, i) => hhmm(at(2, 9) + i * 30 * M)));
});

test("all hours covers every set, bookings_outside follows each set, and removal follows datesInAll", async () => {
  const s = await setup(), db = s.env.DB;
  const second = (await addHours(db, s.ava, { name: "Evenings" })).id;
  const firstEt = (await createEventType(db, s.ava, { slug: "first", title: "First", minutes: 30 })).id;
  const secondEt = (await createEventType(db, s.ava, { slug: "second", title: "Second", minutes: 30, hours_id: second })).id;
  const teamEt = (await s.make({ slug: "team", title: "Team", minutes: 30 })).id;
  const date1 = dateOf(5), date2 = dateOf(6), date3 = dateOf(7), midnight = (d: string) => Date.parse(d + "T00:00:00Z"), start = (d: string, m: number) => midnight(d) + m * M;
  addBooking(s, "b1first", firstEt, start(date1, 9 * 60));
  addBooking(s, "b1second", secondEt, start(date1, 9 * 60 + 30));
  addBooking(s, "b1team", teamEt, start(date1, 9 * 60 + 15));
  addBooking(s, "b2first", firstEt, start(date2, 9 * 60));
  addBooking(s, "b2second", secondEt, start(date2, 9 * 60 + 30));
  addBooking(s, "b2team", teamEt, start(date2, 9 * 60 + 15));

  const windows = [{ startMin: 600, endMin: 660 }];
  const secondOut = await setDateOverride(db, s.ava, { date: date1, hours_id: second, windows });
  assert.deepEqual(secondOut.bookings_outside.map((b) => b.id), ["b1second"]);
  assert.equal((await listDateOverrides(db, s.ava, second)).find((d) => d.date === date1)?.in_all_hours, false);
  const firstOut = await setDateOverride(db, s.ava, { date: date1, windows });
  assert.deepEqual(firstOut.bookings_outside.map((b) => b.id).sort(), ["b1first", "b1team"]);
  assert.equal((await listDateOverrides(db, s.ava, second)).find((d) => d.date === date1)?.in_all_hours, true);
  assert.ok((await datesInAll(db, s.ava)).has(date1));

  const allOut = await setDateOverride(db, s.ava, { date: date2, hours_id: second, all_hours: true, windows });
  assert.deepEqual(allOut.bookings_outside.map((b) => b.id).sort(), ["b2first", "b2second", "b2team"]);
  for (const set of [null, second]) assert.equal(s.n("SELECT COUNT(*) AS n FROM date_overrides WHERE user_id = 'ava' AND set_id IS ? AND date = ? AND start_min = 600 AND end_min = 660", set, date2), 1);
  assert.ok((await datesInAll(db, s.ava)).has(date2));

  await removeDateOverride(db, s.ava, date2, second);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM date_overrides WHERE user_id = 'ava' AND date = ?", date2), 0);

  await setDateOverride(db, s.ava, { date: date3, hours_id: "first", windows: [{ startMin: 660, endMin: 720 }] });
  await setDateOverride(db, s.ava, { date: date3, hours_id: second, windows: [{ startMin: 720, endMin: 780 }] });
  assert.equal((await listDateOverrides(db, s.ava, second)).find((d) => d.date === date3)?.in_all_hours, false);
  await removeDateOverride(db, s.ava, date3, second);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM date_overrides WHERE user_id = 'ava' AND set_id IS ? AND date = ?", second, date3), 0);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM date_overrides WHERE user_id = 'ava' AND set_id IS NULL AND date = ?", date3), 1);
});

test("start steps are checked, updates keep omitted values, and team events refuse a set", async () => {
  const s = await setup(), db = s.env.DB;
  const second = await secondSet(s, s.ava, "Evenings");
  for (const bad of [0, 10, 45, "15", 60]) await refused(createEventType(db, s.ava, { slug: "bad", title: "Bad", minutes: 30, start_every: bad }), /Start times must be every 15 or 30/);
  const et = await createEventType(db, s.ava, { slug: "good", title: "Good", minutes: 30, hours_id: second, start_every: 15 });

  let cur = await type(s, et.id);
  assert.deepEqual([cur.hours_id, cur.start_every], [second, 15]);
  await updateEventType(db, s.ava, et.id, { title: "Renamed" });
  cur = await type(s, et.id);
  assert.deepEqual([cur.title, cur.hours_id, cur.start_every], ["Renamed", second, 15]);
  await updateEventType(db, s.ava, et.id, {});
  cur = await type(s, et.id);
  assert.deepEqual([cur.hours_id, cur.start_every], [second, 15]);
  await refused(updateEventType(db, s.ava, et.id, { start_every: 20 }), /Start times must be every 15 or 30/);
  cur = await type(s, et.id);
  assert.deepEqual([cur.hours_id, cur.start_every], [second, 15]);
  await updateEventType(db, s.ava, et.id, { hours_id: "first", start_every: null });
  cur = await type(s, et.id);
  assert.deepEqual([cur.hours_id, cur.start_every], [null, null]);

  await refused(s.call(s.ava, "create_event_type", { team_id: s.t.id, slug: "bad-team", title: "Bad Team", minutes: 30, host_ids: ["ava"], hours_id: second }), /team event type uses/, 400);
  const team = (await s.make({ slug: "step-team", title: "Step Team", minutes: 30, start_every: 30 })).id;
  await refused(s.call(s.ava, "update_event_type", { id: team, hours_id: second }), /team event type uses/, 400);
  const t = await type(s, team);
  assert.deepEqual([t.hours_id, t.start_every], [null, 30]);
});

test("shared team fields carry start_every, never hours_id, and members keep their set", async () => {
  const s = await setup(), db = s.env.DB;
  const avaSet = await secondSet(s, s.ava, "Ava 2"), boSet = await secondSet(s, s.bo, "Bo 2");
  const f = sharedFields({ slug: "x", title: "X", minutes: 30, hours_id: avaSet, start_every: 15 }, null);
  assert.equal("hours_id" in f, false);
  assert.equal(f.start_every, 15);
  const made = await s.call(s.ava, "create_event_type", { team_id: s.t.id, mode: "each", slug: "mentor", title: "Mentor", minutes: 30, host_ids: ["ava", "bo"], locked: ["title", "limits"], hours_id: avaSet });

  const fields = JSON.parse((s.raw.prepare("SELECT fields FROM managed_types WHERE id = ?").get(made.id) as any).fields);
  assert.equal("hours_id" in fields, false);
  const copy = s.raw.prepare("SELECT id FROM event_types WHERE user_id = 'bo' AND managed_id = ? AND active = 1").get(made.id) as any;
  await updateEventType(db, s.bo, copy.id, { hours_id: boSet });
  await s.call(s.ava, "update_event_type", { id: made.id, start_every: 15, hours_id: avaSet });
  const after = s.raw.prepare("SELECT hours_id, start_every FROM event_types WHERE id = ?").get(copy.id) as any;
  assert.deepEqual({ ...after }, { hours_id: boSet, start_every: 15 });
});

test("a date changed in the second set changes its open times, and days off say where guests can still book", async () => {
  const s = await setup(), db = s.env.DB;
  const second = await secondSet(s, s.ava, "Mornings");
  await addHours(db, s.ava, { name: "Never", copy: second });
  const date = dateOf(3);
  const call = await createEventType(db, s.ava, { slug: "call", title: "Call", minutes: 60, hours_id: second });
  await setDateOverride(db, s.ava, { date, hours_id: second, windows: [{ startMin: 840, endMin: 900 }] });
  assert.deepEqual((await openSlots(db, quiet, s.ava, await type(s, call.id), day(3), 1)).slots.map(hhmm), ["14:00"]);
  await createEventType(db, s.ava, { slug: "never", title: "Never", minutes: 60, hours_id: (await listHours(db, s.ava))[2].id });
  // A set nothing is offered in can't be booked, so it isn't named.
  await addHours(db, s.ava, { name: "Unused", copy: second });
  await setDateOverride(db, s.ava, { date, windows: [] });
  const [row] = await listDateOverrides(db, s.ava);
  assert.deepEqual([row.in_all_hours, row.open_in], [false, ["Mornings", "Never"]]);
  assert.deepEqual((await listDateOverrides(db, s.ava, second))[0].open_in, []);
  await setAvailability(db, s.ava, { hours_id: (await listHours(db, s.ava))[2].id, windows: [] });
  await setDateOverride(db, s.ava, { date: dateOf(4), windows: [] });
  assert.deepEqual((await listDateOverrides(db, s.ava))[1].open_in, ["Mornings"]);
});

test("a set added while a day off for all hours is being saved gets the day off too", async () => {
  const s = await setup(), db = s.env.DB, date = dateOf(3);
  const batch = db.batch.bind(db);
  let added = "";
  db.batch = async (stmts: D1PreparedStatement[]) => {
    db.batch = batch;
    added = (await addHours(db, s.ava, { name: "Late" })).id;
    return batch(stmts);
  };
  await setDateOverride(db, s.ava, { date, all_hours: true, windows: [] });
  assert.ok(added);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM date_overrides WHERE set_id = ? AND date = ? AND start_min IS NULL", added, date), 1);
});

test("moving a booking and a single-use link keep to the event type's set", async () => {
  const s = await setup(), db = s.env.DB;
  const second = await secondSet(s, s.ava, "Mornings");
  const call = await createEventType(db, s.ava, { slug: "call", title: "Call", minutes: 60, hours_id: second, start_every: 15 });
  const made = await book(db, quiet, s.ava, await type(s, call.id), { start: at(2, 10), name: "One", email: "one@example.com" }, "link-key", true);
  await assert.rejects(rescheduleBooking(db, quiet, s.ava, made.id, at(2, 14)));
  await rescheduleBooking(db, quiet, s.ava, made.id, at(2, 10, 45));
  assert.equal(s.n("SELECT start_utc AS n FROM bookings WHERE id = ?", made.id), at(2, 10, 45));
  const { token } = await createOnceLink(db, s.ava, call.id, async () => {});
  const guest = { name: "Two", email: "two@example.com" };
  const go = (start: number) => bookOnce(db, quiet, token, { ...guest, start }, "link-key", async () => undefined, true);
  await assert.rejects(go(at(3, 14)));
  await go(at(3, 10, 15));
  assert.equal(s.n("SELECT COUNT(*) AS n FROM bookings"), 2);
});

test("an assistant reads and changes sets of hours, and asks before deleting one", async () => {
  const s = await setup();
  const { id } = await s.call(s.ava, "add_hours", { name: "Evenings" });
  await s.call(s.ava, "rename_hours", { id, name: "Late" });
  await s.call(s.ava, "set_availability", { confirm: true, hours_id: id, windows: [{ weekday: 1, startMin: 1080, endMin: 1140 }] });
  assert.equal((await s.call(s.ava, "get_availability", { hours_id: id })).windows.length, 1);
  assert.equal((await s.call(s.ava, "get_availability")).windows.length, 7);
  const et = await s.call(s.ava, "create_event_type", { slug: "late", title: "Late", minutes: 30, hours_id: id, start_every: 15 });
  assert.equal((await s.call(s.ava, "list_hours"))[1].event_types[0].id, et.id);
  await s.call(s.ava, "set_date_override", { date: dateOf(3), all_hours: true });
  assert.equal((await s.call(s.ava, "list_date_overrides", { hours_id: id }))[0].in_all_hours, true);
  await s.call(s.ava, "remove_date_override", { confirm: true, date: dateOf(3), hours_id: id });
  assert.deepEqual(await s.call(s.ava, "list_date_overrides"), []);
  const asked = await runTool(s.env, s.ava, "remove_hours", { id, move_to: "first" }, false) as any;
  assert.deepEqual([asked.status, asked.remove_hours.name], [NEEDS_OK, "Late"]);
  assert.equal((await s.call(s.ava, "list_hours")).length, 2);
  await s.call(s.ava, "remove_hours", { confirm: true, id, move_to: "first" });
  assert.equal((await s.call(s.ava, "list_hours")).length, 1);
});

test("the first set is named as open only when something is offered in it", async () => {
  const s = await setup(), db = s.env.DB, date = dateOf(3);
  const second = await secondSet(s, s.ava, "Mornings");
  const named = async () => (await listDateOverrides(db, s.ava, second))[0].open_in;
  await setDateOverride(db, s.ava, { date, hours_id: second, windows: [] });
  s.raw.prepare("UPDATE event_types SET active = 0").run();
  assert.deepEqual(await named(), []);
  await s.make({ slug: "team", title: "Team", minutes: 60 });
  assert.deepEqual(await named(), ["Working hours"]);
});
