// What the retry of a failed calendar move does to an entry's guest list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, HOUR, setup } from "../test/owner.fake.ts";
import { retryCalendar } from "./booking.ts";

/** Runs the retry for `booked` guests on one entry that holds `on`, and gives back who is on it afterwards. */
async function retried(type: Record<string, unknown>, on: string[], booked: string[]) {
  const s = setup(), start = Date.now() + 2 * DAY;
  s.owner("ava");
  s.insert("event_types", { id: "et1", user_id: "ava", slug: "intro", title: "Intro", minutes: 30, ...type });
  booked.forEach((email, i) => s.insert("bookings", { id: "b" + i, event_type_id: "et1", user_id: "ava", start_utc: start, end_utc: start + HOUR / 2, guest_name: "G", guest_email: email, status: "confirmed", created_at: i, manage_hash: "h" + i, calendar_event_id: "ev", ...(i === 0 && { calendar_retry_at: 1, calendar_tries: 1 }) }));
  let now = on;
  await retryCalendar(s.env.DB, { moveEvent: async () => {}, setGuests: async (_: unknown, __: string, guests: { email: string }[]) => { now = guests.map((g) => g.email); } } as any);
  return now;
}

test("a retried move keeps the guest the host added to a one-guest entry", async () => {
  const on = ["gia@example.com", "added@example.com"];
  assert.deepEqual(await retried({}, on, ["gia@example.com"]), on);
});

test("a retried move keeps the teammates of a collective event", async () => {
  const on = ["gia@example.com", "mate@example.com"];
  assert.deepEqual(await retried({ mode: "collective" }, on, ["gia@example.com"]), on);
});

test("a retried move still brings a group session's list up to date, with one guest or more", async () => {
  assert.deepEqual(await retried({ seats: 5 }, ["left@example.com"], ["gia@example.com"]), ["gia@example.com"]);
  assert.deepEqual(await retried({ seats: 5 }, [], ["gia@example.com", "noa@example.com"]), ["gia@example.com", "noa@example.com"]);
});

test("a retried move still brings a poll's shared entry up to date", async () => {
  assert.deepEqual(await retried({}, [], ["gia@example.com", "noa@example.com"]), ["gia@example.com", "noa@example.com"]);
});
