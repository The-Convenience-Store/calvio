// What booking must never get wrong, asked the way guests and hosts do it. Kept free of every other feature's test setup.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { flush } from "../mail/email.ts";
import { day, setup } from "../test/team.fake.ts";
import { offerStands, offerTimes } from "./waitlist.ts";

const H = 3_600_000, M = 60_000, WEEK = 7 * 86_400_000, OK = { confirm: true }, realFetch = globalThis.fetch;
const at = (hour: number, d = 2) => day(d) + hour * H;
let mails: { to: string; text: string }[];

beforeEach(() => {
  mails = [];
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    assert.equal(new URL(String(input)).origin, "https://mail.test", String(input));
    const m = JSON.parse(String(init!.body));
    for (const x of Array.isArray(m) ? m : [m]) mails.push({ to: [x.to].flat().join(), text: x.text });
    return Response.json({ id: "m" + mails.length });
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });

/** Ava, open 9 to 17 in UTC, with an hour long event type. */
async function host(type: Record<string, unknown> = {}, over: Record<string, unknown> = {}) {
  const s = await setup(over);
  const add = (slug: string, a: Record<string, unknown> = {}, who = s.ava) => s.call(who, "create_event_type", { slug, title: slug, minutes: 60, ...a });
  const et = await add("chat", type);
  let g = 0;
  const book = (start: number, slug = "chat", more: Record<string, unknown> = {}) => s.web("/api/book", { handle: "ava", slug, start, name: "Guest", email: `guest${++g}@example.com`, ...more });
  const open = async (slug = "chat", handle = "ava") => (await s.web(`/api/slots?handle=${handle}&slug=${slug}&days=1&from=${new Date(day(2)).toISOString()}`)).json.slots.map((x: any) => new Date(x.start ?? x).getTime()) as number[];
  const manage = (r: any, what: string, body: object = {}) => s.web("/api" + new URL(r.json.manage_url).pathname + "/" + what, body);
  const live = () => s.raw.prepare("SELECT * FROM bookings WHERE status IN ('confirmed', 'pending') ORDER BY start_utc, id").all() as any[];
  /** Two live bookings of different meetings that overlap. */
  const clashes = () => live().flatMap((a, i, all) => all.slice(i + 1).filter((b) => a.start_utc < b.end_utc && b.start_utc < a.end_utc && !(a.event_type_id === b.event_type_id && a.start_utc === b.start_utc)));
  return { ...s, et, add, book, open, manage, live, clashes };
}
/** How many got through. The rest were told no, and nothing broke. */
function won(rs: { status: number; text: string }[]) {
  for (const r of rs) assert.ok(r.status === 201 || r.status === 200 || (r.status >= 400 && r.status < 500), r.text);
  return rs.filter((r) => r.status < 300).length;
}
const settle = async (s: any) => { await new Promise((r) => setTimeout(r, 20)); s.raw.exec("UPDATE emails SET next_at = 0 WHERE status = 'pending'"); await flush(s.env, undefined, 50, offerStands); };
const mail = { RESEND_API_KEY: "key", EMAIL_FROM: "Book <book@example.com>", RESEND_API_URL: "https://mail.test/send" };

test("guests booking at the same moment never share a time, also across event types", async () => {
  const s = await host();
  await s.add("quick", { minutes: 30 });
  assert.equal(won(await Promise.all([s.book(at(10)), s.book(at(10)), s.book(at(10))])), 1);
  // Half an hour in, on another event type, whichever comes first.
  assert.equal(won(await Promise.all([s.book(at(12)), s.book(at(12) + 30 * M, "quick")])), 1);
  assert.equal(won(await Promise.all([s.book(at(14) + 30 * M, "quick"), s.book(at(14))])), 1);
  assert.deepEqual([s.live().length, s.clashes()], [3, []]);
  assert.equal(won([await s.book(at(10))]), 0, "nor a moment later");
  assert.equal(won([await s.book(at(11))]), 1, "the hour after is still free");
});

test("a meeting's buffers are kept free, also from someone booking at the same moment", async () => {
  const s = await host({ buffer_before: 30, buffer_after: 30 });
  await s.add("quick", { minutes: 30 });
  assert.equal(won(await Promise.all([s.book(at(10)), s.book(at(11), "quick")])), 1, "just after");
  assert.equal(won(await Promise.all([s.book(at(12) + 30 * M, "quick"), s.book(at(13))])), 1, "just before");
  const t = await host({ buffer_before: 30, buffer_after: 30 });
  await t.add("quick", { minutes: 30 });
  assert.equal(won([await t.book(at(12))]), 1);
  const free = await t.open("quick");
  assert.deepEqual([at(11), at(11) + 30 * M, at(13), at(13) + 30 * M].map((x) => free.includes(x)), [true, false, false, true]);
});

test("a full group meeting takes nobody more, and nobody books over it", async () => {
  const s = await host({ seats: 3 });
  await s.add("quick", { minutes: 30 });
  assert.equal(won(await Promise.all([1, 2, 3, 4, 5].map(() => s.book(at(10))))), 3);
  assert.equal(won([await s.book(at(10)), await s.book(at(10) + 30 * M, "quick")]), 0);
  assert.ok(!(await s.open()).includes(at(10)));
  assert.deepEqual([s.live().length, s.clashes()], [3, []]);
});

test("a request holds its time while it waits, and after it's approved", async () => {
  const s = await host({ requires_approval: true });
  await s.add("quick", { minutes: 30 });
  assert.equal(won(await Promise.all([s.book(at(10)), s.book(at(10))])), 1, "two requests at once");
  assert.equal(won(await Promise.all([s.book(at(12)), s.book(at(12) + 30 * M, "quick")])), 1, "a request and a booking at once");
  const waiting = s.live().find((b) => b.start_utc === at(10));
  assert.equal(waiting.status, "pending");
  assert.equal(won([await s.book(at(10)), await s.book(at(10), "quick")]), 0);
  assert.ok(!(await s.open()).includes(at(10)) && !(await s.open("quick")).includes(at(10)));
  assert.equal((await s.call(s.ava, "approve_booking", { id: waiting.id, ...OK })).status, "confirmed");
  assert.equal(won([await s.book(at(10)), await s.book(at(10), "quick")]), 0);
  assert.deepEqual(s.clashes(), []);
});

test("a booking moved at the same moment as another, or as a new one, never lands on it", async () => {
  const s = await host();
  const [a, b, c] = [await s.book(at(9)), await s.book(at(10)), await s.book(at(11))];
  assert.equal(won(await Promise.all([s.manage(a, "reschedule", { start: at(14) }), s.manage(b, "reschedule", { start: at(14) })])), 1);
  assert.equal(won(await Promise.all([s.manage(c, "reschedule", { start: at(16) }), s.book(at(16))])), 1);
  assert.deepEqual(s.clashes(), []);
  const starts = s.live().map((x) => x.start_utc);
  assert.equal(new Set(starts).size, starts.length);
});

test("a cancelled or declined time is free again at once", async () => {
  const s = await host({}, mail);
  await s.add("ask", { requires_approval: true });
  const byGuest = await s.book(at(10)), byHost = await s.book(at(11)), withdrawn = await s.book(at(12), "ask"), declined = await s.book(at(13), "ask");
  const times = [10, 11, 12, 13].map((h) => at(h));
  for (const t of times) assert.ok(!(await s.open()).includes(t));
  assert.equal((await s.manage(byGuest, "cancel")).status, 200);
  await s.call(s.ava, "cancel_booking", { id: byHost.json.id, ...OK });
  assert.equal((await s.manage(withdrawn, "cancel")).status, 200);
  await s.call(s.ava, "decline_booking", { id: declined.json.id, ...OK });
  const free = await s.open();
  assert.deepEqual(times.map((t) => free.includes(t)), [true, true, true, true]);
  for (const t of times) assert.equal(won(await Promise.all([s.book(t), s.book(t)])), 1, "free for one guest");
});

test("a poll's time can't be booked twice, whoever is quicker", async () => {
  const s = await host();
  const poll = async (hours: number[]) => {
    const p = await s.call(s.ava, "create_poll", { event_type_id: s.et.id, times: hours.map((h) => new Date(at(h)).toISOString()) });
    for (const name of ["Ann", "Ben"]) {
      const r = await s.web("/api/poll/" + p.url.split("/poll/")[1], { name, email: name.toLowerCase() + "@example.com", timezone: "UTC", choices: Object.fromEntries(p.options.map((o: any) => [o.id, "yes"])) });
      assert.equal(r.status, 201, r.text);
    }
    return p;
  };
  const confirm = (p: any, i: number) => s.call(s.ava, "confirm_poll", { id: p.id, option_id: p.options[i].id, ...OK });
  const p = await poll([10, 11]);
  const [picked, guest] = await Promise.allSettled([confirm(p, 0), s.book(at(10))]);
  assert.equal(guest.status, "fulfilled");
  const rows = s.live().filter((b) => b.start_utc === at(10)), polled = rows.filter((b) => b.poll_id === p.id).length;
  assert.deepEqual([rows.length, polled], picked.status === "fulfilled" ? [2, 2] : [1, 0], "either the group has it or the guest does");

  const q = await poll([13, 14]);
  const both = await Promise.allSettled([confirm(q, 0), confirm(q, 1)]);
  assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  const mine = s.live().filter((b) => b.poll_id === q.id);
  assert.deepEqual([mine.length, new Set(mine.map((b) => b.start_utc)).size], [2, 1], "both people, one time");
  await assert.rejects(confirm(q, 0), /already booked/);
  assert.equal(won([await s.book(mine[0].start_utc)]), 0);
  assert.deepEqual(s.clashes(), []);
});

test("repeating bookings are all made or none, and overlapping ones never both", async () => {
  const s = await host({ repeats: { every: [1], max: 4 } });
  const run = (hour: number, more: object = {}) => { const starts = [0, 1, 2].map((i) => at(hour) + i * WEEK); return s.book(starts[0], "chat", { repeat: { every_weeks: 1, starts }, ...more }); };
  assert.equal(won([await s.book(at(10) + WEEK)]), 1);
  const no = await run(10);
  assert.equal(no.status, 409, no.text);
  assert.equal(s.live().length, 1, "the free dates aren't booked either");
  assert.equal(won([await run(12)]), 1);
  assert.equal(s.live().length, 4);
  assert.equal(won(await Promise.all([run(14), run(14)])), 1);
  assert.equal(won(await Promise.all([run(16), s.book(at(16) + 2 * WEEK)])), 1, "a run and a single booking on its last date");
  assert.deepEqual(s.clashes(), []);
  const starts = s.live().map((b) => b.start_utc);
  assert.equal(new Set(starts).size, starts.length);
});

test("a meeting with everyone and one of them being booked at the same moment never both go through", async () => {
  const s = await host();
  await s.make({ mode: "collective" });
  await s.add("solo", {}, s.bo);
  const solo = (start: number) => s.web("/api/book", { handle: "bo", slug: "solo", start, name: "Guest", email: "solo@example.com" });
  assert.equal(won(await Promise.all([s.reserve(at(10)), solo(at(10))])), 1);
  assert.equal(won(await Promise.all([solo(at(12)), s.reserve(at(12))])), 1);
  assert.equal(won(await Promise.all([s.reserve(at(14)), s.reserve(at(14))])), 1);
});

const MARK = "zzmarker";
/** Every table that still holds the word anywhere. */
const holding = (s: any) => (s.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as any[]).map((t) => t.name).filter((t) => JSON.stringify(s.raw.prepare(`SELECT * FROM ${t}`).all()).toLowerCase().includes(MARK));

test("deleting a guest's details cancels what's ahead, tells them, frees the time and leaves nothing about them", async () => {
  const s = await host({}, mail), email = MARK + "@example.com", who = { name: "Zed " + MARK, email };
  const soon = await s.book(at(10), "chat", who), past = await s.book(at(11), "chat", who), other = await s.book(at(12));
  s.raw.prepare("UPDATE bookings SET start_utc = ?, end_utc = ? WHERE id = ?").run(at(11, -3), at(12, -3), past.json.id);
  await s.call(s.ava, "add_meeting_note", { booking_id: past.json.id, text: MARK });
  await settle(s);
  mails.length = 0;
  const done = await s.call(s.ava, "delete_guest_data", { email, bookings: 2, ...OK });
  assert.deepEqual([done.deleted, done.cancelled], [true, 1]);
  await settle(s);
  assert.equal(mails.filter((m) => m.to.includes(email)).length, 1, "one mail, about the meeting ahead");
  assert.deepEqual(holding(s), []);
  assert.deepEqual([soon, past, other].map((r) => (s.raw.prepare("SELECT status FROM bookings WHERE id = ?").get(r.json.id) as any).status), ["cancelled", "confirmed", "confirmed"]);
  assert.equal((await s.web(new URL(soon.json.manage_url).pathname)).status, 404, "their private link is gone");
  assert.ok((await s.open()).includes(at(10)));
});

test("deleting an account cancels what's ahead, tells the guests, and leaves nothing about the owner or them", async () => {
  const s = await host({}, mail);
  s.raw.prepare("UPDATE users SET name = ?, email = ? WHERE id = 'out'").run("Olga " + MARK, `owner-${MARK}@example.com`);
  const olga = s.raw.prepare("SELECT * FROM users WHERE id = 'out'").get() as any;
  await s.add("chat", { title: MARK, waitlist: true }, olga);
  await s.add("ask", { title: MARK, requires_approval: true }, olga);
  const guest = (n: number) => ({ handle: "out", name: "Zed " + MARK, email: `g${n}-${MARK}@example.com` });
  const past = await s.book(at(9), "chat", guest(0));
  s.raw.prepare("UPDATE bookings SET start_utc = ?, end_utc = ? WHERE id = ?").run(at(9, -3), at(10, -3), past.json.id);
  assert.equal(won([await s.book(at(10), "chat", guest(1)), await s.book(at(11), "ask", guest(2))]), 2);
  const mine = await s.book(at(10));
  await settle(s);
  mails.length = 0;
  assert.equal((await s.call(olga, "delete_account", OK)).cancelled_bookings, 2);
  await settle(s);
  assert.deepEqual([0, 1, 2].map((n) => mails.filter((m) => m.to.includes(`g${n}-`)).length), [0, 1, 1], "a mail each for the booking and the request, none about the past");
  assert.deepEqual(holding(s), []);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM bookings WHERE user_id = 'out'"), 0);
  assert.deepEqual(s.live().map((b) => b.id), [mine.json.id], "other owners' bookings stand");
});

test("a freed time is offered to one person on the waitlist, once", async () => {
  const s = await host({ waitlist: true }, mail);
  s.raw.exec("UPDATE availability SET start_min = 600, end_min = 660 WHERE user_id = 'ava'");
  const first = await s.book(at(10)), date = new Date(day(2)).toISOString().slice(0, 10);
  for (const name of ["ann", "bo"]) {
    const r = await s.web("/api/waitlist", { handle: "ava", slug: "chat", name, email: name + "@example.com", from: date, to: date, timezone: "UTC" });
    assert.equal(r.status, 200, r.text);
  }
  await offerTimes(s.env);
  await settle(s);
  mails.length = 0;
  assert.equal((await s.manage(first, "cancel")).status, 200);
  await Promise.all([offerTimes(s.env), offerTimes(s.env)]);
  await offerTimes(s.env);
  await settle(s);
  const offered = () => mails.filter((m) => /opened up|isn't held/.test(m.text)).map((m) => m.to);
  assert.deepEqual(offered(), ["ann@example.com"]);
  // Taken by someone else: the next in line isn't offered a time that's gone.
  assert.equal(won([await s.book(at(10))]), 1);
  await offerTimes(s.env, Infinity, Date.now() + 31 * M);
  await settle(s);
  assert.deepEqual(offered(), ["ann@example.com"]);
});
