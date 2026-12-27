import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// Wrangler needs 22.12 and `npm test` needs type stripping (22.18), so the docs must not promise less.
test("the docs ask for the Node version package.json requires", () => {
  const min = JSON.parse(readFileSync("package.json", "utf8")).engines.node.replace(">=", "");
  assert.equal(min, "22.18");
  for (const f of readdirSync("docs").filter((n) => n.endsWith(".md"))) {
    for (const [, v] of readFileSync(`docs/${f}`, "utf8").matchAll(/Node\.js ([\d.]+) or later/g)) assert.equal(v, min, f);
  }
});

// The compose file's APP_URL makes the server local (open setup and sign-up), so it must not listen on the network.
test("docker compose publishes the dev server on this machine only", () => {
  assert.match(readFileSync("docker-compose.yml", "utf8"), /- "127\.0\.0\.1:8787:8787"/);
});
