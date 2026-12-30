// Safari on an iPhone gives a date-and-time box its own width, past the window's edge, unless the native look is off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("the poll's Answer by box stays inside its window on a phone", () => {
  const box = readFileSync("apps/web/polls/Polls.tsx", "utf8").split("\n").find((l) => l.includes('type="datetime-local"'));
  assert.match(box ?? "", /pointer-coarse:appearance-none/);
});
