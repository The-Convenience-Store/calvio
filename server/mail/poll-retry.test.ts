// A poll booked for several people shares one meeting. When the calendar is down at that moment, the retry has to make the same one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bookPoll, cancelBooking, rescheduleBooking, retryCalendar, type Calendar } from "../bookings/booking.ts";
import { HOUR, setup } from "../test/owner.fake.ts";

async function booked(location: unknown = null) {
  const s = setup(), ava = s.owner("ava"), db = s.env.DB;
  await s.call(ava, "create_event_type", { slug: "team", title: "Team chat", minutes: 30 });
  const et = { ...s.raw.prepare("SELECT * FROM event_types WHERE slug = 'team'").get() as any, location, questions: [] }, start = Math.ceil(Date.now() / HOUR) * HOUR + 24 * HOUR;
  s.insert("polls", { id: "poll_1", user_id: "ava", event_type_id: et.id, token: "t".repeat(32), title: "When?", created_at: 0 });
  const state = { down: true, events: [] as { title: string; on: string[] }[], deleted: [] as string[] };
  const say = () => { if (state.down) throw new Error("calendar down"); };
  const cal = { busy: async () => [],
    createEvent: async (_u: unknown, e: any, b: any) => { say(); state.events.push({ title: e.seats > 1 ? e.title : `${e.title} with ${b.guest_name}`, on: [b.guest_email] }); return { id: "ev" + state.events.length, meetUrl: null }; },
    setGuests: async (_u: unknown, id: string, guests: { email: string }[]) => { say(); state.events[Number(id.slice(2)) - 1]!.on = guests.map((g) => g.email).sort(); },
    moveEvent: async () => say(), deleteEvent: async (_u: unknown, id: string) => { say(); state.deleted.push(id); } } as unknown as Calendar;
  const guests = ["cyrus", "dana"].map((n) => ({ name: n, email: n + "@example.com", timezone: null }));
  const made = await bookPoll(db, cal, ava, et, { id: "opt_1", poll_id: "poll_1", start_utc: start }, guests);
  const retry = async () => { state.down = false; for (const h of [24, 48]) await retryCalendar(db, cal, Date.now() + h * HOUR); };
  const ids = () => s.raw.prepare("SELECT calendar_event_id AS e FROM bookings ORDER BY guest_name").all().map((r: any) => r.e);
  return { s, ava, db, cal, state, made, retry, ids, start };
}
const BOTH = { title: "Team chat", on: ["cyrus@example.com", "dana@example.com"] };

test("the retry makes one shared event with everyone on it", async () => {
  const t = await booked();
  await t.retry();
  assert.deepEqual(t.state.events, [BOTH]);
  assert.deepEqual(t.ids(), ["ev1", "ev1"]);
});

test("the same with a link of the owner's own as the place", async () => {
  const t = await booked({ kind: "link", url: "https://meet.example.com/ava" });
  await t.retry();
  assert.deepEqual(t.state.events, [BOTH]);
  assert.deepEqual(t.ids(), ["ev1", "ev1"]);
});

test("after the retry it can't be moved, and cancelling takes each guest off and then the event away", async () => {
  const t = await booked();
  await t.retry();
  await assert.rejects(rescheduleBooking(t.db, t.cal, t.ava, t.made[0]!.id, t.start + HOUR, "owner"), /Group bookings can't be moved/);
  await cancelBooking(t.db, t.cal, t.ava, t.made[0]!.id);
  assert.deepEqual([t.state.events[0]!.on, t.state.deleted], [["dana@example.com"], []]);
  await cancelBooking(t.db, t.cal, t.ava, t.made[1]!.id);
  assert.deepEqual(t.state.deleted, ["ev1"]);
});

test("one cancelled before the retry leaves the others their event", async () => {
  const t = await booked();
  await cancelBooking(t.db, t.cal, t.ava, t.made[0]!.id);
  await t.retry();
  assert.deepEqual(t.state.events, [{ title: "Team chat", on: ["dana@example.com"] }]);
});
