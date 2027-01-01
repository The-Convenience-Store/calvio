// A team page with 10 hosts and 5 calendar accounts each, under the outgoing calls one request may make.
import { test } from "node:test";
import assert from "node:assert/strict";
import { day, setup } from "../test/team.fake.ts";
import { seal } from "../shared/seal.ts";

const LIMIT = 50, HOUR = 3_600_000;

test("10 hosts with 5 accounts each: books on the second try, and never over a busy time", async (t) => {
  const w = await setup({ TOKEN_KEY: "11".repeat(32), GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "y", GOOGLE_TOKEN_URL: "https://g.test/token", GOOGLE_API_URL: "https://g.test" });
  const hosts = ["ava", "bo", "cy", "d", "e", "f", "g", "h", "i", "j"];
  for (const id of hosts.slice(3)) {
    w.raw.prepare("INSERT INTO users (id, handle, name, email, timezone, account_sub) VALUES (?, ?, ?, ?, 'UTC', ?)").run(id, id, id, id + "@example.com", "sub_" + id);
    for (let d = 0; d < 7; d++) w.raw.prepare("INSERT INTO availability (user_id, weekday, start_min, end_min) VALUES (?, ?, 540, 1020)").run(id, d);
    w.raw.prepare("INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, 'member', 0)").run(w.t.id, id);
  }
  await w.make({ host_ids: hosts, mode: "collective" });
  for (const id of hosts) for (let a = 0; a < 5; a++)
    w.raw.prepare("INSERT INTO calendar_connections (id, user_id, account_email, refresh_token_enc, access_expires, created_at) VALUES (?, ?, ?, ?, 0, ?)")
      .run(`c_${id}_${a}`, id, `${id}${a}@example.com`, await seal(w.env, `${id}${a}`), a);
  const cold = () => w.raw.exec("UPDATE calendar_connections SET access_expires = 0");
  // The very last account asked is the one that is busy at 11, so it's the one a run-out would leave unasked.
  const busy = { start: day(2) + 11 * HOUR, end: day(2) + 12 * HOUR };
  let calls = 0;
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (url: string, init: any) => {
    if (++calls > LIMIT) throw new Error("Too many subrequests.");
    if (String(url).endsWith("/token")) return Response.json({ access_token: new URLSearchParams(init.body).get("refresh_token"), expires_in: 3600 });
    if (String(url).endsWith("/freeBusy")) return Response.json({ calendars: { primary: { busy: init.headers.authorization === "Bearer j4" ? [{ start: new Date(busy.start).toISOString(), end: new Date(busy.end).toISOString() }] : [] } } });
    return Response.json({ id: "ev" + calls, attendees: [] });
  });
  const ask = <T>(run: () => Promise<T>) => { calls = 0; return run(); };
  const page = () => ask(() => w.web(`/api/slots?handle=team%2Fstudio-one&slug=intro&days=1&from=${new Date(day(2)).toISOString()}`));

  assert.equal((await page()).status, 503, "a cold first read needs 100 calls");
  const again = await page();
  assert.equal(again.status, 200, "the sign-ins renewed the first time are kept");
  assert.ok(!again.json.slots.includes(busy.start));

  cold();
  for (const answer of [503, 400]) assert.equal((await ask(() => w.reserve(busy.start))).status, answer, "the busy time is never booked");
  assert.equal(w.n("SELECT COUNT(*) n FROM bookings"), 0);

  cold();
  const free = day(2) + 14 * HOUR;
  assert.equal((await ask(() => w.reserve(free))).status, 503);
  assert.equal((await ask(() => w.reserve(free))).status, 201);
});
