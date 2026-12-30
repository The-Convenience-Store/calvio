// Whose turn it is in a team that shares bookings out: the fewest this month first, then the order the hosts were chosen in.
import assert from "node:assert/strict";
import { test } from "node:test";
import { day, setup } from "../test/team.fake.ts";

const HOUR = 3_600_000;

async function team() {
  const s = await setup();
  const et = await s.make();
  const asked: string[] = [], prepare = s.env.DB.prepare;
  s.env.DB.prepare = (sql: string) => (asked.push(sql), prepare(sql));
  let n = 0;
  const past = (user: string, status = "confirmed", created = Date.now(), type = et.id) => {
    const id = "old_" + ++n, at = day(-200) + n * HOUR;
    s.raw.prepare("INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, status, created_at, manage_hash, guest_tz) VALUES (?, ?, ?, ?, ?, 'G', 'g@example.com', ?, ?, ?, 'UTC')")
      .run(id, type, user, at, at + HOUR, status, created, id);
  };
  const next = async () => {
    const made = await s.reserve(day(3) + 10 * HOUR + n * 24 * HOUR);
    assert.equal(made.status, 201, made.text);
    return (s.raw.prepare("SELECT user_id AS u FROM bookings WHERE id = ?").get(made.json.id) as any).u;
  };
  return { ...s, et, asked, past, next };
}

test("the fewest bookings this month goes first; old, cancelled and personal ones don't count", async () => {
  const t = await team();
  const own = await t.call(t.cy, "create_event_type", { slug: "own", title: "Own", minutes: 30 });
  t.past("ava"); t.past("ava"); t.past("bo"); t.past("bo", "pending"); t.past("cy");
  t.past("cy", "cancelled"); t.past("cy", "confirmed", day(-70)); t.past("cy", "confirmed", Date.now(), own.id);
  assert.equal(await t.next(), "cy");
});

test("as many each: the order they were chosen in", async () => {
  const t = await team();
  t.past("ava");
  assert.equal(await t.next(), "bo");
});

test("counting whose turn it is reads the hosts' bookings, not everybody's", async () => {
  const t = await team();
  await t.next();
  const sql = t.asked.find((q) => /COUNT\(\*\) AS n FROM bookings b JOIN event_types/.test(q))!;
  const plan = t.raw.prepare("EXPLAIN QUERY PLAN " + sql).all(...Array(sql.split("?").length - 1).fill("[]")).map((r: any) => r.detail).join("\n");
  assert.match(plan, /bookings_user_created \(user_id=\? AND created_at>\?\)/, plan);
});
