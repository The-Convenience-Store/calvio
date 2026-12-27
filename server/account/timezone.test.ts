// A host's timezone: saved only when it is sent, and bookings already made never move with it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runTool } from "../assistant/mcp.ts";
import { setup } from "../test/owner.fake.ts";

test("changing the host's timezone leaves every booking's time and guest zone as they were", async () => {
  const s = setup(), ava = s.owner("ava");
  s.raw.exec("UPDATE users SET timezone = 'Asia/Calcutta'");
  const et = await runTool(s.env, ava, "create_event_type", { title: "Intro", slug: "intro-2", minutes: 30 }) as any;
  const start = Date.UTC(2030, 0, 7, 9);
  s.insert("bookings", { id: "b1", event_type_id: et.id, user_id: "ava", start_utc: start, end_utc: start + 1_800_000, guest_name: "Guest", guest_email: "guest@example.com", created_at: 0, guest_tz: "Europe/Berlin" });
  const booking = () => s.raw.prepare("SELECT * FROM bookings").all();
  const zone = () => (s.raw.prepare("SELECT timezone FROM users WHERE id = 'ava'").get() as any).timezone;
  const before = booking(), now = () => ({ ...s.raw.prepare("SELECT * FROM users WHERE id = 'ava'").get() as any });

  // Saving something else keeps the id exactly as it was, old name and all.
  await runTool(s.env, now(), "update_profile", { name: "Ava L" });
  assert.equal(zone(), "Asia/Calcutta");
  await runTool(s.env, now(), "update_profile", { timezone: "America/New_York" });
  assert.equal(zone(), "America/New_York");
  assert.deepEqual(booking(), before);
});
