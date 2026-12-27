// The stand-ins count changes as D1 does (d1.fake.ts), and no migration may add a trigger: what it writes is counted with the statement that set it off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

test("no migration adds a trigger", () => {
  const dir = join(import.meta.dirname, "../../migrations");
  for (const f of readdirSync(dir)) assert.doesNotMatch(readFileSync(join(dir, f), "utf8"), /CREATE\s+(TEMP\w*\s+)?TRIGGER/i, f);
});
