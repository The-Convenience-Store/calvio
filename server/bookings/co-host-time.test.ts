// Finding the time of someone who joins other people's bookings reads only the bookings near the time asked about.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { day, setup } from "../test/team.fake.ts";
import { TAKES, takes } from "./booking.ts";

const HOUR = 3_600_000;

test("co-hosted bookings are looked up by time, not all of them", async () => {
  const s = await setup();
  const plan = s.raw.prepare(`EXPLAIN QUERY PLAN SELECT b.id FROM bookings b WHERE ${TAKES("b")}`).all(...takes('["cy"]', day(2), day(3))).map((r: any) => r.detail).join("\n");
  assert.match(plan, /booking_hosts \S*.*\(user_id=\? AND start_utc>\? AND start_utc<\?\)/, plan);
});

test("a joined booking takes a host's time, and takes the new time once it's moved", async () => {
  const s = await setup();
  await s.make({ mode: "collective" });
  await s.call(s.cy, "create_event_type", { slug: "own", title: "Own", minutes: 60 });
  const at = day(3) + 10 * HOUR, to = day(4) + 10 * HOUR;
  const free = async (start: number) => ((await s.web(`/api/slots?handle=cy&slug=own&days=1&from=${new Date(start - 10 * HOUR).toISOString()}`)).json.slots as number[]).includes(start);
  const made = await s.reserve(at);
  assert.equal(made.status, 201, made.text);
  assert.deepEqual([await free(at), await free(to)], [false, true]);
  const moved = await s.web(`/api/manage/${made.json.manage_url.split("/").pop()}/reschedule`, { start: to });
  assert.equal(moved.status, 200, moved.text);
  assert.deepEqual([await free(at), await free(to)], [true, false]);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM booking_hosts h JOIN bookings b ON b.id = h.booking_id WHERE h.start_utc IS NOT b.start_utc"), 0);
});

test("bookings joined before this step get their time from it", () => {
  const raw = new DatabaseSync(":memory:"), dir = join(import.meta.dirname, "../../migrations");
  const files = readdirSync(dir).sort(), step = files.findIndex((f) => f.startsWith("0010"));
  assert.ok(step > 0, "no step 0010");
  for (const f of files.slice(0, step)) raw.exec(readFileSync(join(dir, f), "utf8"));
  raw.exec(`PRAGMA foreign_keys = OFF;
    INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, status, created_at, manage_hash, guest_tz) VALUES ('b', 'e', 'ava', 5000, 9000, 'G', 'g@example.com', 'confirmed', 1, 'm', 'UTC');
    INSERT INTO booking_hosts (booking_id, user_id) VALUES ('b', 'cy');`);
  for (const f of files.slice(step)) raw.exec(readFileSync(join(dir, f), "utf8"));
  assert.equal((raw.prepare("SELECT start_utc AS s FROM booking_hosts").get() as any).s, 5000);
});

// An empty start on a joined row would hide the booking and let the same person be booked again.
test("someone who joined a booking can't be booked again then, after a move, or when the row was written as before this step", async () => {
  const s = await setup();
  const team = await s.make({ mode: "collective" });
  await s.call(s.cy, "create_event_type", { slug: "own", title: "Own", minutes: 60 });
  const own = async (start: number) => { const r = await s.web("/api/book", { handle: "cy", slug: "own", start, name: "Other", email: `other${start}@example.com` }); return r.status === 201 ? "booked" : r.json.error; };
  const taken = "That time is no longer open";
  // A week apart: a row left at its old time is only missed once the new one is more than a day away.
  const at = day(3) + 10 * HOUR, to = day(10) + 10 * HOUR, before = day(17) + 10 * HOUR;
  const made = await s.reserve(at);
  assert.equal(made.status, 201, made.text);
  assert.equal(await own(at), taken);
  assert.equal((await s.web(`/api/manage/${made.json.manage_url.split("/").pop()}/reschedule`, { start: to })).status, 200);
  assert.equal(await own(to), taken);
  assert.equal(await own(at), "booked");
  // The two statements older code writes, with no start on the joined row.
  s.raw.prepare("INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, status, created_at, manage_hash, guest_tz) VALUES ('old', ?, 'ava', ?, ?, 'G', 'g@example.com', 'confirmed', 1, 'old', 'UTC')").run(team.id, before, before + HOUR);
  s.raw.prepare("INSERT INTO booking_hosts (booking_id, user_id) SELECT id, ? FROM bookings WHERE id = ?").run("cy", "old");
  assert.equal(await own(before), taken);
});
