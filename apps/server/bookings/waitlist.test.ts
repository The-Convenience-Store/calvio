import { test, beforeEach } from "node:test";
import { platformFake } from "../test/platform.fake.ts";
import assert from "node:assert/strict";
import { deleteAccount, exportData } from "../account/account.ts";
import { emailOn, flush, type Mail } from "../mail/email.ts";
import { DAY, HOUR, MIN, refused, setup } from "../test/owner.fake.ts";
import { offerStands, offerTimes } from "./waitlist.ts";

const realFetch = globalThis.fetch, OK = { confirm: true };
beforeEach(() => { globalThis.fetch = realFetch; });

/** An owner open from 9 to 12 every day in UTC, with a waitlist, and tomorrow's three hours booked. */
async function full(over: Record<string, unknown> = {}) {
  const s = setup({ RESEND_API_KEY: "re_test", EMAIL_FROM: "Booking <hi@example.com>", ...over }), ava = s.owner("ava");
  s.raw.exec("DELETE FROM availability");
  for (let weekday = 0; weekday < 7; weekday++) s.insert("availability", { user_id: "ava", weekday, start_min: 540, end_min: 720 });
  const { id } = await s.call(ava, "create_event_type", { slug: "coach", title: "Coaching", minutes: 60, waitlist: true });
  const midnight = Math.floor(Date.now() / DAY) * DAY + DAY, at = (day: number, hour: number) => midnight + day * DAY + hour * HOUR, iso = (day: number) => new Date(at(day, 0)).toISOString().slice(0, 10);
  let n = 0;
  const taken = (start: number, email = `other${++n}@example.com`, more: Record<string, unknown> = {}) => {
    const bid = "b" + start + email;
    s.insert("bookings", { id: bid, event_type_id: id, user_id: "ava", start_utc: start, end_utc: start + HOUR, guest_name: "Other", guest_email: email, status: "confirmed", created_at: 1, answers: "[]", ...more });
    return bid;
  };
  const ids = [9, 10, 11].map((h) => taken(at(0, h)));
  let ip = 0;
  const join = (email: string, a: Record<string, unknown> = {}) => s.req("/api/waitlist", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "10.0.0." + ++ip },
    body: JSON.stringify({ handle: "ava", slug: "coach", name: "Guest " + email[0].toUpperCase(), email, from: iso(0), to: iso(0), timezone: "UTC", ...a }) });
  const free = (bid: string) => s.raw.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(bid);
  const sent: Mail[] = [];
  /** A scheduled run at a moment from now: looks for times, then sends. */
  const run = async (later = 0) => { const before = sent.length; await offerTimes(s.env, Infinity, Date.now() + later); s.raw.exec("UPDATE emails SET next_at = 0 WHERE status = 'pending'"); await flush(s.env, async (m) => { sent.push(m); return "x"; }, 20, offerStands); return sent.slice(before).map((m) => m.to); };
  const list = () => s.call(ava, "list_waitlist");
  return { ...s, ava, id, at, iso, taken, ids, join, free, sent, run, list };
}

test("a cancelled time is offered to one person at a time, in the order they joined", async () => {
  const s = await full();
  for (const e of ["ann@example.com", "bo@example.com", "cy@example.com"]) assert.equal((await s.join(e)).status, 200);
  assert.deepEqual(await s.run(), [], "nothing has opened up");
  s.free(s.ids[1]);
  assert.deepEqual(await s.run(), ["ann@example.com"]);
  const { text, html, subject } = s.sent[0], link = `https://book.test/ava/coach?time=${s.at(0, 10)}`;
  assert.ok(text.includes(link) && html!.includes(link) && text.includes("isn't held") && /opened up for Coaching$/.test(subject));
  assert.match(text, /https:\/\/book\.test\/waitlist\/wait_[^/]+\/[\w-]{32}\n/);
  assert.match(html!, /<a href="https:\/\/book\.test\/waitlist\/wait_[^/]+\/[\w-]{32}"/);
  assert.equal(s.raw.prepare("SELECT COUNT(*) AS n FROM emails").get()!.n, 0, "no copy of the email is kept");
  assert.deepEqual(await s.run(29 * MIN), []);
  assert.deepEqual(await s.run(31 * MIN), ["bo@example.com"], "still open after 30 minutes");
  assert.deepEqual(await s.run(62 * MIN), ["cy@example.com"]);
  assert.deepEqual(await s.run(95 * MIN), [], "everyone has heard about it once");
  // The one who takes it is off the list, and so is the time.
  const booked = await s.req("/api/book", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "ava", slug: "coach", start: s.at(0, 10), name: "Bo", email: "Bo@example.com" }) });
  assert.equal(booked.status, 201);
  await offerTimes(s.env);
  assert.deepEqual((await s.list()).map((w: any) => w.email), ["ann@example.com", "cy@example.com"]);
});

test("two runs at once tell one person about one time", async () => {
  const s = await full();
  await s.join("ann@example.com"); await s.join("bo@example.com");
  s.free(s.ids[0]);
  const now = Date.now();
  await Promise.all([offerTimes(s.env, Infinity, now), offerTimes(s.env, Infinity, now), offerTimes(s.env, Infinity, now + 5)]);
  assert.deepEqual((s.raw.prepare("SELECT to_addr FROM emails WHERE id LIKE 'wait:%'").all() as any[]).map((r) => r.to_addr), ["ann@example.com"]);
  // Two times are for two people.
  s.free(s.ids[2]);
  assert.deepEqual((await s.run()).sort(), ["ann@example.com", "bo@example.com"]);
});

test("a time taken before the email goes out isn't offered, and the person keeps their turn", async () => {
  const s = await full();
  await s.join("ann@example.com");
  s.free(s.ids[0]);
  await offerTimes(s.env);
  s.taken(s.at(0, 9));
  assert.equal(await flush(s.env, async (m) => { s.sent.push(m); return "x"; }, 20, offerStands), 1); // dealt with, not sent
  assert.deepEqual([s.sent.length, s.raw.prepare("SELECT COUNT(*) AS n FROM emails WHERE id LIKE 'wait:%'").get()!.n], [0, 0]);
  s.free(s.ids[1]);
  assert.deepEqual(await s.run(), ["ann@example.com"]);
  assert.ok(s.sent[0].text.includes("time=" + s.at(0, 10)));
});

test("nobody hears twice in a day, about a time they gave up, or one on other days", async () => {
  const s = await full(), hers = s.taken(s.at(1, 9), "ann@example.com");
  for (const h of [10, 11]) s.taken(s.at(1, h));
  await s.join("ann@example.com", { to: s.iso(1) }); await s.join("bo@example.com");
  await s.call(s.ava, "create_event_type", { slug: "intro", title: "Intro", minutes: 60, waitlist: true });
  await s.join("ann@example.com", { slug: "intro" });
  s.free(hers);
  assert.deepEqual(await s.run(), [], "ann gave it up, and bo asked for another day");
  s.free(s.ids[0]);
  assert.deepEqual(await s.run(), ["ann@example.com"]);
  s.free(s.ids[2]);
  assert.deepEqual(await s.run(40 * MIN), ["bo@example.com"], "ann was told today, on either list");
});

test("a time that was open when they joined isn't news until it's taken and opens again, and new hours are", async () => {
  const s = await full();
  s.free(s.ids[0]);
  await s.join("ann@example.com");
  assert.deepEqual(await s.run(), []);
  const again = s.taken(s.at(0, 9), "x@example.com");
  assert.deepEqual(await s.run(), []);
  s.free(again);
  assert.deepEqual(await s.run(), ["ann@example.com"]);
  await s.join("bo@example.com");
  s.raw.exec("UPDATE availability SET end_min = 780");
  assert.deepEqual(await s.run(), ["bo@example.com"]);
  assert.ok(s.sent[1].text.includes("time=" + s.at(0, 12)));
});

test("notice, hidden, deleted, paused and turned off all stop offers", async () => {
  const s = await full();
  await s.join("ann@example.com");
  const set = (a: object) => s.call(s.ava, "update_event_type", { id: s.id, ...a });
  s.free(s.ids[0]);
  await set({ min_notice: 43200 }); assert.deepEqual(await s.run(), []);
  await set({ min_notice: 0, hidden: true }); assert.deepEqual(await s.run(), []);
  assert.equal((await s.join("bo@example.com")).status, 404);
  await set({ hidden: false, waitlist: false }); assert.deepEqual(await s.run(), []);
  await set({ waitlist: true });
  // The plan allows no event types, so this one is paused.
  s.env.ACCOUNT_URL = "https://account.test";
  s.env.PLATFORM = platformFake("https://account.test");
  s.raw.prepare("UPDATE users SET plan_json = ?, plan_at = ?").run(JSON.stringify({ name: "x", limits: { event_types: 0 }, upgrade_url: null }), Date.now());
  assert.deepEqual(await s.run(), []);
  delete s.env.ACCOUNT_URL;
  assert.deepEqual(await s.run(), ["ann@example.com"], "and it's still news once it's back");
  await s.call(s.ava, "delete_event_type", { id: s.id, ...OK });
  assert.equal((await s.list()).length, 0);
});

test("a calendar that can't be read offers nothing, and forgets nothing", async () => {
  const s = await full();
  await s.join("ann@example.com");
  s.free(s.ids[0]);
  const { prepare } = s.env.DB;
  s.env.DB.prepare = (sql: string) => { if (sql.includes("FROM date_overrides")) throw new Error("down"); return prepare(sql); };
  assert.deepEqual(await s.run(), []);
  s.env.DB.prepare = prepare;
  assert.deepEqual(await s.run(), ["ann@example.com"]);
});

test("leaving takes a click, works once and stops every email", async () => {
  const s = await full();
  await s.join("ann@example.com");
  s.free(s.ids[0]); await s.run();
  const path = s.sent[0].text.match(/https:\/\/book\.test(\/waitlist\/\S+)/)![1];
  assert.match(await (await s.req(path)).text(), /Leave the waitlist\?/);
  assert.equal((await s.list()).length, 1, "opening the link changes nothing");
  assert.equal((await s.req(path.slice(0, -1) + (path.endsWith("A") ? "B" : "A"))).status, 404);
  assert.equal((await s.req("/api" + path, { method: "POST" })).status, 200);
  assert.equal((await s.list()).length, 0);
  assert.match(await (await s.req(path)).text(), /You(&#39;|')re off the waitlist/);
  s.free(s.ids[1]);
  assert.deepEqual(await s.run(DAY + HOUR), []);
});

test("joining gives the same answer to everyone, and says what's wrong with a bad one", async () => {
  const s = await full(), first = await s.join("Ann@example.com"), again = await s.join("ann@example.com", { name: "Ann", to: s.iso(3) });
  assert.deepEqual([first.status, await first.text()], [again.status, await again.text()]);
  const [w, ...rest] = await s.list();
  assert.deepEqual([w.email, w.name, w.from, w.to, rest.length], ["ann@example.com", "Guest A", s.iso(0), s.iso(3), 0]);
  for (const [bad, why] of [[{ name: " " }, /name/], [{ to: s.iso(-3), from: s.iso(-4) }, /passed/], [{ to: s.iso(80) }, /60 days/], [{ from: s.iso(2) }, /on or after/], [{ from: "2026-02-31" }, /days/]] as const) {
    const r = await s.join("bo@example.com", bad);
    assert.equal(r.status, 400); assert.match((await r.json() as any).error, why);
  }
  assert.equal((await s.join("nope")).status, 400);
  // The days are the guest's own.
  await s.join("cy@example.com", { timezone: "Asia/Kolkata" });
  assert.equal((s.raw.prepare("SELECT from_utc FROM waitlist_entries WHERE email = 'cy@example.com'").get() as any).from_utc, s.at(0, 0) - 5.5 * HOUR);
  for (let i = 0; i < 98; i++) s.raw.prepare("INSERT INTO waitlist_entries SELECT 'f' || ?1, user_id, event_type_id, name, ?1 || '@example.com', timezone, from_utc, to_utc, seen, NULL, NULL, origin, 0, created_at, NULL FROM waitlist_entries LIMIT 1").run(i);
  assert.equal((await s.join("late@example.com")).status, 409);
  assert.equal((await s.join("cy@example.com")).status, 409, "a full list answers the same to someone who is on it");
});

test("a full list doesn't tell who was on it and has booked", async () => {
  const s = await full();
  await s.join("cy@example.com");
  for (let i = 0; i < 99; i++) s.raw.prepare("INSERT INTO waitlist_entries SELECT 'f' || ?1, user_id, event_type_id, name, ?1 || '@example.com', timezone, from_utc, to_utc, seen, NULL, NULL, origin, 0, created_at, NULL FROM waitlist_entries LIMIT 1").run(i);
  s.raw.prepare("UPDATE bookings SET guest_email = 'cy@example.com', created_at = ? WHERE id = ?").run(Date.now() + 1, s.ids[0]);
  assert.equal((await s.join("late@example.com")).status, 200, "the place is free for anyone, not only for the one who booked");
});

test("a first day that has passed counts as today", async () => {
  const s = await full();
  await s.join("ann@example.com", { from: s.iso(-10) });
  assert.equal(s.raw.prepare("SELECT from_utc AS n FROM waitlist_entries").get()!.n, s.at(-1, 0));
});

test("open times in days added later aren't news, and one that opens after is", async () => {
  const s = await full();
  const [bid] = [9, 10].map((h) => s.taken(s.at(1, h)));
  await s.join("ann@example.com");
  await s.join("ann@example.com", { to: s.iso(1) });
  assert.deepEqual(await s.run(), [], "11:00 was open on the page they came from");
  s.free(bid);
  assert.deepEqual(await s.run(), ["ann@example.com"]);
  assert.ok(s.sent[0].text.includes(`?time=${s.at(1, 9)}`));
});

test("someone else typing a waiting guest's email can't rename them, take days away or hide a time that opened", async () => {
  const s = await full();
  await s.join("v@example.com", { to: s.iso(5) });
  s.free(s.ids[0]);
  assert.equal((await s.join("v@example.com", { name: "Rude words", from: s.iso(-1), to: s.iso(-1) })).status, 200);
  assert.equal((await s.join("v@example.com", { name: "Rude words" })).status, 200);
  const [w] = await s.list();
  assert.deepEqual([w.name, w.from, w.to], ["Guest V", s.iso(-1), s.iso(5)]);
  assert.deepEqual(await s.run(), ["v@example.com"]);
  assert.match(s.sent[0].text, /Hi Guest V,/);
});

test("someone who booked and joins again waits only for the days they give now", async () => {
  const s = await full();
  await s.join("v@example.com", { to: s.iso(5) });
  s.raw.prepare("UPDATE bookings SET status = 'confirmed', guest_email = 'v@example.com', created_at = ? WHERE id = ?").run(Date.now() + 1, s.ids[0]);
  assert.equal((await s.join("v@example.com")).status, 200);
  assert.deepEqual((await s.list()).map((w: any) => [w.from, w.to]), [[s.iso(0), s.iso(0)]]);
});

test("one visitor can't fill the list", async (t) => {
  // The limits count by the clock's minute, so the clock stands still.
  const at = Date.now();
  t.mock.method(Date, "now", () => at);
  const s = await full(), real = Date.now, t0 = Math.floor(real() / DAY) * DAY + 12 * HOUR, said: number[] = [];
  try {
    for (let i = 0; i < 21; i++) {
      Date.now = () => t0 + Math.floor(i / 10) * 61_000;
      said.push((await s.req("/api/waitlist", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "1.1.1.1" }, body: JSON.stringify({ handle: "ava", slug: "coach", name: "X", email: `x${i}@example.com`, from: s.iso(0), to: s.iso(0) }) })).status);
    }
  } finally { Date.now = real; }
  assert.deepEqual([said.filter((x) => x === 200).length, said.at(-1)], [20, 429]);
});

test("the page offers it only where it can work", async () => {
  const s = await full(), page = async () => (await s.req("/ava/coach")).text(), has = async () => (await page()).includes('id="waitBtn"');
  assert.equal(await has(), true);
  await s.call(s.ava, "update_event_type", { id: s.id, seats: 5 });
  assert.equal(await has(), false, "group times are shared");
  await s.call(s.ava, "update_event_type", { id: s.id, seats: 1, waitlist: true });
  delete s.env.RESEND_API_KEY;
  assert.equal(emailOn(s.env), false);
  assert.equal(await has(), false);
  assert.equal((await s.join("ann@example.com")).status, 404);
  await refused(s.call(s.ava, "update_event_type", { id: s.id, waitlist: true }), /Turn emails on/, 400);
});

test("an owner sees and removes only their own, and it's in the export, deletion and account closing", async () => {
  const s = await full(), ben = s.owner("ben");
  for (const e of ["ann@example.com", "bo@example.com", "cy@example.com"]) await s.join(e);
  const [ann, bo] = await s.list();
  assert.equal((await s.call(ben, "list_waitlist")).length, 0);
  await refused(s.call(ben, "remove_from_waitlist", { id: ann.id, ...OK }), /Nobody/, 404);
  assert.equal((await s.call(s.ava, "remove_from_waitlist", { id: ann.id })).remove.email, "ann@example.com");
  assert.equal((await s.list()).length, 3, "asks first");
  await s.call(s.ava, "remove_from_waitlist", { id: ann.id, ...OK });
  assert.deepEqual((await exportData(s.env, s.ava)).waitlist.map((w: any) => w.email), ["bo@example.com", "cy@example.com"]);
  s.free(s.ids[0]); await offerTimes(s.env);
  assert.equal((await s.call(s.ava, "find_guest_data", { email: bo.email })).waitlists, 1);
  await s.call(s.ava, "delete_guest_data", { email: bo.email, bookings: 0, ...OK });
  assert.deepEqual((await s.list()).map((w: any) => w.email), ["cy@example.com"]);
  assert.equal(s.raw.prepare("SELECT COUNT(*) AS n FROM emails WHERE to_addr = 'bo@example.com'").get()!.n, 0);
  await deleteAccount(s.env, s.ava);
  assert.equal(s.raw.prepare("SELECT COUNT(*) AS n FROM waitlist_entries").get()!.n, 0);
});
