import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../index.ts";
import { setup } from "../test/owner.fake.ts";

test("no visitor's address is kept: a keyed hash that changes daily, gone within 48 hours", async () => {
  const s = setup(), ava = s.owner("ava");
  await s.call(ava, "create_event_type", { slug: "free", title: "Chat", minutes: 30 });
  const visit = () => s.req("/api/slots?handle=ava&slug=free&days=1", { headers: { "cf-connecting-ip": "203.0.113.77" } });
  const keys = () => s.raw.prepare("SELECT key FROM rate_limits WHERE key LIKE 'slots:%' ORDER BY key").all().map((r) => String(r.key));
  const dump = () => JSON.stringify(s.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => s.raw.prepare(`SELECT * FROM "${t.name}"`).all()));
  const run = async () => { const jobs: Promise<unknown>[] = []; await worker.scheduled({} as never, s.env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as never); await Promise.all(jobs); };
  const realNow = Date.now, noon = Math.floor(realNow() / 86_400_000) * 86_400_000 + 43_200_000;
  try {
    Date.now = () => noon;
    await visit(); await visit();
    assert.equal(keys().length, 1, "one visitor, one count");
    assert.ok(!dump().includes("203.0.113"), "the address is nowhere");
    const first = keys()[0];
    Date.now = () => noon + 86_400_000;
    await visit();
    assert.equal(keys().filter((k) => k !== first).length, 1, "the next day the same visitor looks like someone else");
    // With nobody visiting, the job alone clears both, 48 hours after the first visit.
    Date.now = () => noon + 2 * 86_400_000;
    await run();
    assert.ok(!keys().includes(first), "the old count is gone");
    assert.deepEqual(s.raw.prepare("SELECT day FROM ip_salts WHERE day < ?").all(Math.floor(Date.now() / 86_400_000)), [], "so are the old secrets");
  } finally { Date.now = realNow; }
});
