import { test } from "node:test";
import assert from "node:assert/strict";
import { dayLabel } from "../../web/format.ts";

test("calendar day names start with the number the day shows", () => {
  const d = new Date(2026, 10, 29);
  assert.match(dayLabel(d), /^29, /);
  assert.match(dayLabel(d, true, true), /^29, .*, today, selected$/);
  assert.match(dayLabel(new Date(2026, 0, 5)), /^5, /);
});
