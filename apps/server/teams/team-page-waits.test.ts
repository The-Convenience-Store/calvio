// A team's booking page reads the team once, and the rest together.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setup } from "../test/team.fake.ts";

/** Holds every database call until none is left to start, and counts how often that happens. */
async function waits(path: string) {
  const s = await setup();
  await s.make();
  await s.web(path);
  let held: (() => void)[] = [], n = 0, done = false;
  const db = s.env.DB, hold = <T>(run: () => Promise<T>) => new Promise<void>((go) => held.push(go)).then(run);
  const wrap = (x: any): any => ({ x, bind: (...a: unknown[]) => wrap(x.bind(...a)), first: () => hold(() => x.first()), all: () => hold(() => x.all()), run: () => hold(() => x.run()) });
  s.env.DB = { prepare: (sql: string) => wrap(db.prepare(sql)), batch: (list: any[]) => hold(() => db.batch(list.map((l) => l.x))) };
  const got = s.web(path).finally(() => (done = true));
  while (!done) {
    await new Promise((r) => setTimeout(r, 50));
    if (!held.length) continue;
    n++;
    held.splice(0).forEach((go) => go());
  }
  assert.equal((await got).status, 200);
  return n;
}

test("how often a team's booking page waits for the database", async () => {
  const path = "/team/studio-one/intro";
  assert.equal(Math.min(await waits(path), await waits(path), await waits(path)), 5);
});
