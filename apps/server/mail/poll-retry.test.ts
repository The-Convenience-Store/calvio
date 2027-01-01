// A poll booked for several people shares one meeting. When the calendar is down at that moment, the retry has to make the same one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { approveBooking, bookPoll, cancelBooking, rescheduleBooking, retryCalendar, type Calendar } from "../bookings/booking.ts";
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

test("a group time with the owner's link: one who joins after a failed add joins the event that did get made", async () => {
  const s = setup(), ava = s.owner("ava"), db = s.env.DB;
  await s.call(ava, "create_event_type", { slug: "class", title: "Class", minutes: 30, seats: 5 });
  const et = s.raw.prepare("SELECT * FROM event_types WHERE slug = 'class'").get() as any, start = Math.ceil(Date.now() / HOUR) * HOUR + 24 * HOUR;
  const state = { down: false, made: 0 };
  const cal = { busy: async () => [], setGuests: async () => {},
    createEvent: async () => { if (state.down) throw new Error("calendar down"); return { id: "ev" + ++state.made, meetUrl: null }; } } as unknown as Calendar;
  const join = async (id: string, at: number) => {
    const b = { id, event_type_id: et.id, user_id: "ava", start_utc: start, end_utc: start + HOUR / 2, guest_name: id, guest_email: id + "@example.com", created_at: at, status: "pending", meet_url: "https://meet.example.com/ava" };
    s.insert("bookings", { ...b, scheduled_at: at });
    // Approving is the shortest way into addMeeting, which every booking goes through.
    await approveBooking(db, cal, ava, id);
  };
  const ids = () => s.raw.prepare("SELECT calendar_event_id AS e FROM bookings ORDER BY created_at").all().map((r: any) => r.e);

  state.down = true; await join("a", 1);
  state.down = false; await join("b", 2);
  await join("c", 3);
  assert.deepEqual([state.made, ids()], [1, [null, "ev1", "ev1"]]);
  await retryCalendar(db, cal, Date.now() + 24 * HOUR);
  assert.deepEqual([state.made, ids()], [1, ["ev1", "ev1", "ev1"]], "the first one's retry joins too");
});

test("a poll booking cut off at the calendar is finished by the timer, with one event for everyone", async () => {
  const t = await booked(), told: string[] = [];
  // The first run was fine up to the calendar, which never answers.
  t.s.raw.exec("DELETE FROM bookings; UPDATE polls SET status = 'open', option_id = NULL, closed_at = NULL");
  t.state.down = false;
  const et = { ...t.s.raw.prepare("SELECT * FROM event_types WHERE slug = 'team'").get() as any, location: null, questions: [] };
  void bookPoll(t.db, { ...t.cal, createEvent: () => new Promise<never>(() => {}) }, t.ava, et, { id: "opt_1", poll_id: "poll_1", start_utc: t.start },
    ["cyrus", "dana"].map((n) => ({ name: n, email: n + "@example.com", timezone: null })));
  await new Promise((r) => setTimeout(r, 100));
  for (const h of [1, 2]) await retryCalendar(t.db, t.cal, Date.now() + h * HOUR, async (kind, id) => { told.push(kind); t.s.raw.prepare("UPDATE bookings SET calendar_tries = 0, calendar_retry_at = NULL WHERE id = ? AND calendar_tries < 0").run(id); });
  assert.deepEqual(t.state.events, [BOTH]);
  assert.deepEqual(t.ids(), ["ev1", "ev1"]);
  assert.deepEqual(told, ["booked", "booked"], "each guest's mail and webhooks are still sent");
});
