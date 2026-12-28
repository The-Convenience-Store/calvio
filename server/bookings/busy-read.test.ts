import assert from "node:assert/strict";
import { test } from "node:test";
import { setup } from "../test/team.fake.ts";
import { TAKES, takes } from "./booking.ts";

const HOUR = 3_600_000;
/** A booking of Ava's own, put straight in the table. */
const put = (raw: any, type: string, user: string, start: number, end: number, id = "bk_" + start + user) =>
  raw.prepare("INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, status, created_at, manage_hash, guest_tz) VALUES (?, ?, ?, ?, ?, 'G', 'g@example.com', 'confirmed', ?, ?, 'UTC')")
    .run(id, type, user, start, end, Date.now(), id);

test("open times look up bookings by person, never everybody's by their status", async () => {
  const { env, make, slots } = await setup();
  await make();
  const asked: string[] = [], prepare = env.DB.prepare;
  env.DB.prepare = (sql: string) => (asked.push(sql), prepare(sql));
  await slots(7);
  const lookups = asked.filter((s) => /FROM bookings b/.test(s));
  assert.equal(lookups.length, 6, "one lookup and one for a booking being moved, for each of three hosts");
  const { DatabaseSync } = await import("node:sqlite"), { readFileSync, readdirSync } = await import("node:fs");
  const db = new DatabaseSync(":memory:"), dir = new URL("../../migrations/", import.meta.url);
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  for (const sql of lookups) {
    const plan = db.prepare("EXPLAIN QUERY PLAN " + sql).all(...Array(sql.split("?").length - 1).fill("[]")).map((r: any) => r.detail).join("\n");
    assert.doesNotMatch(plan, /bookings_status_time|SCAN (b|bookings)\b/, plan);
  }
});

test("a booking that began before the range is still found: a meeting going on now is listed, and one 16 hours back is looked up", async () => {
  const { raw, make, call, ava } = await setup();
  await make({ host_ids: ["ava"] });
  const long = await call(ava, "create_event_type", { slug: "long", title: "Long", minutes: 480, buffer_after: 240 }), now = Date.now();
  put(raw, long.id, "ava", now - 7 * HOUR, now + HOUR, "bk_going");
  assert.deepEqual((await call(ava, "list_bookings")).map((b: any) => b.id), ["bk_going"]);
  // 8 hours long, 4 of buffer after it and 4 before the time being asked about: the furthest back one can start and still be in the way.
  const at = now - 7 * HOUR + 16 * HOUR;
  assert.equal(raw.prepare(`SELECT b.id FROM bookings b WHERE ${TAKES("b")}`).all(...takes('["ava"]', at, at + HOUR)).length, 1);
});

test("ten hosts' times are read well inside the free plan's 50 queries", async () => {
  const { raw, env, t, make, slots } = await setup();
  const more = Array.from({ length: 7 }, (_, i) => "h" + i);
  for (const id of more) {
    raw.prepare("INSERT INTO users (id, handle, name, email, timezone, account_sub) VALUES (?, ?, ?, ?, 'UTC', ?)").run(id, id, id, id + "@example.com", "sub_" + id);
    raw.prepare("INSERT INTO availability (user_id, weekday, start_min, end_min) SELECT ?, weekday, start_min, end_min FROM availability WHERE user_id = 'ava'").run(id);
    raw.prepare("INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)").run(t.id, id, Date.now());
  }
  await make({ host_ids: ["ava", "bo", "cy", ...more] });
  let queries = 0;
  const { prepare, batch } = env.DB;
  let inside = false;
  env.DB.prepare = (sql: string) => {
    const count = (s: any): any => ({ ...s, bind: (...a: unknown[]) => count(s.bind(...a)), first: () => (queries += inside ? 0 : 1, s.first()), all: () => (queries += inside ? 0 : 1, s.all()), run: () => (queries += inside ? 0 : 1, s.run()) });
    return count(prepare(sql));
  };
  env.DB.batch = async (all: any[]) => { queries++; inside = true; try { return await batch(all); } finally { inside = false; } };
  assert.ok((await slots(7)).length > 0);
  assert.ok(queries <= 15, `${queries} queries`);
});

test("a host whose times can't be read is named in the log, and the others' still show", async (c) => {
  const { raw, make, slots } = await setup();
  await make();
  // A calendar account that can't be opened stops that host's times and nobody else's.
  raw.prepare("INSERT INTO calendar_connections (user_id, refresh_token_enc, created_at) VALUES ('bo', 'nonsense', 0)").run();
  const logged = c.mock.method(console, "error", () => {});
  assert.ok((await slots(1)).length > 0);
  assert.ok(logged.mock.calls.some((l) => l.arguments.includes("bo")), "bo is named");
});

test("moving a booking checks that one booking, not the host's whole history", async () => {
  const { env, make, slots, raw } = await setup();
  await make({ host_ids: ["ava"] });
  const asked: string[] = [], prepare = env.DB.prepare;
  env.DB.prepare = (sql: string) => (asked.push(sql), prepare(sql));
  await slots(7);
  const one = asked.find((s) => /FROM bookings b WHERE b\.id = \?/.test(s))!;
  const plan = raw.prepare("EXPLAIN QUERY PLAN " + one).all(...Array(one.split("?").length - 1).fill("[]")).map((r: any) => r.detail).join("\n");
  assert.doesNotMatch(plan, /bookings_user_time/, plan);
});
