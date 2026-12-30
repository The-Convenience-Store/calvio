import { test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../test/team.fake.ts";

test("the export has bookings, polls, the waitlist and notes", async () => {
  const s = await setup(), data = await s.call(s.ava, "export_data");
  assert.deepEqual(["bookings", "polls", "waitlist", "meeting_notes"].filter((k) => !(k in data)), []);
});
