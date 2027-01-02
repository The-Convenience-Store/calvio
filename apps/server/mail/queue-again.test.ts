// One database error while a change's mails and webhooks are queued mustn't lose them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, HOUR, setup } from "../test/owner.fake.ts";
import * as B from "../bookings/booking.ts";
import { notify } from "./email.ts";

globalThis.fetch = (async (u: any) => { throw new Error("no network here: " + u); }) as typeof fetch;
console.error = (...a) => { if (process.env.DBG) process.stdout.write("DBG " + a.join(" ").slice(0, 300) + "\n"); };
const settle = () => new Promise((r) => setTimeout(r, 100));

/** An owner with a webhook, a calendar and Zoom. */
async function world(event: Record<string, unknown> = {}) {
  const s = setup();
  const ask = () => async () => {};
  const cal: any = { createEvent: async () => { await ask()(); return { id: "e1", meetUrl: null }; }, moveEvent: ask(), deleteEvent: ask(), forgetEvent: ask(), setGuests: ask(),
    busy: async () => [], zoom: { create: async () => undefined, move: ask(), remove: ask() } };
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
  return { ...s, cal, user, book, row, later, mails, hooks, onCalendar };
}

/** One database error as the named rows are queued. Returns how to end it. */
function failQueue(w: Awaited<ReturnType<typeof world>>, table: "emails" | "webhook_deliveries") {
  const real = w.env.DB.prepare.bind(w.env.DB);
  w.env.DB.prepare = ((sql: string) => { if (sql.startsWith("INSERT OR IGNORE INTO " + table)) throw new Error("database down"); return real(sql); }) as typeof real;
  return () => { w.env.DB.prepare = real; };
}

for (const table of ["emails", "webhook_deliveries"] as const) test(`a database error while ${table} are queued for a cancel loses nothing`, async () => {
  const w = await world(), { id } = await w.book(), mend = failQueue(w, table);
  await B.cancelBooking(w.env.DB, w.cal, w.user(), id);
  await notify(w.env, "cancelled", id, { by: "owner" });
  await settle();
  mend();
  await w.later();
  await w.later(40);
  assert.deepEqual([w.mails("cancelled"), w.hooks("cancelled"), w.row(id).at], [1, 1, null]);
});

test("a database error while a new booking's webhook is queued loses nothing", async () => {
  const w = await world(), mend = failQueue(w, "webhook_deliveries"), { id } = await w.book();
  mend();
  await w.later();
  assert.deepEqual([w.mails("booked"), w.hooks("booked"), w.row(id).at], [1, 1, null]);
});

test("a database error while a run's cancel is queued keeps every meeting's note", async () => {
  const w = await world(), { id } = await w.book();
  w.insert("booking_series", { id: "s1", user_id: "ava", event_type_id: "et1", working_at: 0, every_weeks: 1, count: 2, created_at: 0 });
  w.raw.prepare("INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, manage_hash, status, created_at) SELECT 'b2', event_type_id, user_id, start_utc + 604800000, end_utc + 604800000, guest_name, guest_email, 'h2', status, created_at FROM bookings WHERE id = ?").run(id);
  w.raw.exec("DELETE FROM emails; DELETE FROM webhook_deliveries; UPDATE bookings SET series_id = 's1', status = 'cancelled', cancelled_by = 'owner', ics_seq = 1, calendar_tries = -1, calendar_retry_at = 1");
  const mend = failQueue(w, "webhook_deliveries");
  await w.later();
  mend();
  await w.later(40);
  await w.later(80);
  assert.deepEqual([w.mails("cancelled"), w.hooks("cancelled"), w.row(id).at, w.row("b2").at], [1, 2, null, null]);
});

test("a booking whose mail always fails stops being due", async () => {
  const w = await world(), { id } = await w.book();
  w.onCalendar(id);
  let calls = 0;
  w.cal.deleteEvent = async () => { calls++; };
  failQueue(w, "emails");
  await B.cancelBooking(w.env.DB, w.cal, w.user(), id);
  await notify(w.env, "cancelled", id, { by: "owner" });
  await settle();
  calls = 0;
  // A day and a half of the timer.
  for (let i = 1; i <= 220; i++) await w.later(11 * i);
  assert.equal(w.row(id).at, null);
  assert.ok(calls <= 1, "calendar work repeated " + calls + " times");
  assert.equal(w.hooks("cancelled"), 1);
});
