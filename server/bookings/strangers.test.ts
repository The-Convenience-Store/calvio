// What someone without an account can and can't do: a day's tries, and the names they type.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runTool } from "../assistant/mcp.ts";
import { DAY, setup } from "../test/owner.fake.ts";
import { oddName, VISITOR_TRIES_PER_DAY } from "./booking.ts";

async function host(more: object = {}) {
  const s = setup(), ava = s.owner("ava");
  const run = (tool: string, args: Record<string, unknown> = {}) => runTool(s.env, ava, tool, args) as Promise<any>;
  await run("create_event_type", { slug: "chat", title: "Chat", minutes: 30, ...more });
  const post = async (path: string, body: object, ip = "203.0.113.1") => {
    const r = await s.req(path, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify(body) });
    return { ...(await r.json() as any), status: r.status };
  };
  const { slots } = await (await s.req(`/api/slots?handle=ava&slug=chat&from=${new Date(Date.now() + DAY).toISOString()}&days=14`)).json() as { slots: number[] };
  /** As if the minute's limit had passed, leaving the day's. */
  const nextMinute = () => s.raw.exec("DELETE FROM rate_limits WHERE key NOT LIKE 'day:%'");
  /** The busiest visitor's count today. */
  const used = () => (s.raw.prepare("SELECT MAX(n) AS n FROM rate_limits WHERE key LIKE 'day:ava:%'").get() as { n: number }).n;
  return { ...s, run, post, slots, nextMinute, used };
}

test("each meeting of a repeating booking counts against the visitor's day, once it's booked", async () => {
  const s = await host({ repeats: { every: [1], max: 26 }, max_days_ahead: 365 });
  const starts = Array.from({ length: 26 }, (_, i) => s.slots[0] + i * 7 * DAY), who = { handle: "ava", slug: "chat", name: "Gia", email: "gia@example.com" };
  const book = () => s.post("/api/book", { ...who, start: starts[0], repeat: { every_weeks: 1, starts } });
  const other = await s.post("/api/book", { ...who, start: starts[5], email: "other@example.com" }, "198.51.100.7");
  assert.equal(other.status, 201);
  assert.equal((await book()).status, 409);
  assert.equal(s.used(), 1, "a run that didn't happen costs one try");
  s.raw.exec("DELETE FROM bookings");
  assert.equal((await book()).status, 201, "and can be tried again");
  assert.equal(s.used(), 2 + 25);
  assert.equal((await s.post("/api/book", { ...who, start: s.slots[1] })).status, 429);
});

test("a stranger's name can't hold a web address, on a booking, a waitlist or a poll", async () => {
  for (const name of ["see http://x.test", "www.win.example", "win.example.com", "Gia t.me/abc", "claim.TOP now"]) assert.ok(oddName(name), name);
  for (const name of ["Gia", "J.R. Smith", "St.John", "Anne-Marie O'Neil", "Dr. Li Jr.", "Zoë", "Ma.de Lourdes"]) assert.ok(!oddName(name), name);
  const s = await host({ waitlist: true });
  const who = { name: "win.example.com", email: "gia@example.com" };
  const made = await s.run("create_poll", { event_type_id: (s.raw.prepare("SELECT id FROM event_types").get() as { id: string }).id, times: [s.slots[0], s.slots[1]].map((t) => new Date(t).toISOString()) });
  const poll = made.url.split("/poll/")[1] as string;
  const day = (d: number) => new Date(Date.now() + d * DAY).toISOString().slice(0, 10);
  for (const [path, body] of [["/api/book", { handle: "ava", slug: "chat", start: s.slots[1], ...who }],
    ["/api/waitlist", { handle: "ava", slug: "chat", from: day(2), to: day(3), ...who }],
    ["/api/poll/" + poll, { choices: {}, ...who }]] as const) {
    const no = await s.post(path, body);
    assert.equal(no.error, "Name looks wrong", path);
  }
});

test("one visitor can answer a poll only so often in a day, and another still can", async () => {
  const s = await host();
  const made = await s.run("create_poll", { event_type_id: (s.raw.prepare("SELECT id FROM event_types").get() as { id: string }).id, times: [s.slots[0], s.slots[1]].map((t) => new Date(t).toISOString()) });
  const poll = made.url.split("/poll/")[1] as string, option = (s.raw.prepare("SELECT id FROM poll_options").get() as { id: string }).id;
  const vote = (n: number, ip?: string) => (s.nextMinute(), s.post("/api/poll/" + poll, { name: "Gia", email: `g${n}@example.com`, choices: { [option]: "yes" } }, ip));
  for (let n = 0; n < VISITOR_TRIES_PER_DAY; n++) assert.equal((await vote(n)).status, 201);
  assert.equal((await vote(99)).status, 429);
  s.nextMinute();
  assert.equal((await s.post("/api/poll/%" + poll.charCodeAt(0).toString(16) + poll.slice(1), { name: "Gia", email: "g98@example.com", choices: {} })).status, 429, "however the link is spelled");
  assert.equal((await vote(100, "198.51.100.7")).status, 201);
});
