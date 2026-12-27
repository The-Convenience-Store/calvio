import { test } from "node:test";
import assert from "node:assert/strict";
import { deleteAccount, exportData } from "../account/account.ts";
import { setup } from "../test/team.fake.ts";
import { addHours, datesInAll, hoursId, listHours, removeHours, renameHours } from "./hours.ts";

/** Ava, with a lesson and a call, and what's stored of a set: its weekdays and its dates. */
async function ava() {
  const s = await setup(), db = s.env.DB, call = (await s.call(s.ava, "create_event_type", { slug: "call", title: "Call", minutes: 30 })).id, lesson = (await s.call(s.ava, "create_event_type", { slug: "lesson", title: "Lesson", minutes: 60 })).id;
  const use = (type: string, set: string | null) => s.raw.prepare("UPDATE event_types SET hours_id = ? WHERE id = ?").run(set, type);
  const stored = (set: string | null) => ["SELECT COUNT(*) AS n FROM availability WHERE user_id = 'ava' AND set_id IS ?", "SELECT COUNT(*) AS n FROM date_overrides WHERE user_id = 'ava' AND set_id IS ?"].map((q) => s.n(q, set));
  const sets = async () => (await listHours(db, s.ava)).map((h) => [h.name, ...h.event_types.map((t) => t.title)]);
  const off = (set: string | null) => s.raw.prepare("INSERT INTO date_overrides (user_id, set_id, date) VALUES ('ava', ?, '2030-01-01')").run(set);
  return { ...s, db, type: { call, lesson }, use, stored, sets, off };
}
const refused = (p: Promise<unknown>, message: RegExp, status = 409) => assert.rejects(p, (e: any) => { assert.match(e.message, message); assert.equal(e.status, status); return true; });

test("everyone has one set, and a new one starts with its hours and its days off", async () => {
  const s = await ava();
  assert.deepEqual(await s.sets(), [["Working hours", "Call", "Lesson"]]);
  s.off(null);
  const { id } = await addHours(s.db, s.ava, { name: " Saturdays " });
  assert.deepEqual([s.stored(null), s.stored(id)], [[7, 1], [7, 1]]);
  s.use(s.type.lesson, id);
  assert.deepEqual(await s.sets(), [["Working hours", "Call"], ["Saturdays", "Lesson"]]);
  await renameHours(s.db, s.ava, { id: "first", name: "Calls" });
  await renameHours(s.db, s.ava, { id, name: "SATURDAYS" });
  assert.deepEqual((await s.sets()).map(([name]) => name), ["Calls", "SATURDAYS"]);
  await refused(addHours(s.db, s.ava, { name: "calls" }), /already have hours with that name/);
  await refused(renameHours(s.db, s.ava, { id, name: "Calls" }), /already have hours with that name/);
  for (const name of ["", "  ", "x".repeat(61), undefined]) await refused(addHours(s.db, s.ava, { name }), /name of up to 60/, 400);
  for (let i = 2; i < 20; i++) await addHours(s.db, s.ava, { name: "Set " + i });
  await refused(addHours(s.db, s.ava, { name: "One more" }), /up to 20/);
});

test("someone else's set can't be read, picked, copied, changed or moved to", async () => {
  const s = await ava(), bos = (await addHours(s.db, s.bo, { name: "Bo's" })).id, mine = (await addHours(s.db, s.ava, { name: "Mine" })).id;
  for (const go of [hoursId(s.db, s.ava, bos), addHours(s.db, s.ava, { name: "Copy", copy: bos }), renameHours(s.db, s.ava, { id: bos, name: "X" }), removeHours(s.db, s.ava, { id: bos }),
    removeHours(s.db, s.ava, { id: mine, move_to: bos }), hoursId(s.db, s.ava, { id: bos })]) await refused(go, /No such hours/, 404);
  // A set that doesn't exist is refused by the tables too.
  assert.throws(() => s.use(s.type.call, "hrs_none"), /FOREIGN KEY/);
  assert.throws(() => s.off("hrs_none"), /FOREIGN KEY/);
  assert.deepEqual((await listHours(s.db, s.ava)).map((h) => h.name), ["Working hours", "Mine"]);
  assert.deepEqual((await listHours(s.db, s.bo)).map((h) => h.name), ["Working hours", "Bo's"]);
});

test("a set that's in use is only deleted once its event types have somewhere to go", async () => {
  const s = await ava();
  const { id } = await addHours(s.db, s.ava, { name: "Saturdays" }), other = (await addHours(s.db, s.ava, { name: "Evenings" })).id;
  s.use(s.type.lesson, id);
  await refused(removeHours(s.db, s.ava, { id }), /^Lesson uses these hours/);
  await refused(removeHours(s.db, s.ava, { id, move_to: id }), /Choose other hours/, 400);
  assert.deepEqual(s.stored(id), [7, 0], "nothing went");
  assert.deepEqual((await removeHours(s.db, s.ava, { id, move_to: other })).moved.map((t) => t.title), ["Lesson"]);
  assert.deepEqual([await s.sets(), s.stored(id)], [[["Working hours", "Call"], ["Evenings", "Lesson"]], [0, 0]]);
  // A deleted event type doesn't hold a set back.
  await s.call(s.ava, "create_event_type", { slug: "old", title: "Old", minutes: 30 });
  s.raw.exec(`UPDATE event_types SET hours_id = '${other}', active = 0 WHERE slug = 'old'`); s.use(s.type.lesson, null);
  await removeHours(s.db, s.ava, { id: other });
  assert.deepEqual(await s.sets(), [["Working hours", "Call", "Lesson"]]);
});

test("the first set can be renamed but never deleted", async () => {
  const s = await ava(), { id } = await addHours(s.db, s.ava, { name: "Saturdays" });
  for (const first of ["first", undefined]) await refused(removeHours(s.db, s.ava, { id: first, move_to: id }), /first hours can't be deleted/);
  assert.deepEqual([await s.sets(), s.stored(null)], [[["Working hours", "Call", "Lesson"], ["Saturdays"]], [7, 0]]);
});

test("a date is in all sets only while every one of them has the same for it", async () => {
  const s = await ava(), all = async () => [...await datesInAll(s.db, s.ava)];
  const put = (set: string | null, date: string, ...hours: [number, number][]) => { for (const [a, b] of hours) s.raw.prepare("INSERT INTO date_overrides (user_id, set_id, date, start_min, end_min) VALUES ('ava', ?, ?, ?, ?)").run(set, date, a, b); };
  s.off(null); put(null, "2030-02-02", [540, 600], [660, 720]);
  const one = (await addHours(s.db, s.ava, { name: "One" })).id;
  assert.deepEqual(await all(), ["2030-01-01", "2030-02-02"], "a new set copies them");
  put(one, "2030-03-03", [540, 600]);
  const two = (await addHours(s.db, s.ava, { name: "Two", copy: one })).id;
  assert.deepEqual(await all(), ["2030-01-01", "2030-02-02"], "in two of the three isn't all");
  s.raw.prepare("UPDATE date_overrides SET end_min = 700 WHERE set_id = ? AND start_min = 660").run(two);
  s.raw.prepare("DELETE FROM date_overrides WHERE set_id = ? AND date = '2030-01-01'").run(one);
  assert.deepEqual(await all(), []);
  // Different order in the table, same hours.
  s.raw.prepare("DELETE FROM date_overrides WHERE set_id = ? AND date = '2030-02-02'").run(two); put(two, "2030-02-02", [660, 720], [540, 600]);
  assert.deepEqual(await all(), ["2030-02-02"]);
  assert.deepEqual([...await datesInAll(s.db, s.bo)], []);
});

test("a set someone starts using while it's being deleted stays whole", async () => {
  const s = await ava(), { id } = await addHours(s.db, s.ava, { name: "Saturdays" }), batch = s.env.DB.batch;
  s.env.DB.batch = (x: any[]) => { s.env.DB.batch = batch; s.use(s.type.lesson, id); return batch(x); };
  await assert.rejects(removeHours(s.db, s.ava, { id }), /FOREIGN KEY/);
  assert.deepEqual([await s.sets(), s.stored(id)], [[["Working hours", "Call"], ["Saturdays", "Lesson"]], [7, 0]]);
});

test("sets are in the export and go with the account, and a team event handed on doesn't keep them", async () => {
  const s = await ava(), { id } = await addHours(s.db, s.ava, { name: "Saturdays" }), { id: team } = await s.make(), day = Date.now() + 86_400_000;
  s.use(s.type.lesson, id); s.use(team, id); s.off(id);
  const data = await exportData(s.env, s.ava);
  assert.deepEqual([data.hour_sets.map((h) => h.id), data.availability.length, data.date_overrides.map((d: any) => ({ ...d }))], [["first", id], 14, [{ set_id: id, date: "2030-01-01", start_min: null, end_min: null }]]);
  s.raw.prepare("INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, answers, manage_hash, created_at, status) VALUES ('b', ?, 'bo', ?, ?, 'G', 'g@example.com', '[]', 'h', 0, 'confirmed')").run(team, day, day + 3_600_000);
  s.raw.exec("DELETE FROM team_members WHERE user_id <> 'ava'");
  await deleteAccount(s.env, s.ava);
  assert.deepEqual({ ...s.raw.prepare("SELECT user_id, hours_id FROM event_types WHERE id = ?").get(team) as any }, { user_id: "bo", hours_id: null });
  assert.equal(s.n("SELECT COUNT(*) AS n FROM hour_sets"), 0);
});
