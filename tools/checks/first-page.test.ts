import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const web = new URL("../../web/", import.meta.url);
const sources = (readdirSync(web, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f));
const read = (file: string) => readFileSync(new URL(file, web), "utf8");

// The first page and the trial's card must never name different prices.
test("the price is written in one place", () => {
  assert.deepEqual(sources.filter((f) => /\$5\b|\$55\b/.test(read(f))), ["account/price.ts"]);
});

test("both ways in are the one button", () => {
  const page = read("auth/FirstPage.tsx");
  for (const way of ["google", "email"]) assert.ok(page.includes(`<Way to="${way}"`), way);
  assert.equal(page.match(/<a className=\{WAY\}/g)?.length, 1);
});
