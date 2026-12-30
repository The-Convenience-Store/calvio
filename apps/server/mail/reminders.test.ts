import { test } from "node:test";
import assert from "node:assert/strict";
import { dueReminders, groupKey, keepSent, sentKey, type Upcoming } from "../../web/ui/reminders.ts";

const M = 60_000, now = 1_000 * M;
const b = (id: string, inMin: number, status = "confirmed", event_type_id = id): Upcoming =>
  ({ id, event_type_id, start_utc: now + inMin * M, status, event_title: "Chat", guest_name: "Gia", meet_url: null });
const ids = (g: Upcoming[][]) => g.map((x) => x.map((y) => y.id));

test("reminds about confirmed meetings starting within the chosen minutes, once", () => {
  const list = [b("soon", 5), b("edge", 10), b("later", 11), b("begun", 0), b("past", -3), b("waiting", 4, "pending"), b("off", 2, "cancelled")];
  assert.deepEqual(ids(dueReminders(list, 10, now, new Set())), [["soon"], ["edge"]]);
  assert.deepEqual(ids(dueReminders(list, 10, now, new Set([sentKey(list[0])]))), [["edge"]], "already notified");
  assert.deepEqual(dueReminders(list, 0, now, new Set()), [], "0 is off");
  assert.deepEqual(ids(dueReminders(list, 30, now, new Set())), [["soon"], ["edge"], ["later"]]);
});

test("a moved meeting gets a new reminder", () => {
  const before = b("m", 5), sent = new Set([sentKey(before)]);
  const moved = { ...before, start_utc: before.start_utc + 120 * M };
  assert.deepEqual(ids(dueReminders([moved], 10, moved.start_utc - 5 * M, sent)), [["m"]], "moved meeting should notify");
});

test("guests of one group session share a reminder", () => {
  const list = [b("g1", 5, "confirmed", "ev"), b("g2", 5, "confirmed", "ev"), b("solo", 5)];
  assert.deepEqual(ids(dueReminders(list, 10, now, new Set())), [["g1", "g2"], ["solo"]]);
});

test("a guest joining a group session after its reminder doesn't cause a second one", () => {
  const first = b("g1", 5, "confirmed", "ev"), sent = new Set([sentKey(first), groupKey(first)]);
  const late = b("g2", 4, "confirmed", "ev");
  const joined = { ...late, start_utc: first.start_utc };
  assert.deepEqual(dueReminders([first, joined], 10, now, sent), []);
  assert.deepEqual(ids(dueReminders([first, late], 10, now, sent)), [["g2"]], "another time is another session");
  assert.deepEqual(keepSent([first, joined], sent).sort(), [...sent].sort(), "the group key is kept while the session is upcoming");
});

test("a meeting first seen after its reminder time still gets one before it starts", () => {
  assert.deepEqual(ids(dueReminders([b("late", 1)], 30, now, new Set())), [["late"]]);
});

test("only sent keys still in the list are kept", () => {
  const a = b("a", 1);
  assert.deepEqual(keepSent([a, b("b", 2)], new Set([sentKey(a), "a:1", "gone:5"])), [sentKey(a)]);
});
