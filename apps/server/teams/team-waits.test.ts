// A team booking asks its busy hosts together, not one after another.
import assert from "node:assert/strict";
import { test } from "node:test";
import { seal } from "../shared/seal.ts";
import { day, setup } from "../test/team.fake.ts";

const HOUR = 3_600_000;

/** Ava, Bo and Cy, each with a Google calendar. Those named in `busy` have something on at the time asked for. */
async function team(busy: string[]) {
  const s = await setup({ GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "x", TOKEN_KEY: "11".repeat(32), GOOGLE_API_URL: "https://g.test" });
  await s.make();
  for (const id of ["ava", "bo", "cy"]) s.raw.prepare("INSERT INTO calendar_connections (id, user_id, account_email, refresh_token_enc, access_token_enc, access_expires, created_at, busy_ids, write_id) VALUES (?, ?, ?, ?, ?, ?, 1, ?, 'primary')")
    .run("c_" + id, id, id + "@example.com", await seal(s.env, "r"), await seal(s.env, id), Date.now() + 1e9, JSON.stringify(["cal_" + id]));
  const start = day(3) + 10 * HOUR;
  globalThis.fetch = (async (u: any, init: any) => {
    if (!String(u).includes("freeBusy")) return Response.json({ id: "e1" });
    return Response.json({ calendars: Object.fromEntries(JSON.parse(init.body).items.map(({ id }: any) => [id, { busy: busy.includes(id.slice(4)) ? [{ start: new Date(start).toISOString(), end: new Date(start + HOUR).toISOString() }] : [] }])) });
  }) as typeof fetch;
  return { ...s, start };
}

/** Holds every database and calendar call until none is left to start, and counts how often that happens. */
async function waits(busy: string[]) {
  const s = await team(busy);
  let held: (() => void)[] = [], n = 0, done = false;
  const hold = <T>(run: () => Promise<T>) => new Promise<void>((go) => held.push(go)).then(run);
  const db = s.env.DB, google = globalThis.fetch;
  const wrap = (x: any): any => ({ x, bind: (...a: unknown[]) => wrap(x.bind(...a)), first: () => hold(() => x.first()), all: () => hold(() => x.all()), run: () => hold(() => x.run()) });
  s.env.DB = { prepare: (sql: string) => wrap(db.prepare(sql)), batch: (list: any[]) => hold(() => db.batch(list.map((l) => l.x))) };
  globalThis.fetch = ((u: any, init: any) => hold(() => google(u, init))) as typeof fetch;
  const got = s.reserve(s.start).finally(() => (done = true));
  while (!done) {
    await new Promise((r) => setTimeout(r, 50));
    if (!held.length) continue;
    n++;
    held.splice(0).forEach((go) => go());
  }
  const res = await got;
  return { n, status: res.status, error: res.json.error as string | undefined, who: (s.raw.prepare("SELECT user_id AS u FROM bookings").get() as any)?.u as string | undefined };
}

test("busy hosts are asked together: a third one costs no more waiting than a second", async () => {
  const lowest = async (busy: string[]) => { const all = [await waits(busy), await waits(busy), await waits(busy)]; return { ...all[0], n: Math.min(...all.map((a) => a.n)) }; };
  const one = await lowest(["ava"]), two = await lowest(["ava", "bo"]), none = await lowest(["ava", "bo", "cy"]);
  assert.deepEqual([one.status, one.who, two.status, two.who, none.status, none.error], [201, "bo", 201, "cy", 400, "That time is no longer open"]);
  assert.equal(two.n, one.n);
  assert.ok(none.n < two.n, `all busy took ${none.n} waits, two busy ${two.n}`);
});
