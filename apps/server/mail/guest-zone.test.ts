// Times in a mail to someone the guest's side reads are in the guest's timezone, not the owner's.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runTool } from "../assistant/mcp.ts";
import { book, parsed } from "../bookings/booking.ts";
import { DAY, HOUR, setup } from "../test/owner.fake.ts";
import { notify } from "./email.ts";

/** A guest in Tokyo, booked at 10:00 UTC with an owner on UTC: 7:00 in the evening for the guest. */
async function tokyo() {
  const s = setup(), ava = s.owner("ava");
  const et = await runTool(s.env, ava, "create_event_type", { slug: "chat", title: "Chat", minutes: 30 }) as { id: string };
  const at = (Math.floor(Date.now() / DAY) + 3) * DAY + 10 * HOUR;
  const b = await book(s.env.DB, { busy: async () => [], createEvent: async () => null } as any, ava, parsed(s.raw.prepare("SELECT * FROM event_types WHERE id = ?").get(et.id) as any), { start: at, name: "Gia", email: "gia@example.com", timezone: "Asia/Tokyo" }, "link-key", true);
  const textTo = (to: string) => JSON.parse(String((s.raw.prepare("SELECT mail FROM emails WHERE to_addr = ?").get(to) as { mail: string }).mail)).text as string;
  return { ...s, b, at, textTo };
}

test("a colleague's mail gives the time in the guest's timezone", async () => {
  const s = await tokyo();
  s.insert("booking_guests", { booking_id: s.b.id, email: "co@example.com" });
  await notify(s.env, "booked", s.b.id, { origin: "https://book.test" });
  assert.match(s.textTo("co@example.com"), /7:00.+Asia\/Tokyo time/);
});

test("the guest is told to confirm by a time in their own timezone", async () => {
  const s = await tokyo();
  s.raw.prepare("UPDATE bookings SET release_at = ? WHERE id = ?").run(s.at - 4 * HOUR, s.b.id);
  await notify(s.env, "release", s.b.id, { origin: "https://book.test" });
  assert.match(s.textTo("gia@example.com"), /Confirm by [^.]*3:00/);
});
