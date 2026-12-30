// A busy hour: the every-minute run has to stay inside the database's limit on queries, and lose no reminder when it doesn't.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runTool } from "../assistant/mcp.ts";
import { HOUR, DAY, setup } from "../test/owner.fake.ts";
import worker from "../index.ts";

const GUESTS = 500, LIMIT = 500;

async function busy() {
  const s = setup(), ava = s.owner("ava");
  const et = await runTool(s.env, ava, "create_event_type", { slug: "chat", title: "Chat", minutes: 30 }) as { id: string };
  const now = Date.now();
  for (let i = 0; i < GUESTS; i++) s.insert("bookings", { id: "bk_" + i, event_type_id: et.id, user_id: "ava", start_utc: now + 2 * HOUR + i * 1000, end_utc: now + 3 * HOUR + i * 1000,
    guest_name: "Gia", guest_email: `g${i}@example.com`, created_at: now - 3 * DAY, scheduled_at: now - 3 * DAY, origin: "https://book.test" });
  const sent: string[] = [], problems: string[] = [];
  globalThis.fetch = (async (_: unknown, init?: RequestInit) => { sent.push(...[JSON.parse(String(init!.body)).to].flat()); return Response.json({ id: "e" }); }) as typeof fetch;
  console.error = (...a: unknown[]) => void problems.push(a.map(String).join(" "));
  // Every call that reaches the database counts once, a batch too. From `cut` on they fail, as when the run is out of queries.
  let used = 0, cut = Infinity;
  const spend = () => { if (++used >= cut) throw new Error("too many queries"); };
  const { prepare, batch } = s.env.DB;
  const counted = (st: any): any => ({ st, bind: (...a: unknown[]) => counted(st.bind(...a)),
    first: async () => (spend(), st.first()), all: async () => (spend(), st.all()), run: async () => (spend(), st.run()) });
  s.env.DB.prepare = (sql: string) => counted(prepare(sql));
  s.env.DB.batch = async (all: any[]) => (spend(), batch(all.map((x) => x.st)));
  const run = async (stopAt = Infinity) => {
    used = 0; cut = stopAt;
    const work: Promise<unknown>[] = [];
    await worker.scheduled({ cron: "* * * * *" } as never, s.env, { waitUntil: (p: Promise<unknown>) => void work.push(p) } as never);
    await Promise.all(work);
    return used;
  };
  /** As if the claim on mails a cut run was sending had run out. */
  const later = () => s.raw.prepare("UPDATE emails SET next_at = 0 WHERE status = 'sending'").run();
  return { run, later, sent, problems };
}

test(`every run stays within ${LIMIT} queries and all ${GUESTS} guests are reminded within five runs, each once`, async (t) => {
  const s = await busy(), used: number[] = [];
  for (let n = 0; n < 5; n++) used.push(await s.run());
  t.diagnostic("queries per run: " + used.join(", "));
  assert.ok(Math.max(...used) <= LIMIT, used.join(", "));
  assert.equal(s.sent.length, GUESTS);
  assert.equal(new Set(s.sent).size, GUESTS);
  assert.deepEqual(s.problems, []);
});

test("a run cut off part way loses no reminder", async () => {
  for (const at of [5, 120, 215, 300]) {
    const s = await busy();
    await s.run(at);
    for (let n = 0; n < 8; n++) { s.later(); await s.run(); }
    assert.equal(new Set(s.sent).size, GUESTS, "cut at " + at);
    assert.ok(!s.problems.some((p) => p.includes("is not a function")), s.problems[0]);
  }
});
