import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// A call with no limit can hang a booking, or the background job, until the platform kills it.
test("every call to an outside service has a time limit", () => {
  const open: string[] = [];
  let read = 0;
  // The guest pages are left out: their calls run in the guest's browser.
  for (const f of readdirSync(new URL("../../apps/server/", import.meta.url), { recursive: true, encoding: "utf8" }).map((f) => f.replaceAll("\\", "/")).filter((f) => f.endsWith(".ts") && !/\.(test|fake)\.ts$/.test(f) && !/^pages\/(book|form|join|manage|poll)\.ts$/.test(f))) {
    const src = readFileSync(new URL(`../../apps/server/${f}`, import.meta.url), "utf8");
    read++;
    // Not a method such as env.ASSETS.fetch, and not the Worker's own handler.
    for (const m of src.matchAll(/(?<![.\w]|async )fetch\(/g)) {
      // The call's own arguments, up to the bracket that closes it.
      let depth = 1, i = m.index + m[0].length;
      for (; depth && i < src.length; i++) depth += src[i] === "(" ? 1 : src[i] === ")" ? -1 : 0;
      if (!src.slice(m.index, i).includes("signal:")) open.push(`${f}:${src.slice(0, m.index).split("\n").length}`);
    }
  }
  assert.ok(read > 40, `only ${read} files read`);
  assert.deepEqual(open, []);
});
