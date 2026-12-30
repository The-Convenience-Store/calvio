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

// Without OWNER_TOKEN nothing complains, but repeat bookings, the waitlist and guests' own links are quietly off.
test("the setup steps are the same in all three places, with OWNER_TOKEN before the database", () => {
  const steps = ([["docs/README.md", "Run it"], ["AGENTS.md", "Install and run"], ["docs/self-hosting.md", "Run it locally"]] as const).map(([file, heading]) => {
    const section = readFileSync(file, "utf8").split(`\n## ${heading}\n`)[1]?.split("\n## ")[0] ?? "";
    assert.match(section.split("npm run db:migrate")[0], /`OWNER_TOKEN=/, file);
    const commands = [...section.matchAll(/```sh\n([\s\S]*?)```/g)].flatMap((m) => m[1].trim().split("\n"));
    // What comes after the start, such as Docker, is each page's own.
    return { file, commands: commands.slice(0, commands.indexOf("npm run dev") + 1) };
  });
  assert.ok(steps[0].commands.length, "no npm run dev in docs/README.md");
  for (const { file, commands } of steps) assert.deepEqual(commands, steps[0].commands, file);
});
