import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { checkUrl, listWebhooks } from "./webhooks.ts";
import { refused, setup } from "../test/owner.fake.ts";

// Enough of D1 on node:sqlite to read webhooks back.
function testDb() {
  const db = new DatabaseSync(":memory:");
  const dir = join(import.meta.dirname, "../migrations");
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(join(dir, f), "utf8"));
  const stmt = (sql: string, args: unknown[] = []): any => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    all: async () => ({ results: (db.prepare(sql).all as Function)(...args) }),
  });
  return { raw: db, prepare: (sql: string) => stmt(sql) };
}

test("each webhook shows its own last 10 deliveries, even when another hook is busy", async () => {
  const db = testDb();
  db.raw.exec(`INSERT INTO users (id, handle, name, email) VALUES ('u1', 'sam', 'Sam', 'sam@example.com');
    INSERT INTO webhooks (id, user_id, url, events, secret, created_at) VALUES
      ('wh_quiet', 'u1', 'https://a.test/', '["booked"]', 's', 1), ('wh_busy', 'u1', 'https://b.test/', '["booked"]', 's', 2)`);
  const add = db.raw.prepare(`INSERT INTO webhook_deliveries (id, webhook_id, user_id, event, payload, status, next_at, created_at) VALUES (?, ?, 'u1', 'booked', '{}', ?, 0, ?)`);
  for (let i = 0; i < 12; i++) add.run(`q${i}`, "wh_quiet", "failed", 1000 + i);
  for (let i = 0; i < 150; i++) add.run(`b${i}`, "wh_busy", "sent", 5000 + i);
  const hooks = await listWebhooks(db as any, { id: "u1" } as any);
  const quiet = hooks.find((h) => h.id === "wh_quiet")!, busy = hooks.find((h) => h.id === "wh_busy")!;
  assert.deepEqual(quiet.recent.map((d: any) => d.id), Array.from({ length: 10 }, (_, i) => `q${11 - i}`));
  assert.equal(busy.recent.length, 10);
  assert.equal((busy.recent[0] as any).id, "b149");
  assert.ok(!("webhook_id" in quiet.recent[0]) && !("n" in quiet.recent[0]));
});

test("webhook addresses with a port or on workers.dev are refused", () => {
  const env = { origin: "https://book.test", ACCOUNT_URL: "https://account.test" };
  assert.throws(() => checkUrl("https://hooks.example.com:8443/", env), /port/);
  assert.throws(() => checkUrl("https://app.sample-q7x.workers.dev/", env), /workers\.dev/);
  assert.equal(checkUrl("https://hooks.example.com:443/in", env), "https://hooks.example.com/in");
});

// One owner can't touch another's webhook, even knowing its id.
async function theirs() {
  const s = setup(), ava = s.owner("ava"), bo = s.owner("bo"), row = () => ({ ...s.raw.prepare("SELECT url, events, secret FROM webhooks WHERE id = 'wh_ava'").get() });
  return { ...s, ava, bo, row, was: row() };
}

test("another owner can't change a webhook", async () => {
  const s = await theirs();
  await refused(s.call(s.bo, "update_webhook", { id: "wh_ava", url: "https://bo.example.com/in", confirm: true }), /No such webhook/, 404);
  assert.deepEqual(s.row(), s.was);
});

test("another owner can't get a webhook a new signing secret", async () => {
  const s = await theirs();
  await refused(s.call(s.bo, "roll_webhook_secret", { id: "wh_ava", confirm: true }), /No such webhook/, 404);
  assert.deepEqual(s.row(), s.was);
});

async function delivery() {
  const { setup } = await import("../test/owner.fake.ts");
  const s = setup();
  s.owner("ava");
  s.insert("webhook_deliveries", { id: "d1", webhook_id: "wh_ava", user_id: "ava", event: "no_show", payload: "{}", next_at: 0, created_at: 0 });
  const { flushHooks } = await import("./webhooks.ts");
  const send = async (answer: Response) => {
    const real = globalThis.fetch;
    let how: RequestInit = {};
    globalThis.fetch = (async (_: unknown, init: RequestInit) => { how = init; return answer.clone(); }) as typeof fetch;
    s.raw.exec("UPDATE webhook_deliveries SET next_at = 0");
    try { await flushHooks(s.env); } finally { globalThis.fetch = real; }
    return how;
  };
  return { ...s, send };
}

test("a webhook isn't sent on to where its address points", async () => {
  const s = await delivery();
  assert.equal((await s.send(new Response(null, { status: 307, headers: { location: "http://169.254.169.254/" } }))).redirect, "manual");
});

test("a webhook is tried six times before it's given up", async () => {
  const s = await delivery(), row = () => ({ ...(s.raw.prepare("SELECT status, attempts FROM webhook_deliveries").get() as object) });
  for (let i = 0; i < 5; i++) await s.send(new Response("down", { status: 503 }));
  assert.deepEqual(row(), { status: "pending", attempts: 5 });
  await s.send(new Response("down", { status: 503 }));
  assert.deepEqual(row(), { status: "failed", attempts: 6 });
});
