import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { THEME } from "./theme.ts";

const file = (path: string) => new URL("../../web/public" + path, import.meta.url);

test("the fonts a guest page loads stay under 100 KB together, with a system font behind them", () => {
  const urls = [...THEME.matchAll(/url\(\/app(\/fonts\/[^)]+)\)/g)].map((m) => m[1]);
  assert.equal(urls.length, 2);
  assert.ok(urls.reduce((n, u) => n + statSync(file(u)).size, 0) < 100_000);
  for (const u of urls) assert.equal(readFileSync(file(u)).toString("latin1", 0, 4), "wOF2");
  // Letters the files don't hold, as in Nguyễn or Łukasz, come from the font behind.
  assert.match(THEME, /--font:[^;]*system-ui/);
  assert.match(THEME, /--font-serif:[^;]*serif/);
});
