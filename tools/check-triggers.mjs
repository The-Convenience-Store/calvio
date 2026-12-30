// Reads wrangler's answer listing the database's triggers, and fails when one the migrations create isn't in it.
// The migrations are run here on an empty database to find which those are, so a later drop is taken into account.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const dir = new URL("../apps/server/migrations/", import.meta.url), db = new DatabaseSync(":memory:");
for (const file of readdirSync(dir).sort()) if (file.endsWith(".sql")) db.exec(readFileSync(new URL(file, dir), "utf8"));
const wanted = db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all().map((row) => row.name);

const has = new Set(JSON.parse(readFileSync(0, "utf8"))[0].results.map((row) => row.name));
const lacks = wanted.filter((name) => !has.has(name));
if (lacks.length) {
  console.log(`::error::The database lacks the trigger ${lacks.join(", ")}. Nothing was deployed. Create it from its step in apps/server/migrations/, fill in the rows it would have, then start this again.`);
  process.exit(1);
}
