// A change cut off halfway is finished by a later run: calendar, Zoom, mails and webhooks, each once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, HOUR, setup } from "../test/owner.fake.ts";
import * as B from "./booking.ts";
import { CONFIRM_MAIL, NOTICE_MAIL } from "./base.ts";
import { releaseBooking } from "./confirmations.ts";
import { cancelRun } from "./series.ts";
import { notify } from "../mail/email.ts";

globalThis.fetch = (async (u: any) => { throw new Error("no network here: " + u); }) as typeof fetch;
console.error = (...a) => { if (process.env.DBG) process.stdout.write("DBG " + a.join(" ").slice(0, 300) + "\n"); };
const hang = () => new Promise<never>(() => {});
const settle = () => new Promise((r) => setTimeout(r, 100));

/** An owner with a webhook, a calendar and Zoom that note what they're asked. `fail` and `stop` name calls that fail or never answer. */
async function world(event: Record<string, unknown> = {}) {
  const s = setup(), asked: string[] = [], fail = new Set<string>(), stop = new Set<string>();
  const ask = (name: string) => async () => { if (stop.has(name)) await hang(); if (fail.has(name)) throw new Error("down"); asked.push(name); };
  const cal: any = { createEvent: async () => { await ask("create")(); return { id: "e1", meetUrl: null }; }, moveEvent: ask("move"), deleteEvent: ask("delete"), forgetEvent: ask("forget"), setGuests: ask("guests"),
    busy: async () => [], zoom: { create: async () => undefined, move: ask("zoom move"), remove: ask("zoom delete") } };
  s.owner("ava");
  s.raw.exec("DELETE FROM webhooks");
  s.insert("webhooks", { id: "wh1", user_id: "ava", url: "https://example.com/h", events: JSON.stringify(["booked", "requested", "declined", "rescheduled", "cancelled"]), secret: "x", created_at: 0 });
  s.insert("event_types", { id: "et1", user_id: "ava", slug: "intro", title: "Intro", minutes: 15, ...event });
  const user = () => s.raw.prepare("SELECT * FROM users WHERE id = 'ava'").get() as any;
  const book = async () => {
    const start = (Math.floor(Date.now() / DAY) + 3) * DAY + 10 * HOUR;
    const res = await s.req("/api/book", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "ava", slug: "intro", start, name: "Gia", email: "gia@example.com", timezone: "UTC" }) });
    await settle();
    return { id: ((await res.json()) as any).id as string, start };
  };
  const row = (id: string) => s.raw.prepare("SELECT calendar_tries AS tries, calendar_retry_at AS at FROM bookings WHERE id = ?").get(id) as any;
  /** The timer, some minutes on. */
  const later = async (minutes = 11) => { await B.retryCalendar(s.env.DB, cal, Date.now() + minutes * 60_000, (...a) => notify(s.env, ...a)); await settle(); };
  const mails = (kind: string) => (s.raw.prepare("SELECT COUNT(*) AS n FROM emails WHERE id LIKE ?").get(kind + ":%:guest") as any).n as number;
  const hooks = (event: string) => (s.raw.prepare("SELECT COUNT(*) AS n FROM webhook_deliveries WHERE event = ?").get(event) as any).n as number;
  const onCalendar = (id: string) => s.raw.prepare("UPDATE bookings SET calendar_event_id = 'e1' WHERE id = ?").run(id);
  return { ...s, cal, asked, fail, stop, user, book, row, later, mails, hooks, onCalendar };
}

test("a cancel cut off at the calendar is finished by the timer, once", async () => {
  const w = await world(), { id } = await w.book();
  w.onCalendar(id);
  w.stop.add("delete");
  void B.cancelBooking(w.env.DB, w.cal, w.user(), id);
  await settle();
  w.stop.clear();
  await w.later(1);
  assert.deepEqual(w.asked, [], "not while the first run may still be at it");
  await w.later();
  await w.later(40);
  assert.deepEqual([w.asked, w.mails("cancelled"), w.hooks("cancelled"), w.row(id).at], [["delete"], 1, 1, null]);
});

test("a cancel cut off after its mails and webhooks sends neither again", async () => {
  const w = await world(), { id } = await w.book();
  await B.cancelBooking(w.env.DB, w.cal, w.user(), id);
  await notify(w.env, "cancelled", id, { by: "owner" });
  await settle();
  assert.equal(w.row(id).at, null, "a finished one leaves no note");
  w.raw.prepare("UPDATE bookings SET calendar_tries = -1, calendar_retry_at = 1").run();
  await w.later();
  assert.deepEqual([w.mails("cancelled"), w.hooks("cancelled"), w.row(id).at], [1, 1, null]);
});

test("a calendar that fails in a cancel is still tried again, and nobody hears twice", async () => {
  const w = await world(), { id } = await w.book();
  w.onCalendar(id);
  w.fail.add("delete");
  await B.cancelBooking(w.env.DB, w.cal, w.user(), id);
  await notify(w.env, "cancelled", id, { by: "owner" });
  await settle();
  w.fail.clear();
  await w.later();
  assert.deepEqual([w.asked, w.mails("cancelled"), w.hooks("cancelled")], [["delete"], 1, 1]);
});

test("a decline and an expired request cut off are told", async () => {
  for (const end of [(w: any, id: string) => B.declineBooking(w.env.DB, w.user(), id), (w: any) => B.expireRequests(w.env.DB, Date.now() + 10 * DAY)]) {
    const w = await world({ requires_approval: 1 }), { id } = await w.book();
    await end(w, id);
    await w.later();
    assert.deepEqual([w.mails("declined"), w.hooks("declined")], [1, 1]);
  }
});

test("a move cut off at the calendar is finished and told", async () => {
  const w = await world(), { id, start } = await w.book();
  w.onCalendar(id);
  w.stop.add("move");
  void B.rescheduleBooking(w.env.DB, w.cal, w.user(), id, start + HOUR);
  await settle();
  w.stop.clear();
  await w.later();
  assert.deepEqual([w.asked.filter((a) => a !== "guests"), w.mails("moved"), w.hooks("rescheduled")], [["move"], 1, 1]);
});

test("a new booking cut off gets its entry, mails and webhook", async () => {
  const w = await world(), { id } = await w.book();
  // As it stands when the run stops right after the insert.
  w.raw.exec("DELETE FROM emails; DELETE FROM webhook_deliveries; UPDATE bookings SET calendar_tries = -1, calendar_retry_at = 1");
  await w.later();
  assert.deepEqual([w.asked, w.mails("booked"), w.hooks("booked"), w.row(id).at], [["create"], 1, 1, null]);
});

test("the insert itself leaves the note until the mails and webhooks are queued", async () => {
  const w = await world();
  const real = w.env.DB.batch.bind(w.env.DB);
  w.env.DB.batch = ((list: any[]) => (w.raw.prepare("SELECT 1 FROM bookings").get() ? hang() : real(list))) as typeof real;
  void w.book();
  const note = () => w.raw.prepare("SELECT calendar_tries AS t FROM bookings").get() as any;
  // Up to 5 seconds: a busy computer can take longer than one wait to get to the insert.
  for (let i = 0; i < 50 && !note(); i++) await settle();
  assert.equal(note().t, -1);
});

test("an old cancellation tried again for the calendar mails nobody", async () => {
  const w = await world(), { id } = await w.book();
  w.raw.prepare("UPDATE bookings SET status = 'cancelled', calendar_event_id = 'e1', calendar_tries = 0, calendar_retry_at = 1").run();
  await w.later();
  assert.deepEqual([w.asked, w.mails("cancelled"), w.hooks("cancelled"), w.row(id).at], [["delete"], 0, 0, null]);
});

test("a Zoom meeting that didn't move is tried again, and the calendar still moves", async () => {
  const w = await world(), { id } = await w.book();
  w.onCalendar(id);
  w.raw.prepare("UPDATE bookings SET location = ?, calendar_retry_at = 1").run(JSON.stringify({ kind: "zoom", meeting_id: "z1" }));
  w.fail.add("zoom move");
  await w.later();
  assert.deepEqual([w.asked.filter((a) => a !== "guests"), w.row(id).tries, w.row(id).at !== null], [["move"], 1, true]);
  w.fail.clear();
  await w.later(60);
  assert.deepEqual([w.asked.filter((a) => a !== "guests").slice(1), w.row(id).at], [["zoom move", "move"], null]);
});

test("a run's cancel cut off before its mail sends one mail, not one a meeting", async () => {
  const w = await world(), { id } = await w.book();
  w.insert("booking_series", { id: "s1", user_id: "ava", event_type_id: "et1", working_at: 0, every_weeks: 1, count: 2, created_at: 0 });
  w.raw.prepare("INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, manage_hash, status, created_at) SELECT 'b2', event_type_id, user_id, start_utc + 604800000, end_utc + 604800000, guest_name, guest_email, 'h2', status, created_at FROM bookings WHERE id = ?").run(id);
  w.raw.exec("UPDATE bookings SET series_id = 's1'");
  const batch = w.env.DB.batch.bind(w.env.DB);
  w.env.DB.batch = (() => hang()) as typeof batch;
  void cancelRun(w.env, w.user(), "s1", null, "owner");
  await settle();
  w.env.DB.batch = batch;
  await w.later();
  await w.later(60);
  assert.deepEqual([w.mails("cancelled"), w.row(id).at, w.row("b2").at], [1, null, null]);
});

test("a run's cancel cut off at the calendar takes every meeting off it", async () => {
  const w = await world(), { id } = await w.book();
  w.insert("booking_series", { id: "s1", user_id: "ava", event_type_id: "et1", working_at: 0, every_weeks: 1, count: 2, created_at: 0 });
  w.raw.prepare("INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, manage_hash, status, created_at) SELECT 'b2', event_type_id, user_id, start_utc + 604800000, end_utc + 604800000, guest_name, guest_email, 'h2', status, created_at FROM bookings WHERE id = ?").run(id);
  // As it stands when the run stops right after the cancel's own statement.
  w.raw.exec("DELETE FROM emails; DELETE FROM webhook_deliveries; UPDATE bookings SET series_id = 's1', calendar_event_id = 'ev_' || id, status = 'cancelled', cancelled_by = 'owner', ics_seq = 1, calendar_tries = -1, calendar_retry_at = 1");
  const gone: string[] = [];
  w.cal.deleteEvent = async (_u: unknown, event: string) => { gone.push(event); };
  await w.later();
  await w.later(60);
  assert.deepEqual([gone.sort(), w.mails("cancelled"), w.row(id).at, w.row("b2").at], [["ev_" + id, "ev_b2"].sort(), 1, null, null]);
});

test("a cancel cut off while the timer finishes the booking is still told", async () => {
  const w = await world(), { id } = await w.book();
  w.raw.exec("DELETE FROM emails; DELETE FROM webhook_deliveries; UPDATE bookings SET calendar_tries = -1, calendar_retry_at = 1");
  // Cancelled while the entry is being made, by a run that then stops.
  w.cal.createEvent = async () => { await B.cancelBooking(w.env.DB, w.cal, w.user(), id); return { id: "e1", meetUrl: null }; };
  await w.later();
  await w.later(60);
  assert.deepEqual([w.mails("booked"), w.mails("cancelled"), w.hooks("cancelled"), w.asked.filter((a) => a === "delete").length, w.row(id).at], [0, 1, 1, 1, null]);
});

test("an approval cut off gets its entry, mails and webhook", async () => {
  const w = await world({ requires_approval: 1 }), { id } = await w.book();
  w.stop.add("create");
  void B.approveBooking(w.env.DB, w.cal, w.user(), id);
  await settle();
  w.stop.clear();
  await w.later();
  assert.deepEqual([w.asked, w.mails("booked"), w.hooks("booked"), w.row(id).at], [["create"], 1, 1, null]);
});

test("a cancel cut off while the timer is sending keeps its own note", async () => {
  const w = await world(), { id } = await w.book();
  w.raw.exec("DELETE FROM emails; DELETE FROM webhook_deliveries; UPDATE bookings SET calendar_tries = -1, calendar_retry_at = 1");
  await B.retryCalendar(w.env.DB, w.cal, Date.now() + 60_000, async (...a) => { await B.cancelBooking(w.env.DB, w.cal, w.user(), id); await notify(w.env, ...a); });
  await settle();
  assert.equal(w.row(id).tries, -1);
  await w.later(60);
  assert.deepEqual([w.mails("cancelled"), w.hooks("cancelled"), w.row(id).at], [1, 1, null]);
});

test("a request declined while the timer is sending it keeps its note", async () => {
  const w = await world({ requires_approval: 1 }), { id } = await w.book();
  w.raw.prepare("UPDATE bookings SET calendar_tries = -1, calendar_retry_at = 1").run();
  // A decline doesn't count up ics_seq: only the status tells the two changes apart.
  await B.retryCalendar(w.env.DB, w.cal, Date.now() + 60_000, async (...a) => { await B.declineBooking(w.env.DB, w.user(), id); await notify(w.env, ...a); });
  await settle();
  assert.equal(w.row(id).tries, -1);
});

test("a release cut off at the calendar is finished by the timer, once", async () => {
  const w = await world(), { id } = await w.book();
  w.onCalendar(id);
  // A guest's booking that was asked twice and said nothing, its deadline just passed.
  w.raw.exec("UPDATE users SET email = 'ava@example.com'; UPDATE event_types SET confirm_hours = 48, release_hours = 24, release_since = 0");
  w.raw.exec("UPDATE bookings SET made_by = 'guest', release_at = 1");
  w.raw.prepare(`INSERT OR REPLACE INTO emails (id, to_addr, mail, next_at, created_at, status, delivery, delivery_at)
    SELECT m, 'gia@example.com', '{}', 0, 0, 'sent', 'delivered', 0 FROM (SELECT ${CONFIRM_MAIL} AS m FROM bookings b UNION ALL SELECT ${NOTICE_MAIL} FROM bookings b)`).run();
  w.stop.add("delete");
  void releaseBooking(w.env.DB, w.cal, w.user(), id, 1);
  await settle();
  w.stop.clear();
  await w.later();
  await w.later(40);
  assert.deepEqual([w.asked, w.mails("cancelled"), w.hooks("cancelled"), w.row(id).at], [["delete"], 1, 1, null]);
});

/** A booking on ava's calendar that bo takes over. `gone` lists the entries deleted, each by whose account. */
async function handover() {
  const w = await world(), { id, start } = await w.book(), gone: string[] = [];
  w.owner("bo");
  w.raw.exec("UPDATE users SET email = id || '@example.com'");
  w.onCalendar(id);
  const del = w.cal.deleteEvent;
  w.cal.deleteEvent = async (u: any, event: string) => { await del(); gone.push(u.id + " " + event); };
  const bo = () => w.raw.prepare("SELECT * FROM users WHERE id = 'bo'").get() as any;
  const move = () => B.rescheduleBooking(w.env.DB, w.cal, w.user(), id, start + HOUR, "owner", { user: bo() });
  /** The mail that tells ava someone else has it now. */
  const heard = () => (w.raw.prepare("SELECT COUNT(*) AS n FROM emails WHERE id LIKE '%:ava:owner'").get() as any).n as number;
  return { ...w, id, start, gone, bo, move, heard };
}

test("a handover cut off at the first host's calendar is finished by the timer, and they hear of it", async () => {
  const w = await handover();
  w.stop.add("delete");
  void w.move();
  await settle();
  w.stop.clear();
  await w.later();
  await w.later(40);
  assert.deepEqual([w.gone, w.asked.filter((a) => a === "create").length, w.heard(), w.row(w.id).at], [["ava e1"], 1, 1, null]);
});

test("a first host's entry that couldn't be deleted in a handover is tried again", async () => {
  const w = await handover();
  w.fail.add("delete");
  const moved = await w.move();
  assert.equal(moved.status, "confirmed");
  await notify(w.env, "moved", w.id, { by: "owner", from: { user: w.raw.prepare("SELECT * FROM users WHERE id = 'ava'").get() as any, event: "e1" } });
  await settle();
  w.fail.clear();
  await w.later();
  await w.later(40);
  assert.deepEqual([w.gone, w.heard(), w.row(w.id).at], [["ava e1"], 1, null]);
});

test("a booking back with its first host before the retry keeps the entry there", async () => {
  const w = await handover();
  w.fail.add("delete");
  await w.move();
  const ava = w.raw.prepare("SELECT * FROM users WHERE id = 'ava'").get() as any;
  await B.rescheduleBooking(w.env.DB, w.cal, w.bo(), w.id, w.start + 2 * HOUR, "owner", { user: ava });
  w.fail.clear();
  await w.later();
  await w.later(40);
  // bo's entry goes. ava's is the one in use again: a calendar names it after the booking.
  assert.deepEqual([w.gone.filter((g) => g.startsWith("ava")), w.gone.filter((g) => g.startsWith("bo"))], [[], ["bo e1"]]);
});

test("a guest can't move a booking the host approves each time, however the move is asked", async () => {
  const w = await world({ requires_approval: 1 }), { id, start } = await w.book();
  w.raw.exec("UPDATE bookings SET status = 'confirmed'");
  await assert.rejects(B.rescheduleBooking(w.env.DB, w.cal, w.user(), id, start + HOUR, "guest"), { status: 409, message: /approves each time/ });
  assert.equal((w.raw.prepare("SELECT start_utc FROM bookings").get() as any).start_utc, start);
  // The host still can.
  assert.equal((await B.rescheduleBooking(w.env.DB, w.cal, w.user(), id, start + HOUR, "owner")).status, "confirmed");
});
