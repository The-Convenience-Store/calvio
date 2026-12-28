// A booking waits for the database as few times as it can, and everything it promises still holds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, HOUR, setup } from "../test/owner.fake.ts";
import { seal } from "../shared/seal.ts";
import { METERS, UNLIMITED } from "../plan/plan.ts";

// Nothing leaves this file, not even an email still being sent when a test ends.
globalThis.fetch = (async (u: any) => { throw new Error("no network here: " + u); }) as typeof fetch;

/** An owner with one event type. `hosted`: on a plan, with a Google calendar connected. */
async function owner(hosted = false, event: Record<string, unknown> = {}) {
  const s = setup(hosted ? { ACCOUNT_URL: "https://account.test", APP_ID: "a", PLATFORM: {}, GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "x", TOKEN_KEY: "11".repeat(32), GOOGLE_API_URL: "https://g.test" } : {});
  const events: string[] = [], before = globalThis.fetch;
  globalThis.fetch = (async (u: any, init: any) => {
    if (!String(u).startsWith("https://g.test")) return before(u, init);
    if (String(u).includes("freeBusy")) return Response.json({ calendars: Object.fromEntries(JSON.parse(init.body).items.map(({ id }: any) => [id, { busy: [] }])) });
    events.push(new URL(u).pathname);
    return Response.json({ id: "e" + events.length, hangoutLink: "https://meet.example/x" });
  }) as typeof fetch;
  s.owner("ava");
  s.raw.exec("DELETE FROM webhooks");
  s.insert("event_types", { id: "et1", user_id: "ava", slug: "intro", title: "Intro", minutes: 15, ...event });
  if (hosted) {
    s.raw.prepare("UPDATE users SET account_sub = 's', plan_json = ?, plan_at = ?").run(JSON.stringify({ name: "Pro", limits: {} }), Date.now() + 1e9);
    s.insert("calendar_connections", { id: "c1", user_id: "ava", account_email: "a@example.com", refresh_token_enc: await seal(s.env, "r"), access_token_enc: await seal(s.env, "a"), access_expires: Date.now() + 1e9, created_at: 1, busy_ids: '["primary"]', write_id: "primary" });
  }
  return { ...s, events };
}

const tomorrow = () => new Date((Math.floor(Date.now() / DAY) + 2) * DAY + 10 * HOUR).toISOString();
async function book(s: Awaited<ReturnType<typeof owner>>, email = "gia@example.com", start = tomorrow()) {
  const res = await s.req("/api/book", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "ava", slug: "intro", start, name: "Gia", email, timezone: "UTC", answers: [] }) });
  return { status: res.status, ...(await res.json() as { error?: string }) };
}
const count = (s: Awaited<ReturnType<typeof owner>>, sql: string) => Number((s.raw.prepare(sql).get() as any).n);

/** Holds every database call until none is left to start, and counts how often that happens. */
async function waits(hosted: boolean) {
  const s = await owner(hosted);
  // The one-in-a-hundred tidying of old limit counts would be a wait of its own.
  Math.random = () => 0.5;
  // The first request also makes what the Worker keeps, so it isn't counted.
  await s.req("/ava");
  let held: (() => void)[] = [], n = 0, done = false;
  const db = s.env.DB, hold = <T>(run: () => Promise<T>) => new Promise<void>((go) => held.push(go)).then(run);
  const wrap = (x: any): any => ({ x, bind: (...a: unknown[]) => wrap(x.bind(...a)), first: () => hold(() => x.first()), all: () => hold(() => x.all()), run: () => hold(() => x.run()) });
  s.env.DB = { prepare: (sql: string) => wrap(db.prepare(sql)), batch: (list: any[]) => hold(() => db.batch(list.map((l) => l.x))) };
  const got = book(s).finally(() => (done = true));
  while (!done) {
    // Long enough for work that isn't the database, so a busy machine doesn't count a late call as a wait of its own.
    await new Promise((r) => setTimeout(r, 50));
    if (!held.length) continue;
    n++;
    held.splice(0).forEach((go) => go());
  }
  assert.equal((await got).status, 201);
  return n;
}

test("how often a booking waits for the database", async () => {
  assert.deepEqual({ own: await waits(false), hosted: await waits(true) }, { own: 12, hosted: 13 });
});

test("two at once for one time: one is booked, with one mail each way and one calendar entry", async () => {
  const s = await owner(true);
  const both = await Promise.all([book(s, "gia@example.com"), book(s, "hal@example.com")]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 400]);
  assert.match(both.find((r) => r.status === 400)!.error!, /time (was just taken|is no longer open)/);
  assert.equal(count(s, "SELECT COUNT(*) AS n FROM bookings"), 1);
  assert.equal(count(s, "SELECT COUNT(*) AS n FROM emails WHERE id LIKE 'booked:%'"), 2);
  assert.equal(s.events.length, 1);
  // Only the booked one counts against its guest.
  assert.equal(count(s, "SELECT COALESCE(SUM(n), 0) AS n FROM rate_limits WHERE key LIKE 'guest:%'"), 1);
});

test("what refuses a booking is still said in the same order", async () => {
  const s = await owner(false, { questions: JSON.stringify([{ id: "q1", label: "Company", type: "short", required: true }]) });
  s.insert("blocked_guests", { user_id: "ava", value: "gia@example.com", created_at: 0 });
  // Blocked comes before a missing answer.
  assert.match((await book(s)).error!, /couldn't make this booking/);
  assert.match((await book(s, "hal@example.com")).error!, /Company/);
  // Too many tries today comes before anything about the plan or the guest.
  s.raw.prepare("UPDATE rate_limits SET n = 1000 WHERE key LIKE 'day:%'").run();
  assert.match((await book(s)).error!, /tried to book many times today/);
});

test("a booking with a stale plan asks Platform once, though two checks want it at the same moment", async () => {
  const s = await owner(true);
  let asked = 0;
  // Room for everything: a meter a plan leaves out is none at all.
  s.env.PLATFORM.allowance = async () => (asked++, { plan: "pro", limits: Object.fromEntries(Object.keys(METERS).map((m) => [m, UNLIMITED])), status: "active" });
  s.raw.exec("UPDATE users SET plan_at = 0");
  const { status } = await book(s);
  assert.deepEqual({ status, asked }, { status: 201, asked: 1 });
});
