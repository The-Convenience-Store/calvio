// Every server file can be the first one loaded, so a test may import any of them on its own.
import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { test } from "node:test";
import { Worker } from "node:worker_threads";

// hosted.ts needs Cloudflare's own modules, which only its runtime has.
const files = globSync("**/*.ts", { cwd: import.meta.dirname, exclude: (f) => /^test$|\.test\.ts$|\.d\.ts$|^hosted\.ts$/.test(f) });

/** A thread of its own, so nothing is loaded before the file is. The same hooks as the tests, for the slot engine. */
const load = (file: string) => new Promise<string | null>((done) => {
  // The hooks go first, so the file is the first of the server's own to load.
  const hooks = JSON.stringify(new URL("../../tools/wasm-hooks.mjs", import.meta.url).href), of = JSON.stringify(new URL(file, import.meta.url).href);
  const code = `import(${hooks}).then(() => import(${of})).then(() => process.exit(0), (e) => { require("node:worker_threads").parentPort.postMessage(String(e)); });`;
  new Worker(code, { eval: true }).on("message", (e) => done(`${file}: ${e}`)).on("error", (e) => done(`${file}: ${e}`)).on("exit", () => done(null));
});

test("every server file loads on its own", async () => {
  assert.ok(files.length > 50, `only ${files.length} files found`);
  const failed: string[] = [], next = [...files];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let f = next.pop(); f; f = next.pop()) { const why = await load(f); if (why) failed.push(why); }
  }));
  assert.deepEqual(failed, []);
});
