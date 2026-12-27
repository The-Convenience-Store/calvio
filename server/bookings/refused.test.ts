// A request over its limit is refused without writing, so one address hammering can't spend the database's daily writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { guestRoom, overLimit } from "./booking.ts";
import { setup } from "../test/owner.fake.ts";

const count = (s: ReturnType<typeof setup>, key: string) => (s.raw.prepare("SELECT n FROM rate_limits WHERE key = ?").get(key) as { n: number }).n;
const writes = (s: ReturnType<typeof setup>) => (s.raw.prepare("SELECT total_changes() AS n").get() as { n: number }).n;

test("once over, a request writes nothing and is still over", async () => {
  const s = setup(), tries: boolean[] = [];
  for (let i = 0; i < 4; i++) tries.push(await overLimit(s.env.DB, "k", 3));
  assert.deepEqual(tries, [false, false, false, true]);
  const before = writes(s);
  for (let i = 0; i < 50; i++) assert.equal(await overLimit(s.env.DB, "k", 3), true, "no row back means over");
  assert.equal(writes(s) - before, 0);
});

test("a count with no limit goes on counting, though D1 takes Infinity as nothing", async () => {
  const s = setup(), real = s.env.DB.prepare;
  // A bound number goes to D1 as JSON, where Infinity is null.
  s.env.DB.prepare = (sql: string) => { const st = real(sql), bind = st.bind; st.bind = (...a: unknown[]) => bind(...a.map((v) => (v === Infinity ? null : v))); return st; };
  for (let i = 0; i < 3; i++) await guestRoom(s.env.DB, "g@example.com", 1);
  const key = (s.raw.prepare("SELECT key FROM rate_limits").get() as { key: string }).key;
  assert.equal(count(s, key), 3);
});

// The bot check against a stand-in: only the token "passed" passes.
async function checked(run: () => Promise<void>) {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => String(input) === "https://challenges.cloudflare.com/turnstile/v0/siteverify"
    ? Response.json({ success: (init!.body as URLSearchParams).get("response") === "passed" }) : real(input, init)) as typeof fetch;
  try { await run(); } finally { globalThis.fetch = real; }
}
const ON = { TURNSTILE_SITE_KEY: "site", TURNSTILE_SECRET: "secret" };
const post = (s: ReturnType<typeof setup>, path: string, body: unknown) =>
  s.req(path, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "10.0.0.9" }, body: JSON.stringify(body) });

test("with the bot check on, only a guest who passed it joins a waitlist", () => checked(async () => {
  const s = setup(ON), u = s.owner("ava");
  await s.call(u, "create_event_type", { slug: "coach", title: "Coach", minutes: 30, waitlist: true });
  const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const join = (turnstile?: string) => post(s, "/api/waitlist", { handle: "ava", slug: "coach", name: "Gia", email: "gia@example.com", from: day, to: day, timezone: "UTC", turnstile });
  for (const t of [undefined, "failed"]) assert.equal((await join(t)).status, 403);
  assert.equal((s.raw.prepare("SELECT COUNT(*) AS n FROM waitlist_entries").get() as { n: number }).n, 0);
  assert.equal((await join("passed")).status, 200);
}));

test("with the bot check on, only a guest who passed it answers a poll", () => checked(async () => {
  const s = setup(ON), u = s.owner("ava"), day = Math.floor(Date.now() / 86_400_000) * 86_400_000 + 3 * 86_400_000;
  const et = await s.call(u, "create_event_type", { slug: "chat", title: "Chat", minutes: 30 });
  const poll = await s.call(u, "create_poll", { event_type_id: et.id, times: [new Date(day + 36_000_000).toISOString(), new Date(day + 122_400_000).toISOString()] });
  const vote = (turnstile?: string) => post(s, "/api/poll/" + poll.url.split("/poll/")[1], { name: "Cy", email: "cy@example.com", timezone: "UTC", choices: { [poll.options[0].id]: "yes", [poll.options[1].id]: "no" }, turnstile });
  for (const t of [undefined, "failed"]) assert.equal((await vote(t)).status, 403);
  assert.equal((await vote("passed")).status, 201);
}));
