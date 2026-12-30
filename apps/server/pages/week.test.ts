import { test } from "node:test";
import assert from "node:assert/strict";
import { place, span, weekFrom } from "../../web/ui/week.ts";

test("the Home week starts today in the owner's timezone and a date's own hours win", () => {
  const now = Date.UTC(2026, 11, 24, 20, 0); // already Friday 25 December in India
  assert.deepEqual(place(now, "Asia/Kolkata"), { key: "2026-12-25", min: 90 });
  const work = { startMin: 540, endMin: 1020 };
  const week = weekFrom(now, "Asia/Kolkata", [{ weekday: 5, ...work }, { weekday: 1, ...work }], [{ date: "2026-12-28", windows: [] }]);
  assert.deepEqual(week.map((d) => d.key), ["2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"]);
  assert.equal(week[0].open.length, 1, "Friday's weekly hours");
  assert.equal(week[3].open.length, 0, "Monday is a day off this week");
});

test("the Home week shows 9 to 5 at least, and grows to whole hours", () => {
  assert.deepEqual(span([]), { from: 540, to: 1020 });
  assert.deepEqual(span([{ startMin: 450, endMin: 1105 }]), { from: 420, to: 1140 });
});
