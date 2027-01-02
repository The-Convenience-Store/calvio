import { test } from "node:test";
import assert from "node:assert/strict";
import { ask, crashed } from "./engine.ts";
import { initSync } from "./server.js";

test("when Rust stops, what waits on it fails at once, and the next call gets a fresh start", async (t) => {
  t.mock.method(console, "error", () => {});
  const asked = (all: () => Promise<unknown>) => ask((rust) => rust.visit_export({ prepare: () => ({ bind: () => ({ all }) }) } as any, "ava", 0));
  const memory = () => initSync({ module: undefined as any }).memory; // running already, so this only hands over what runs
  const stuck = asked(() => new Promise(() => {})), before = memory();
  crashed("for the test");
  await assert.rejects(Promise.race([stuck, new Promise((done) => setTimeout(done, 500))]), /The Rust part stopped/);
  assert.deepEqual(await asked(async () => ({ results: [] })), []);
  assert.notEqual(memory(), before);
});
