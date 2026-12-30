import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { deleteAccount, exportData } from "../account/account.ts";
import { flush } from "../mail/email.ts";
import { seal } from "../calendar/google.ts";
import { DAY, HOUR, MIN, refused, setup } from "../test/owner.fake.ts";
import { bookRun, finishRuns } from "./series.ts";

const realFetch = globalThis.fetch, realNow = Date.now, realError = console.error, OK = { confirm: true };
// A Monday, so runs in these tests cross the end of October when clocks in Europe go back.
const NOW = Date.UTC(2026, 9, 5, 8), WEEK = 7 * DAY, day = (n: number, h = 10) => Date.UTC(2026, 9, 5 + n, h);
beforeEach(() => { globalThis.fetch = realFetch; Date.now = () => NOW; console.error = realError; });

async function shop(type: Record<string, unknown> = {}, tz = "UTC", over: Record<string, unknown> = {}) {
  const s = setup(over), ava = s.owner("ava");
  s.env.origin = "https://book.test";
  s.raw.prepare("UPDATE users SET timezone = ?").run(tz); ava.timezone = tz;
  s.raw.prepare("UPDATE webhooks SET events = ?").run(JSON.stringify(["booked", "cancelled"]));
  const et = await s.call(ava, "create_event_type", { slug: "coach", title: "Coaching", minutes: 60, repeats: { every: [1, 2], max: 8 }, ...type });
  let ip = 0;
  const from = async (path: string, body?: object) => {
    const r = await s.req(path, { ...(body ? { method: "POST", body: JSON.stringify(body) } : {}), headers: { "content-type": "application/json", "cf-connecting-ip": `10.0.${++ip >> 8}.${ip & 255}` } });
    const text = await r.text();
    return { status: r.status, text, body: (text.startsWith("{") ? JSON.parse(text) : {}) as any };
  };
  const plan = (start: number, count: number, every = 1, more = "handle=ava&slug=coach") => from(`/api/series?${more}&start=${start}&every=${every}&count=${count}`);
  const book = (starts: number[], a: object = {}, every = 1) => from("/api/book", { handle: "ava", slug: "coach", start: starts[0], repeat: { every_weeks: every, starts }, name: "Gia", email: "gia@example.com", timezone: "UTC", ...a });
  const one = (start: number, a: object = {}) => from("/api/book", { handle: "ava", slug: "coach", start, name: "Bo", email: "bo@example.com", ...a });
  const rows = () => s.raw.prepare("SELECT * FROM bookings ORDER BY start_utc").all() as any[];
  const live = () => rows().filter((b) => b.status === "confirmed").map((b) => b.start_utc);
  const mail = () => (s.raw.prepare("SELECT id, to_addr, mail FROM emails ORDER BY rowid").all() as any[]).map((m) => ({ id: m.id as string, to: m.to_addr as string, ...JSON.parse(m.mail) }));
  return { ...s, ava, et, from, plan, book, one, rows, live, mail };
}
const weeks = (n: number, first = day(1)) => Array.from({ length: n }, (_, i) => first + i * WEEK);

test("a guest books eight weeks in one go, each an ordinary booking, with one email", async () => {
  const s = await shop();
  assert.match((await s.from("/ava/coach")).text, /How often[\s\S]*Every week[\s\S]*Every 2 weeks/);
  const { dates } = (await s.plan(day(1), 8)).body;
  assert.deepEqual(dates, weeks(8).map((start) => ({ start, open: true })));
  const r = await s.book(weeks(8));
  assert.equal(r.status, 201, r.text);
  assert.deepEqual(r.body.starts, weeks(8));
  const all = s.rows();
  assert.deepEqual(all.map((b) => [b.start_utc, b.series_no, b.status]), weeks(8).map((w, i) => [w, i + 1, "confirmed"]));
  assert.equal(new Set(all.map((b) => b.series_id)).size, 1);
  const mails = s.mail();
  assert.deepEqual(mails.map((m) => m.to).sort(), ["ava@example.com", "gia@example.com"]);
  for (const m of mails) assert.equal(m.text.match(/2026, 10:00 AM/g)?.length, 8, "every date is in it");
  const ics = mails.find((m) => m.to === "gia@example.com")!.ics;
  assert.equal(ics.method, "PUBLISH");
  assert.equal(ics.body.match(/BEGIN:VEVENT/g).length, 8);
  assert.equal(new Set(ics.body.match(/UID:.*/g)).size, 8);
  assert.ok(!ics.body.includes("ATTENDEE"));
  const hooks = s.raw.prepare("SELECT payload FROM webhook_deliveries ORDER BY rowid").all() as any[];
  assert.deepEqual(hooks.map((h) => JSON.parse(h.payload).booking.series).map((x) => [x.number, x.of]), weeks(8).map((_, i) => [i + 1, 8]));
  const listed = await s.call(s.ava, "list_bookings");
  assert.deepEqual(listed.map((b: any) => b.series.number), [1, 2, 3, 4, 5, 6, 7, 8]);
  // Any meeting's private link shows them all.
  const page = await s.from(new URL(r.body.manage_url).pathname);
  assert.match(page.text, /Meeting 1 of 8/);
  const links = [...page.text.matchAll(/href="(\/manage\/[^"/]+)"/g)].map((m) => m[1]);
  assert.equal(links.length, 7);
  assert.match((await s.from(links[1])).text, /Meeting 3 of 8/);
  assert.equal((await exportData(s.env, s.ava)).repeating_bookings.length, 1);
});

test("the time stays the same where the owner is when the clocks change", async () => {
  const s = await shop({}, "Europe/London"), first = Date.UTC(2026, 9, 13, 9); // 10:00 in London, an hour ahead of UTC until the 25th
  const { dates } = (await s.plan(first, 4)).body;
  assert.deepEqual(dates.map((d: any) => new Date(d.start).toISOString().slice(0, 16)), ["2026-10-13T09:00", "2026-10-20T09:00", "2026-10-27T10:00", "2026-11-03T10:00"]);
  assert.equal((await s.book(dates.map((d: any) => d.start))).status, 201);
});

test("clashes are shown first, with what's free instead, and nothing is booked when one went meanwhile", async () => {
  const s = await shop();
  await s.one(day(8));
  await s.call(s.ava, "set_date_override", { date: "2026-10-20", windows: [] });
  const { dates } = (await s.plan(day(1), 4)).body;
  assert.deepEqual(dates.map((d: any) => [d.open, d.why]), [[true, undefined], [false, "taken"], [false, "taken"], [true, undefined]]);
  assert.ok(dates[1].others.includes(day(8, 11)) && !dates[1].others.includes(day(8)));
  assert.ok(dates[2].others.every((o: number) => Math.abs(o - day(15)) < 4 * DAY && new Date(o).getUTCDate() !== 20), "none on the day off");
  const no = await s.book(weeks(4));
  assert.equal(no.status, 409);
  assert.match(no.body.error, /Tuesday, October 13 at 10:00 AM and Tuesday, October 20 at 10:00 AM are no longer open\. Nothing is booked yet\./);
  assert.equal(s.rows().length, 1);
  // Moving one and leaving another out.
  const r = await s.book([day(1), day(8, 11), day(22)]);
  assert.equal(r.status, 201, r.text);
  assert.deepEqual(s.live(), [day(1), day(8), day(8, 11), day(22)]);
});

test("what makes no run is refused", async () => {
  const s = await shop();
  for (const bad of [[day(1), day(1, 12)], [day(8), day(1)], [day(1), day(4)], weeks(9), [day(1)]]) assert.equal((await s.book(bad)).status, 400, String(bad));
  assert.equal((await s.book(weeks(2), {}, 4)).status, 400, "every 4 weeks isn't offered");
  assert.equal((await s.plan(day(1), 9)).status, 400);
  assert.equal((await s.plan(NaN, 3)).status, 400);
  assert.equal(s.rows().length, 0);
  // Not offered at all on these, whatever was saved.
  for (const a of [{ requires_approval: true }, { seats: 5 }]) assert.equal((await s.call(s.ava, "update_event_type", { id: s.et.id, seats: 1, requires_approval: false, ...a, repeats: { every: [1], max: 4 }, confirm: true })).repeats, null);
  assert.equal((await s.plan(day(1), 3)).status, 400);
  await refused(s.call(s.ava, "update_event_type", { id: s.et.id, seats: 1, repeats: { every: [3], max: 4 } }), /every 1, 2 or 4 weeks/, 400);
  await refused(s.call(s.ava, "update_event_type", { id: s.et.id, repeats: { every: [1], max: 27 } }), /2 to 26/, 400);
  assert.ok(!(await s.from("/ava/coach")).text.includes("How often"));
});

test("two guests booking overlapping runs at once never double-book", async () => {
  const s = await shop();
  const [a, b] = await Promise.all([s.book(weeks(4)), s.book(weeks(4, day(1, 10) + 30 * MIN), { email: "zed@example.com" })]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409], a.text + b.text);
  assert.equal(s.live().length, 4);
  // The insert itself refuses too, when a time goes after the check.
  const { prepare } = s.env.DB; let slipped = false;
  s.env.DB.prepare = (sql: string) => {
    if (!slipped && sql.includes("WITH r AS") && sql.includes("INSERT")) { slipped = true; s.raw.prepare("UPDATE bookings SET start_utc = ?, end_utc = ? WHERE start_utc = ?").run(day(9, 15), day(9, 16), s.live()[1]); }
    return prepare(sql);
  };
  const c = await s.book(weeks(3, day(2, 15)), { email: "cy@example.com" });
  assert.equal(c.status, 409);
  assert.match(c.body.error, /Wednesday, October 14 at 3:00 PM is no longer open/);
  assert.equal(s.live().length, 4);
});

test("the daily cap, notice, booking window, plan and buffers each stop a run", async () => {
  const s = await shop({ daily_cap: 1, min_notice: 48 * 60, max_days_ahead: 20, buffer_after: 30 });
  assert.deepEqual((await s.plan(day(1), 4)).body.dates.map((d: any) => d.why), ["soon", undefined, undefined, "ahead"]);
  await s.one(day(10, 15));
  const { dates } = (await s.plan(day(3), 3)).body;
  assert.deepEqual(dates.map((d: any) => d.why), [undefined, "taken", undefined]);
  assert.equal((await s.book(weeks(3, day(3)))).status, 409);
  assert.equal(s.live().length, 1);

  const p = await shop(), type = (await p.call(p.ava, "list_event_types"))[0], full = new Error("full") as any;
  const go = (max: number, guest: boolean) => bookRun(p.env, p.ava, type, { start: day(1), name: "Gia", email: "gia@example.com", repeat: { every_weeks: 1, starts: weeks(4) } }, { every: [1], max: 8 }, guest, { room: { max, full } });
  await refused(go(3, true), /can't take that many bookings this month/, 409);
  await refused(go(3, false), /room for 3 more bookings this month, and this needs 4/, 402);
  await assert.rejects(go(0, true), (e) => e === full);
  assert.equal(p.rows().length, 0);
  assert.equal((await go(4, true)).bookings.length, 4);
});

test("one guest can't fill a day with runs", async (t) => {
  // The limits count by the clock's minute, so the clock stands still.
  const at = Date.now();
  t.mock.method(Date, "now", () => at);
  const s = await shop();
  assert.equal((await s.book(weeks(3))).status, 201);
  assert.equal((await s.book(weeks(3, day(2)))).status, 201);
  assert.equal((await s.book(weeks(3, day(3)))).status, 429);
});

test("cancelling this one and the later ones keeps the earlier ones", async () => {
  const s = await shop();
  const r = await s.book(weeks(3)), first = new URL(r.body.manage_url).pathname;
  const links = [...(await s.from(first)).text.matchAll(/href="(\/manage\/[^"/]+)"/g)].map((m) => m[1]);
  Date.now = () => day(8, 2); // 8 hours before the second one
  assert.match((await s.from(links[0])).text, /This one and the one after it/);
  const c = await s.from("/api" + links[0] + "/cancel", { rest: true, reason: "Moving away" });
  assert.equal(c.body.cancelled, 2, c.text);
  assert.deepEqual(s.live(), [day(1)]);
  const mails = s.mail().filter((m) => m.id.startsWith("cancelled:"));
  assert.equal(mails.length, 2, "one each for the guest and the owner");
  for (const m of mails) assert.match(m.text, /October 13[\s\S]*October 20/);
  assert.match(mails.find((m) => m.to === "ava@example.com")!.text, /Moving away/);
  assert.equal((await s.from("/api" + links[0] + "/cancel", { rest: true })).status, 409);
});

test("cancelling or moving one leaves the others", async () => {
  const s = await shop(), r = await s.book(weeks(3)), first = new URL(r.body.manage_url).pathname;
  assert.equal((await s.from("/api" + first + "/reschedule", { start: day(2, 14) })).status, 200);
  assert.deepEqual(s.live(), [day(2, 14), day(8), day(15)]);
  assert.equal((await s.from("/api" + first + "/cancel", {})).status, 200);
  assert.deepEqual(s.live(), [day(8), day(15)]);
});

test("an AI sees every date first, books nothing without a yes, and cancels the rest the same way", async () => {
  const s = await shop();
  await s.call(s.ava, "book", { slug: "coach", start: new Date(day(8)).toISOString(), name: "Bo", email: "bo@example.com", ...OK });
  const ask = { slug: "coach", start: new Date(day(1)).toISOString(), name: "Gia", email: "gia@example.com", repeat: { every_weeks: 1, count: 3 } };
  const first = await s.call(s.ava, "book", ask);
  assert.deepEqual([first.dates.map((d: any) => d.open), first.not_open], [[true, false, true], 1]);
  await refused(s.call(s.ava, "book", { ...ask, ...OK }), /1 of these dates isn't open/);
  assert.equal(s.rows().length, 1);
  const starts = [day(1), day(9), day(15)].map((d) => new Date(d).toISOString());
  assert.equal((await s.call(s.ava, "book", { ...ask, repeat: { ...ask.repeat, starts } })).dates, starts);
  const done = await s.call(s.ava, "book", { ...ask, repeat: { ...ask.repeat, starts }, ...OK });
  assert.equal(done.bookings.length, 3);
  assert.equal(s.rows().filter((b) => b.series_id && b.made_by === "owner").length, 3);
  const [run] = await s.call(s.ava, "list_series");
  assert.deepEqual([run.id, run.left, run.dates.length], [done.series_id, 3, 3]);
  const what = await s.call(s.ava, "cancel_series", { id: run.id, from: done.bookings[1].id });
  assert.equal(what.cancel.length, 2);
  assert.equal(s.live().length, 4);
  assert.equal((await s.call(s.ava, "cancel_series", { id: run.id, from: done.bookings[1].id, ...OK })).cancelled, 2);
  assert.deepEqual(s.live(), [day(1), day(8)]);
  const eve = s.owner("eve");
  await refused(s.call(eve, "cancel_series", { id: run.id, ...OK }), /No series with that id/, 404);
  assert.deepEqual(await s.call(eve, "list_series"), []);
});

test("a run cut short is finished by the next scheduled job, once", async () => {
  const s = await shop();
  await s.book(weeks(3));
  s.raw.exec("UPDATE booking_series SET ready_at = NULL; DELETE FROM emails; DELETE FROM webhook_deliveries");
  await finishRuns(s.env, NOW + MIN);
  assert.equal(s.mail().length, 0, "it may still be running");
  await finishRuns(s.env, NOW + HOUR); await finishRuns(s.env, NOW + 2 * HOUR);
  assert.equal(s.mail().length, 2);
  assert.equal((s.raw.prepare("SELECT COUNT(*) AS n FROM webhook_deliveries").get() as any).n, 3);
});

test("it works with email off, and the emails that are sent carry a working link", async () => {
  const off = await shop();
  delete off.env.RESEND_API_KEY;
  const r = await off.book(weeks(2));
  assert.deepEqual([r.status, r.body.invited, off.mail().length], [201, false, 0]);
  const on = await shop(), sent: any[] = [], before = globalThis.fetch;
  globalThis.fetch = (async (u: any, init?: RequestInit) => { if (String(u) === "https://api.resend.com/emails") sent.push(JSON.parse(String(init!.body))); return before(u, init); }) as typeof fetch;
  const b = await on.book(weeks(2));
  await flush(on.env);
  const mine = sent.find((m) => m.to[0] === "gia@example.com"), file = mine.attachments[0];
  assert.match(file.content_type, /method=PUBLISH/);
  assert.ok(mine.text.includes(b.body.manage_url) && Buffer.from(file.content, "base64").toString().replace(/\r\n /g, "").includes(b.body.manage_url));
});

test("deleting a guest, an event type and the account all cover runs", async () => {
  const s = await shop();
  await s.book(weeks(3));
  await s.call(s.ava, "delete_event_type", { id: s.et.id, ...OK });
  assert.equal(s.live().length, 3, "booked meetings stay");
  await s.call(s.ava, "delete_guest_data", { email: "gia@example.com", bookings: 3, ...OK });
  assert.equal(s.live().length, 0);
  assert.ok(!JSON.stringify(s.rows()).includes("gia@"));
  await deleteAccount(s.env, s.ava);
  assert.equal((s.raw.prepare("SELECT COUNT(*) AS n FROM booking_series").get() as any).n, 0);
});

for (const emails of [true, false]) test(`Google gets every meeting, and the guest hears once, with emails ${emails ? "on" : "off"}`, async () => {
  const G = "https://g.test", s = await shop({}, "UTC", { GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gs", TOKEN_KEY: "11".repeat(32), GOOGLE_TOKEN_URL: G + "/token", GOOGLE_API_URL: G });
  if (!emails) delete s.env.RESEND_API_KEY;
  s.insert("calendar_connections", { user_id: "ava", account_email: "ava@example.com", refresh_token_enc: await seal(s.env, "r"), access_expires: 0, created_at: 0 });
  const starts = [day(1), day(8), day(22)], events = new Set<string>(), said: string[] = [], other = globalThis.fetch;
  let tokens = 0, down = false;
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const u = new URL(String(input));
    if (u.origin !== G) return other(input, init);
    if (u.pathname === "/token") { tokens++; return Response.json({ access_token: "a", expires_in: 3600 }); }
    if (u.pathname.endsWith("/freeBusy")) return down ? new Response("no", { status: 500 }) : Response.json({ calendars: { primary: { busy: [{ start: new Date(day(15)).toISOString(), end: new Date(day(15, 11)).toISOString() }] } } });
    said.push(init!.method + " " + u.searchParams.get("sendUpdates"));
    if (init!.method === "POST") {
      const id = "ev" + (starts.indexOf(Date.parse(JSON.parse(String(init!.body)).start.dateTime)) + 1); // by meeting: they arrive in any order
      events.add(id);
      return Response.json({ id });
    }
    events.delete(u.pathname.split("/").at(-1)!);
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  const how = emails ? "none" : "all";
  assert.deepEqual((await s.plan(day(1), 4)).body.dates.map((d: any) => d.open), [true, true, false, true], "what's on the owner's calendar is a clash");
  const r = await s.book(starts);
  assert.deepEqual([r.status, r.body.invited], [201, true], r.text);
  assert.deepEqual([events.size, said, tokens], [3, Array(3).fill("POST " + how), 1]);
  if (emails) {
    const file = s.mail().find((m) => m.to === "gia@example.com")!.ics.body;
    assert.deepEqual(file.match(/UID:.*/g).map((x: string) => x.trim()), ["UID:ev1@google.com", "UID:ev2@google.com", "UID:ev3@google.com"]);
    assert.equal(s.mail().find((m) => m.to === "ava@example.com")!.ics, undefined, "it's on the owner's calendar already");
  }
  said.length = 0;
  const id = s.rows()[0].series_id;
  assert.equal((await s.call(s.ava, "cancel_series", { id, ...OK })).cancelled, 3);
  assert.deepEqual([events.size, said], [0, Array(3).fill("DELETE " + how)]);
  // When the calendar can't be read, nothing is guessed.
  down = true; console.error = () => {};
  assert.equal((await s.plan(day(1), 4)).status, 503);
  assert.equal((await s.book(starts)).status, 503);
});
