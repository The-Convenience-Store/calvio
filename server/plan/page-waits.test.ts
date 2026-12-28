import { test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../test/owner.fake.ts";

/** A hosted owner with one event type, on a plan that allows this many. */
function hosted(eventTypes?: number) {
  const s = setup({ ACCOUNT_URL: "https://account.test", APP_ID: "a", PLATFORM: {}, GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "x", TOKEN_KEY: "11".repeat(32) });
  s.owner("ava");
  s.insert("event_types", { id: "et1", user_id: "ava", slug: "intro", title: "Intro call", minutes: 15 });
  const limits = eventTypes === undefined ? {} : { event_types: eventTypes };
  s.raw.prepare("UPDATE users SET account_sub = 's', plan_json = ?, plan_at = ?").run(JSON.stringify({ name: "Pro", limits }), Date.now() + 1e9);
  return s;
}

/** Holds every database call until none is left to start, and counts how often that happens. */
async function waitsFor(s: ReturnType<typeof hosted>, path: string) {
  let held: (() => void)[] = [], waits = 0, done = false;
  // The first request also makes what the Worker keeps, so it isn't counted.
  await s.req(path);
  const db = s.env.DB, hold = <T>(run: () => Promise<T>) => new Promise<void>((go) => held.push(go)).then(run);
  const wrap = (x: any): any => ({ x, bind: (...a: unknown[]) => wrap(x.bind(...a)), first: () => hold(() => x.first()), all: () => hold(() => x.all()), run: () => hold(() => x.run()) });
  s.env.DB = { prepare: (sql: string) => wrap(db.prepare(sql)), batch: (list: any[]) => hold(() => db.batch(list.map((l) => l.x))) };
  const res = s.req(path).finally(() => (done = true));
  while (!done) {
    await new Promise((r) => setTimeout(r, 5));
    if (!held.length) continue;
    waits++;
    held.splice(0).forEach((go) => go());
  }
  s.env.DB = db;
  return { status: (await res).status, waits };
}

/** One of the page's own reads fails: the list of connected calendars. */
function breakRead(s: ReturnType<typeof hosted>) {
  const prepare = s.env.DB.prepare;
  let tried = 0;
  const no = async () => { tried++; throw new Error("read failed"); };
  const bad: any = { bind: () => bad, first: no, all: no, run: no };
  s.env.DB.prepare = (sql: string) => (/FROM calendar_connections/.test(sql) ? bad : prepare(sql));
  return () => tried;
}

// Today's salt, the owner with the event type, then the plan and the page's reads at once. A plan with a limit has one more, the list of live types.
test("a hosted booking page checks the plan while it reads the page", async () => {
  assert.deepEqual(await waitsFor(hosted(), "/ava/intro"), { status: 200, waits: 3 });
  assert.deepEqual(await waitsFor(hosted(5), "/ava/intro"), { status: 200, waits: 4 });
});

test("a paused page wins when another read fails, and shows nothing of the event", async () => {
  const s = hosted(0);
  breakRead(s);
  const res = await s.req("/ava/intro"), text = await res.text();
  assert.equal(res.status, 404);
  assert.match(text, /Not taking bookings right now/);
  assert.doesNotMatch(text, /Intro call/);
});

test("a failed read still fails a page that isn't paused", async () => {
  const s = hosted(5), tried = breakRead(s);
  const res = await s.req("/ava/intro").catch(() => null);
  assert.ok(tried(), "the broken read was never asked");
  assert.notEqual(res?.status, 200);
});
