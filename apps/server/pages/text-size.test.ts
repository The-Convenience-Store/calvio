// A guest who sets bigger text in their browser gets it: no page fixes a text size in pixels.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { THEME } from "./theme.ts";

const pages = ["layout", "profile", "manage", "poll", "join", "form", "book", "legal"].map((f) => readFileSync(new URL(`./${f}.ts`, import.meta.url), "utf8")).join("\n");

test("guest pages size their text in rem, the same as before at the normal setting", () => {
  assert.deepEqual(THEME.match(/(?:--text-[\w-]+|font(?:-size)?):[^;{}]*?\dpx/g), null);
  const scale = Object.fromEntries([...THEME.matchAll(/--text-([\w-]+): ([\d.]+)rem/g)].map((m) => [m[1], +m[2] * 16]));
  assert.deepEqual(scale, { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, "2xl": 24, "3xl": 30, "4xl": 36, "6xl": 60 });
});

// iOS zooms into a focused field whose text is under 16px, and stays zoomed, so the next screen is cut off.
test("a touch screen's fields have 16px text, so a phone doesn't zoom into them", () => {
  assert.match(THEME, /@media \(pointer: coarse\) \{ input, select, textarea \{ font-size: var\(--text-base\); \} \}/);
  const own = pages.match(/<(?:input|select|textarea)\b[^\n>]*?style="[^"]*\bfont/g);
  assert.equal(own, null, "a field's own font beats the rule above");
});

// An iPhone draws a date box at its own width, past the edge of the page.
test("a touch screen's date boxes fit the form, with the date on the left", () => {
  assert.match(THEME, /@media \(pointer: coarse\) \{[^@]*input\[type=date\] \{ -webkit-appearance: none; min-width: 0; \}/);
  assert.match(THEME, /@media \(pointer: coarse\) \{[^@]*input\[type=date\]::-webkit-date-and-time-value \{ text-align: left; \}/);
});

test("at very large text a button's words wrap, and a poll's three answers stack, so no page is wider than the phone", () => {
  assert.match(THEME, /@media \(max-width: 15em\) \{ \.btn \{[^}]*white-space: normal/);
  assert.match(pages, /@media \(max-width: 15em\) \{\s*\.seg \{ flex-direction: column; \}/);
});
