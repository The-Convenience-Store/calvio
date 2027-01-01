// Who may answer or make a booking, and what a guest gets before and after.
import { test } from "node:test";
import assert from "node:assert/strict";
import { day, setup } from "../test/team.fake.ts";

const H = 3_600_000;
const GUEST = { name: "Gia", email: "gia@example.com" };

test("a request waiting for approval gives no meeting link, and another owner can't decline it", async () => {
  const s = await setup(), at = day(3) + 10 * H;
  await s.call(s.ava, "create_event_type", { slug: "ask", title: "Ask", minutes: 60, requires_approval: true, location: { kind: "link", url: "https://meet.example.com/private" } });
  const r = await s.web("/api/book", { handle: "ava", slug: "ask", start: at, ...GUEST });
  assert.equal(r.status, 201, r.text);
  assert.doesNotMatch(r.text, /meet\.example\.com/);
  await assert.rejects(s.call(s.out, "decline_booking", { id: r.json.id, confirm: true }));
  assert.equal(s.n("SELECT COUNT(*) AS n FROM bookings WHERE status = 'pending'"), 1);
});

test("someone who may only view a team can't book for it", async () => {
  const s = await setup();
  await s.make({ mode: "collective" });
  const args = { team: "studio-one", slug: "intro", start: new Date(day(3) + 10 * H).toISOString(), ...GUEST, confirm: true };
  s.raw.exec("UPDATE team_members SET role = 'read_only' WHERE user_id = 'bo'");
  await assert.rejects(s.call(s.bo, "book", args), /only view this team/);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM bookings"), 0);
  await s.call(s.ava, "book", args);
  assert.ok(s.n("SELECT COUNT(*) AS n FROM bookings"), "the same call works for the team's owner");
});

test("cancelling the rest of a run leaves a meeting that is past its cutoff", async () => {
  const s = await setup(), at = day(3) + 10 * H, starts = [at, at + 7 * 24 * H, at + 14 * 24 * H];
  await s.call(s.ava, "create_event_type", { slug: "run", title: "Run", minutes: 60, change_hours: 24, repeats: { every: [1], max: 4 } });
  const r = await s.web("/api/book", { handle: "ava", slug: "run", start: at, ...GUEST, repeat: { every_weeks: 1, starts } });
  assert.equal(r.status, 201, r.text);
  // The owner moved the first one, which frees it from the cutoff, and the second is now 20 hours away.
  const ids = (s.raw.prepare("SELECT id FROM bookings ORDER BY start_utc").all() as { id: string }[]).map((x) => x.id);
  const move = s.raw.prepare("UPDATE bookings SET start_utc = ?, end_utc = ? WHERE id = ?"), now = Date.now();
  s.raw.prepare("UPDATE bookings SET change_hours = NULL WHERE id = ?").run(ids[0]!);
  move.run(now + 2 * H, now + 3 * H, ids[0]!);
  move.run(now + 20 * H, now + 21 * H, ids[1]!);
  const c = await s.web(`/api/manage/${r.json.manage_url.split("/").pop()}/cancel`, { rest: true });
  assert.equal(c.status, 200, c.text);
  assert.deepEqual(ids.map((id) => (s.raw.prepare("SELECT status FROM bookings WHERE id = ?").get(id) as { status: string }).status), ["cancelled", "confirmed", "cancelled"]);
});

test("a single-use link to a removed event type opens nothing", async () => {
  const s = await setup();
  const et = await s.call(s.ava, "create_event_type", { slug: "one", title: "One", minutes: 30 });
  const { url } = await s.call(s.ava, "create_single_use_link", { event_type_id: et.id });
  const path = new URL(url).pathname;
  assert.equal((await s.web(path)).status, 200);
  s.raw.exec("UPDATE event_types SET active = 0");
  assert.equal((await s.web(path)).status, 404);
});
