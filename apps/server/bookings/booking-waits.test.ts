// A booking waits for the database as few times as it can, and everything it promises still holds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DAY, HOUR, setup } from "../test/owner.fake.ts";
import { seal } from "../shared/seal.ts";
import { cancelBooking, rescheduleBooking, retryCalendar } from "./booking.ts";
import { ownerCalendar } from "../calendar/calendar.ts";
import { METERS, UNLIMITED } from "../plan/plan.ts";

// Nothing leaves this file, not even an email still being sent when a test ends.
globalThis.fetch = (async (u: any) => { throw new Error("no network here: " + u); }) as typeof fetch;

/** An owner with one event type. `hosted`: on a plan, with a Google calendar connected. */
async function owner(hosted = false, event: Record<string, unknown> = {}) {
  const s = setup(hosted ? { ACCOUNT_URL: "https://account.test", APP_ID: "a", PLATFORM: {}, GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "x", TOKEN_KEY: "11".repeat(32), GOOGLE_API_URL: "https://g.test" } : {});
  const events: string[] = [], before = globalThis.fetch;
  globalThis.fetch = (async (u: any, init: any) => {
    if (!String(u).startsWith("https://g.test")) return before(u, init);
    if (String(u).includes("freeBusy")) return Response.json({ calendars: Object.fromEntries(JSON.parse(init.body).items.map(({ id }: any) => [id, { busy: [] }])) });
    events.push(new URL(u).pathname);
    return Response.json({ id: "e" + events.length, hangoutLink: "https://meet.example/x" });
  }) as typeof fetch;
  s.owner("ava");
  s.raw.exec("DELETE FROM webhooks");
  s.insert("event_types", { id: "et1", user_id: "ava", slug: "intro", title: "Intro", minutes: 15, ...event });
  if (hosted) {
    s.raw.prepare("UPDATE users SET account_sub = 's', plan_json = ?, plan_at = ?").run(JSON.stringify({ name: "Pro", limits: {} }), Date.now() + 1e9);
    s.insert("calendar_connections", { id: "c1", user_id: "ava", account_email: "a@example.com", refresh_token_enc: await seal(s.env, "r"), access_token_enc: await seal(s.env, "a"), access_expires: Date.now() + 1e9, created_at: 1, busy_ids: '["primary"]', write_id: "primary" });
  }
  return { ...s, events };
}

const tomorrow = () => new Date((Math.floor(Date.now() / DAY) + 2) * DAY + 10 * HOUR).toISOString();
async function book(s: Awaited<ReturnType<typeof owner>>, email = "gia@example.com", start = tomorrow()) {
  const res = await s.req("/api/book", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "ava", slug: "intro", start, name: "Gia", email, timezone: "UTC", answers: [] }) });
  return { status: res.status, ...(await res.json() as { error?: string }) };
}
const later = () => new Date(Date.parse(tomorrow()) + 2 * HOUR).toISOString();
async function change(s: Awaited<ReturnType<typeof owner>>, token: string, action: "reschedule" | "cancel", body: object) {
  const res = await s.req(`/api/manage/${token}/${action}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { ...(await res.json() as { error?: string }), status: res.status };
}
const count = (s: Awaited<ReturnType<typeof owner>>, sql: string) => Number((s.raw.prepare(sql).get() as any).n);

/** Holds every database call until none is left to start, and counts how often that happens. */
async function waits(hosted: boolean, then?: "reschedule" | "cancel") {
  const s = await owner(hosted);
  // The one-in-a-hundred tidying of old limit counts would be a wait of its own.
  Math.random = () => 0.5;
  // The first request also makes what the Worker keeps, so it isn't counted.
  await s.req("/ava");
  // A guest's own change to a booking already made, from the link in their mail.
  const token = then && (await book(s) as { manage_url?: string }).manage_url!.split("/").pop();
  // Its mails and hooks are done with before anything is counted.
  if (then) await new Promise((r) => setTimeout(r, 200));
  let held: (() => void)[] = [], n = 0, done = false;
  const db = s.env.DB, hold = <T>(run: () => Promise<T>) => new Promise<void>((go) => held.push(go)).then(run);
  const wrap = (x: any): any => ({ x, bind: (...a: unknown[]) => wrap(x.bind(...a)), first: () => hold(() => x.first()), all: () => hold(() => x.all()), run: () => hold(() => x.run()) });
  s.env.DB = { prepare: (sql: string) => wrap(db.prepare(sql)), batch: (list: any[]) => hold(() => db.batch(list.map((l) => l.x))) };
  const got = (then ? change(s, token!, then, then === "reschedule" ? { start: later() } : {}) : book(s)).finally(() => (done = true));
  while (!done) {
    // Long enough for work that isn't the database, so a busy machine doesn't count a late call as a wait of its own.
    await new Promise((r) => setTimeout(r, 50));
    if (!held.length) continue;
    n++;
    held.splice(0).forEach((go) => go());
  }
  assert.equal((await got).status, then ? 200 : 201);
  return n;
}

test("how often a booking waits for the database", async () => {
  // A busy machine can split one wait into two, never join two into one. So the lowest of three counts is the true one.
  const lowest = async (hosted: boolean) => Math.min(await waits(hosted), await waits(hosted), await waits(hosted));
  assert.deepEqual({ own: await lowest(false), hosted: await lowest(true) }, { own: 11, hosted: 13 });
});

test("two at once for one time: one is booked, with one mail each way and one calendar entry", async () => {
  const s = await owner(true);
  const both = await Promise.all([book(s, "gia@example.com"), book(s, "hal@example.com")]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 400]);
  assert.match(both.find((r) => r.status === 400)!.error!, /time (was just taken|is no longer open)/);
  assert.equal(count(s, "SELECT COUNT(*) AS n FROM bookings"), 1);
  assert.equal(count(s, "SELECT COUNT(*) AS n FROM emails WHERE id LIKE 'booked:%'"), 2);
  assert.equal(s.events.length, 1);
  // Only the booked one counts against its guest.
  assert.equal(count(s, "SELECT COALESCE(SUM(n), 0) AS n FROM rate_limits WHERE key LIKE 'guest:%'"), 1);
});

test("what refuses a booking is still said in the same order", async () => {
  const s = await owner(false, { questions: JSON.stringify([{ id: "q1", label: "Company", type: "short", required: true }]) });
  s.insert("blocked_guests", { user_id: "ava", value: "gia@example.com", created_at: 0 });
  // Blocked comes before a missing answer.
  assert.match((await book(s)).error!, /couldn't make this booking/);
  assert.match((await book(s, "hal@example.com")).error!, /Company/);
  // Too many tries today comes before anything about the plan or the guest.
  s.raw.prepare("UPDATE rate_limits SET n = 1000 WHERE key LIKE 'day:%'").run();
  assert.match((await book(s)).error!, /tried to book many times today/);
});

test("a booking with a stale plan asks Platform once, though two checks want it at the same moment", async () => {
  const s = await owner(true);
  let asked = 0;
  // Room for everything: a meter a plan leaves out is none at all.
  s.env.PLATFORM.allowance = async () => (asked++, { plan: "pro", limits: Object.fromEntries(Object.keys(METERS).map((m) => [m, UNLIMITED])), status: "active" });
  s.raw.exec("UPDATE users SET plan_at = 0");
  const { status } = await book(s);
  assert.deepEqual({ status, asked }, { status: 201, asked: 1 });
});

test("how often a guest's move and cancel wait for the database", async () => {
  assert.deepEqual({ own: await waits(false, "reschedule"), hosted: await waits(true, "reschedule") }, { own: 10, hosted: 10 });
  assert.deepEqual({ own: await waits(false, "cancel"), hosted: await waits(true, "cancel") }, { own: 8, hosted: 10 });
});

test("a count that fails after a move doesn't end the request while the calendar is still moving", async () => {
  const s = await owner(true);
  const token = (await book(s) as { manage_url?: string }).manage_url!.split("/").pop()!;
  await new Promise((r) => setTimeout(r, 200));
  // A calendar that takes a moment, and a guest's count that fails at once.
  const answered: string[] = [], fake = globalThis.fetch;
  globalThis.fetch = (async (u: any, init: any) => {
    await new Promise((r) => setTimeout(r, 50));
    const res = await fake(u, init);
    if (String(u).includes("/events/")) answered.push(init?.method ?? "GET");
    return res;
  }) as typeof fetch;
  const db = s.env.DB;
  const failing = (x: any): any => ({ ...x, bind: (...a: unknown[]) => String(a[0]).startsWith("guest:") && a.length > 2 ? { first: async () => { throw new Error("count failed"); } } : x.bind(...a) });
  s.env.DB = { prepare: (sql: string) => (sql.startsWith("INSERT INTO rate_limits") ? failing(db.prepare(sql)) : db.prepare(sql)), batch: (l: any[]) => db.batch(l) };
  const quiet = console.error;
  console.error = () => {};
  try { assert.equal((await change(s, token, "reschedule", { start: later() })).status, 500); } finally { console.error = quiet; }
  assert.ok(answered.includes("PATCH"), "the calendar has answered by the time the request ends: " + answered);
});

for (const slow of ["calendar", "zoom"]) test(`two moves at once: a slow first ${slow} change can't leave it on a time the booking has left`, async () => {
  const s = await owner(true);
  await book(s);
  await new Promise((r) => setTimeout(r, 200));
  s.raw.exec(`UPDATE bookings SET location = '{"kind":"zoom","meeting_id":"9"}'`);
  const { id } = s.raw.prepare("SELECT id FROM bookings").get() as { id: string };
  const user = s.raw.prepare("SELECT * FROM users").get() as any;
  // The first change sent there takes a moment, so it lands after the second.
  const changes = (wait: boolean, at: number[]) => { let n = 0; return async (start: number) => { await new Promise((r) => setTimeout(r, wait && !n++ ? 200 : 0)); at.push(start); }; };
  const calendar: number[] = [], zoom: number[] = [], inCalendar = changes(slow === "calendar", calendar), inZoom = changes(slow === "zoom", zoom);
  const cal = { ...ownerCalendar(s.env), setGuests: undefined, moveEvent: async (_: unknown, __: string, start: number) => inCalendar(start), zoom: { move: async (_: unknown, __: string, start: number) => inZoom(start) } } as any;
  const first = rescheduleBooking(s.env.DB, cal, user, id, later(), "owner");
  await new Promise((r) => setTimeout(r, 50));
  await Promise.all([first, rescheduleBooking(s.env.DB, cal, user, id, new Date(Date.parse(later()) + HOUR).toISOString(), "owner")]);
  await retryCalendar(s.env.DB, cal, Date.now() + HOUR);
  const { start_utc } = s.raw.prepare("SELECT start_utc FROM bookings").get() as { start_utc: number };
  assert.deepEqual({ calendar: calendar.at(-1), zoom: zoom.at(-1) }, { calendar: start_utc, zoom: start_utc });
});

for (const [what, fails] of [["move", false], ["cancel", false], ["move", true], ["cancel", true]] as const) test(`a ${what} asks the calendar and Zoom at the same time${fails ? ", and a retry is noted when both fail" : ""}`, async () => {
  const s = await owner(true);
  await book(s);
  await new Promise((r) => setTimeout(r, 200));
  s.raw.exec(`UPDATE bookings SET location = '{"kind":"zoom","meeting_id":"9"}'`);
  const { id } = s.raw.prepare("SELECT id FROM bookings").get() as { id: string }, user = s.raw.prepare("SELECT * FROM users").get() as any;
  // Each answers only once the other has been asked too. One after the other would get stuck on the first.
  const asked: string[] = [];
  let both = () => {};
  const met = new Promise<void>((ok) => (both = ok));
  const call = (name: string) => async () => { if (asked.push(name) === 2) both(); await met; if (fails) throw new Error("down"); };
  const cal = { ...ownerCalendar(s.env), setGuests: undefined, moveEvent: call("calendar"), deleteEvent: call("calendar"), zoom: { move: call("zoom"), remove: call("zoom") } } as any;
  const quiet = console.error;
  if (fails) console.error = () => {};
  const done = (what === "move" ? rescheduleBooking(s.env.DB, cal, user, id, later(), "owner") : cancelBooking(s.env.DB, cal, user, id)).then(() => "done");
  const got = await Promise.race([done, new Promise((r) => setTimeout(r, 2000, "stuck after asking " + asked))]);
  console.error = quiet;
  assert.equal(got, "done");
  assert.deepEqual(asked.sort(), ["calendar", "zoom"]);
  // -2 is a failed call on a change that's still owed, -1 one that is only owed (calendar-work.ts).
  if (fails) assert.equal(count(s, "SELECT calendar_tries AS n FROM bookings"), -2);
});

for (const moved of [true, false]) test(`a retry writes the calendar ${moved ? "while a move lands, and notes another retry" : "with no move in between, and notes nothing"}`, async () => {
  const s = await owner(true);
  await book(s);
  await new Promise((r) => setTimeout(r, 200));
  s.raw.exec("UPDATE bookings SET calendar_tries = 1, calendar_retry_at = 1");
  let written = 0;
  const cal = { ...ownerCalendar(s.env), setGuests: undefined, moveEvent: async () => { written++; if (moved) s.raw.exec(`UPDATE bookings SET start_utc = start_utc + ${HOUR}, end_utc = end_utc + ${HOUR}`); } } as any;
  await retryCalendar(s.env.DB, cal);
  const { calendar_tries: tries, calendar_retry_at: again } = s.raw.prepare("SELECT calendar_tries, calendar_retry_at FROM bookings").get() as { calendar_tries: number; calendar_retry_at: number | null };
  assert.deepEqual({ written, tries, noted: again !== null }, { written: 1, tries: moved ? 1 : 0, noted: moved });
});

/** A booking whose calendar is a map of entries here. `during` runs `act` while the first write of that kind is on its way, and lets it land after. */
async function entries() {
  const s = await owner(true);
  await book(s);
  await new Promise((r) => setTimeout(r, 200));
  const { id, calendar_event_id: first, start_utc } = s.raw.prepare("SELECT * FROM bookings").get() as { id: string; calendar_event_id: string; start_utc: number };
  const at = new Map<string, { start?: number; guests?: string[] }>([[first, { start: start_utc, guests: ["gia@example.com"] }]]);
  let stuck: { kind: string; reached: () => void; go: Promise<void> } | undefined, made = 0;
  const send = async (kind: string) => { const g = stuck; if (g?.kind !== kind) return; stuck = undefined; g.reached(); await g.go; };
  const cal = { ...ownerCalendar(s.env), zoom: undefined,
    createEvent: async (_: unknown, __: unknown, b: { start_utc: number }) => { await send("add"); at.set("new" + ++made, { start: b.start_utc }); return { id: "new" + made, meetUrl: null }; },
    moveEvent: async (_: unknown, event: string, start: number) => { at.set(event, { ...at.get(event), start }); },
    setGuests: async (_: unknown, event: string, guests: { email: string }[]) => { await send("guests"); at.set(event, { ...at.get(event), guests: guests.map((g) => g.email) }); },
    deleteEvent: async (_: unknown, event: string) => { at.delete(event); } } as any;
  const during = async (kind: string, write: () => Promise<unknown>, act: () => Promise<unknown>) => {
    let reached!: () => void, go!: () => void;
    const there = new Promise<void>((r) => (reached = r));
    stuck = { kind, reached, go: new Promise<void>((r) => (go = r)) };
    const writing = write();
    await there;
    await act();
    go();
    await writing;
    await retryCalendar(s.env.DB, cal, Date.now() + HOUR);
  };
  const user = s.raw.prepare("SELECT * FROM users WHERE id = 'ava'").get() as any;
  return { ...s, id, user, cal, at, during };
}

test("a cancel while a retry adds the entry doesn't leave it in the calendar", async () => {
  const s = await entries();
  s.raw.exec("UPDATE bookings SET calendar_event_id = NULL, calendar_tries = 1, calendar_retry_at = 1");
  s.at.clear();
  await s.during("add", () => retryCalendar(s.env.DB, s.cal), () => cancelBooking(s.env.DB, s.cal, s.user, s.id));
  assert.deepEqual([...s.at.keys()], []);
});

test("a cancel while a retry writes a shared entry doesn't leave that guest on it", async () => {
  const s = await entries();
  s.raw.exec(`INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, status, created_at, calendar_event_id, calendar_connection)
    SELECT 'b2', event_type_id, user_id, start_utc, end_utc, 'Bea', 'bea@example.com', status, created_at + 1, calendar_event_id, calendar_connection FROM bookings`);
  s.raw.exec(`UPDATE bookings SET calendar_tries = 1, calendar_retry_at = 1 WHERE id = '${s.id}'`);
  await s.during("guests", () => retryCalendar(s.env.DB, s.cal), () => cancelBooking(s.env.DB, s.cal, s.user, s.id));
  assert.deepEqual([...s.at.values()].map((e) => e.guests), [["bea@example.com"]]);
});

for (const what of ["move", "cancel"]) test(`a ${what} while another host takes the booking over reaches their new entry`, async () => {
  const s = await entries();
  s.owner("bo");
  const bo = s.raw.prepare("SELECT * FROM users WHERE id = 'bo'").get() as any;
  await s.during("add", () => rescheduleBooking(s.env.DB, s.cal, s.user, s.id, later(), "owner", { user: bo }),
    () => what === "move" ? rescheduleBooking(s.env.DB, s.cal, bo, s.id, new Date(Date.parse(later()) + HOUR).toISOString()) : cancelBooking(s.env.DB, s.cal, bo, s.id));
  const { start_utc } = s.raw.prepare("SELECT start_utc FROM bookings").get() as { start_utc: number };
  assert.deepEqual([...s.at.values()].map((e) => e.start), what === "move" ? [start_utc] : []);
});

test("a move that read the booking before its entry was saved still moves the entry and the Zoom meeting", async () => {
  const s = await entries();
  s.raw.exec("UPDATE bookings SET calendar_event_id = NULL");
  s.at.clear();
  const db = s.env.DB, zoom: number[] = [];
  // Both are saved between the move's first look and its change.
  const late = { ...db, prepare: (sql: string) => {
    if (sql.startsWith("UPDATE bookings SET start_utc")) s.raw.exec(`UPDATE bookings SET calendar_event_id = 'e1', location = '{"kind":"zoom","meeting_id":"9"}'`);
    return db.prepare(sql);
  }, batch: (list: any[]) => db.batch(list) } as any;
  await rescheduleBooking(late, { ...s.cal, zoom: { move: async (_: unknown, __: string, start: number) => { zoom.push(start); } } }, s.user, s.id, later());
  const { start_utc } = s.raw.prepare("SELECT start_utc FROM bookings").get() as { start_utc: number };
  assert.deepEqual({ calendar: s.at.get("e1")?.start, zoom: zoom.at(-1) }, { calendar: start_utc, zoom: start_utc });
});

test("what refuses a move is still said in the same order", async () => {
  const s = await owner(false);
  const token = (await book(s) as { manage_url?: string }).manage_url!.split("/").pop()!;
  const sql = (q: string, ...a: any[]) => s.raw.prepare(q).run(...a);
  const move = async (start: string) => (await change(s, token, "reschedule", { start })).error;
  // Everything wrong at once, then put right one at a time: the same time it has, a guest over their day, a deleted and group event.
  sql("UPDATE event_types SET active = 0, seats = 5");
  const rateKey = "guest:" + createHash("sha256").update("gia@example.com").digest("hex");
  sql("UPDATE rate_limits SET n = 1000 WHERE key = ?", rateKey);
  assert.match((await move(tomorrow()))!, /event type was deleted/);
  sql("UPDATE event_types SET active = 1");
  assert.match((await move(tomorrow()))!, /Group bookings can't be moved/);
  sql("UPDATE event_types SET seats = 1");
  assert.match((await move(tomorrow()))!, /already booked for/);
  // The guest's day comes before whether the time is open.
  const past = new Date(Date.now() - DAY).toISOString();
  assert.match((await move(past))!, /can't be made right now/);
  sql("DELETE FROM rate_limits WHERE key = ?", rateKey);
  assert.match((await move(past))!, /time has passed/);
  // The host's notice and limit on moves come before all of it.
  sql("UPDATE bookings SET moves_left = 0");
  assert.match((await move(past))!, /move|moved/i);
  sql("UPDATE bookings SET change_hours = 100000");
  assert.match((await change(s, token, "reschedule", { start: past })).error!, /hours|changes|closed/i);
  // A cancel inside the notice is refused before its reason is looked at.
  assert.match((await change(s, token, "cancel", { reason: "x".repeat(501) })).error!, /hours|changes|closed/i);
  sql("UPDATE bookings SET change_hours = NULL");
  assert.match((await change(s, token, "cancel", { reason: "x".repeat(501) })).error!, /500 characters/);
});
