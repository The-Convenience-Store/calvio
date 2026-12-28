// A guest who sets bigger text in their browser gets it: no page fixes a text size in pixels.
import { test } from "node:test";
import assert from "node:assert/strict";
import { THEME } from "./theme.ts";

test("guest pages size their text in rem, the same as before at the normal setting", () => {
  assert.deepEqual(THEME.match(/(?:--text-[\w-]+|font(?:-size)?):[^;{}]*?\dpx/g), null);
  const scale = Object.fromEntries([...THEME.matchAll(/--text-([\w-]+): ([\d.]+)rem/g)].map((m) => [m[1], +m[2] * 16]));
  assert.deepEqual(scale, { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, "2xl": 24, "3xl": 30, "4xl": 36, "6xl": 60 });
});
