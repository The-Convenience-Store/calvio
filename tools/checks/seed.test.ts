import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "../..");
const seed = readFileSync(join(root, "tools/seed/dev.sql"), "utf8");

function migrated() {
  const db = new DatabaseSync(":memory:");
  const dir = join(root, "apps/server/migrations");
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(join(dir, f), "utf8"));
  return db;
}

const demoRows = (db: DatabaseSync) => ({
  owner: (db.prepare("SELECT id FROM users WHERE handle = 'demo'").get() as { id: string }).id,
  events: db.prepare("SELECT user_id FROM event_types WHERE slug = '30min'").all().map((r: any) => r.user_id),
  days: db.prepare("SELECT DISTINCT user_id FROM availability").all().map((r: any) => r.user_id),
});

test("seed adds the demo owner to a fresh database", () => {
  const db = migrated();
  db.exec(seed);
  assert.deepEqual(demoRows(db), { owner: "u_demo", events: ["u_demo"], days: ["u_demo"] });
});

test("seed fills in the demo owner that the first sign-in made", () => {
  const db = migrated();
  db.prepare("INSERT INTO users (id, handle, name, email, timezone) VALUES ('u_signin', 'demo', 'demo', '', 'UTC')").run();
  db.exec(seed);
  assert.deepEqual(demoRows(db), { owner: "u_signin", events: ["u_signin"], days: ["u_signin"] });
});

test("seed can run twice", () => {
  const db = migrated();
  db.exec(seed);
  db.exec(seed);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM availability").get() as { n: number }).n, 5);
});
