import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
const hit = (pattern: string, path: string) => new RegExp("^" + pattern.split("*").map((s) => s.replace(/[.]/g, "\\.")).join(".*") + "$").test(path);
const files = ["/app/assets/index-abc123.js", ...readdirSync(new URL("../../apps/web/public/fonts", import.meta.url)).map((f) => "/app/fonts/" + f),
  ...readdirSync(new URL("../../apps/web/public", import.meta.url)).filter((f) => f.endsWith(".svg")).map((f) => "/app/" + f)];

test("files come from near the visitor, and everything else asks the server first", () => {
  const first: string[] = JSON.parse(read("wrangler.toml").match(/^run_worker_first = (.*)$/m)![1]);
  const asks = (path: string) => first.some((p) => hit(p, path));
  for (const path of files) assert.equal(asks(path), false, path);
  // The app's page is filled in by the server, so the bare file must never go out by itself. Any other path has no file, and then the server is asked anyway.
  for (const path of ["/app", "/app/", "/app/index", "/app/index.html"]) assert.equal(asks(path), true, path);
  // With an exception such as "!/app/assets/*" a file that's gone never reaches the server, and its 404 would be kept for a year.
  assert.deepEqual(first.filter((p) => p[0] === "!"), []);
});

test("files are kept as long as when the server hands them out", () => {
  const rules = read("apps/web/_headers").trim().split(/\n(?=\/)/).map((r) => { const [path, line] = r.split("\n"); return { path, value: line.trim().replace("Cache-Control: ", "") }; });
  for (const path of files) assert.deepEqual(rules.filter((r) => hit(r.path, path)).map((r) => r.value), [path.startsWith("/app/assets/") ? "public, max-age=31536000, immutable" : "public, max-age=86400"], path);
});
