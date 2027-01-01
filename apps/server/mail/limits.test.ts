// The timer on Cloudflare's free plan, with its limits switched on: 50 calls out and 1,000 to its own services a run.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../index.ts";
import { retryCalendar } from "../bookings/booking.ts";
import { offerStands } from "../bookings/waitlist.ts";
import { flush } from "./email.ts";
import { seal } from "../shared/seal.ts";
import { DAY, HOUR, MIN, setup } from "../test/owner.fake.ts";

const G = "https://g.test";
async function world(over: Record<string, unknown> = {}) {
  const w = setup({ RESEND_API_KEY: "re", EMAIL_FROM: "Book <b@example.com>", APP_URL: "https://book.test", TOKEN_KEY: "11".repeat(32),
    GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "y", GOOGLE_TOKEN_URL: G + "/token", GOOGLE_API_URL: G, ...over });
  const u = w.owner("ava");
  w.raw.prepare("UPDATE users SET remind_24h = 1, remind_1h = 1").run();
  w.insert("calendar_connections", { id: "c1", user_id: "ava", account_email: "a@example.com", refresh_token_enc: await seal(w.env, "r"), access_expires: 0, created_at: 0 });
  await w.call(u, "create_event_type", { title: "Chat", slug: "chat", minutes: 30 });
  const et = (w.raw.prepare("SELECT id FROM event_types").get() as any).id;
  let n = 0;
  const booking = (start: number, more: Record<string, unknown> = {}) => {
    const id = "bk" + ++n;
    w.insert("bookings", { id, event_type_id: et, user_id: "ava", start_utc: start, end_utc: start + 30 * MIN, guest_name: "G", guest_email: `g${n}@example.com`, status: "confirmed", created_at: 0, scheduled_at: start - 3 * DAY, origin: "https://book.test", manage_hash: "h" + n, ...more });
    return id;
  };
  const mail = (booking_id: string) => w.insert("emails", { id: `booked:${booking_id}:guest`, booking_id, to_addr: "x@example.com", mail: JSON.stringify({ to: "x@example.com", subject: "s", text: "t", html: "h" }), next_at: 0, created_at: 0 });
  const count = (sql: string) => (w.raw.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).get() as any).n as number;
  return { ...w, booking, mail, count };
}

/** One timer run that is refused, as a Worker is, once it has made its calls. */
async function run(w: Awaited<ReturnType<typeof world>>, cron = "*/5 * * * *") {
  const used = { out: 0, own: 0 }, real = w.env.DB, before = globalThis.fetch, log = console.error, jobs: Promise<unknown>[] = [];
  const own = () => { if (++used.own > 1000) throw new Error("Too many API requests by single Worker invocation."); };
  const wrap = (s: any): any => ({ bind: (...a: unknown[]) => wrap(s.bind(...a)), first: async () => (own(), s.first()), all: async () => (own(), s.all()), run: async () => (own(), s.run()), now: () => s.now() });
  const env = { ...w.env, DB: { prepare: (q: string) => wrap(real.prepare(q)), batch: async (l: unknown[]) => (own(), real.batch(l)) } };
  if (w.env.EMAIL) env.EMAIL = { send: async () => (own(), { messageId: "m" + used.own }) };
  globalThis.fetch = (async (input: string | URL | Request) => {
    if (++used.out > 50) throw new Error("Too many subrequests.");
    return String(input).endsWith("/token") ? Response.json({ access_token: "a", expires_in: 3600 }) : Response.json({ id: "x" + used.out, items: [], attendees: [] });
  }) as typeof fetch;
  console.error = () => {};
  try {
    await worker.scheduled({ cron } as any, env as any, { waitUntil: (p: Promise<unknown>) => jobs.push(p), passThroughOnException() {} } as any);
    await Promise.all(jobs);
  } finally { globalThis.fetch = before; console.error = log; }
  return used;
}

async function busy(over: Record<string, unknown> = {}) {
  const w = await world(over), now = Date.now();
  for (let i = 0; i < 60; i++) w.mail(w.booking(now + 3 * DAY + i * HOUR));
  for (let i = 0; i < 20; i++) w.insert("webhook_deliveries", { id: "d" + i, webhook_id: "wh_ava", user_id: "ava", event: "booked", booking_id: "bk1", payload: "{}", status: "pending", next_at: 0, created_at: 0 });
  for (let i = 0; i < 10; i++) w.booking(now + 9 * DAY + i * HOUR, { calendar_retry_at: now - MIN, calendar_tries: 1 });
  return w;
}

test("waiting mails and webhooks leave calendar retries their calls", async () => {
  const w = await busy();
  await run(w);
  assert.equal(w.count("bookings WHERE calendar_event_id IS NOT NULL"), 10);
});

test("a mail or webhook refused because the calls ran out has not had a try", async () => {
  const w = await busy();
  await run(w);
  assert.ok(w.count("emails WHERE status = 'pending'") > 0, "some wait");
  assert.equal(w.count("emails WHERE attempts > 0 OR status IN ('failed', 'sending')"), 0);
  assert.equal(w.count("webhook_deliveries WHERE attempts > 0 AND status <> 'sent'"), 0);
  assert.equal(w.count("webhook_deliveries WHERE status IN ('failed', 'sending')"), 0);
});

for (const [via, over] of [["Resend", {}], ["the EMAIL binding", { EMAIL: {} }]] as const) {
  test(`the first run after a long break loses nothing, sending with ${via}`, async () => {
    const w = await world(over), now = Date.now();
    for (let i = 0; i < 300; i++) w.mail(w.booking(now + 3 * DAY + i * HOUR));
    for (let i = 0; i < 200; i++) w.booking(now + 2 * HOUR + i * 5 * MIN);
    for (let i = 0; i < 100; i++) w.booking(now - DAY + i * MIN, { status: "pending" });
    for (let i = 0; i < 40; i++) w.booking(now + 20 * DAY + i * HOUR, { calendar_retry_at: now - DAY, calendar_tries: 1 });
    await run(w);
    assert.ok(w.count("bookings WHERE status = 'declined'") > 0 && w.count("emails WHERE id LIKE 'remind%'") > 0, "the run gets past sending");
    assert.equal(w.count("emails WHERE attempts > 0 OR status IN ('failed', 'sending')"), 0);
    assert.equal(w.count("bookings WHERE calendar_tries > 1"), 0, "no retry counted again");
    assert.equal(w.count("bookings b WHERE status = 'declined' AND NOT EXISTS (SELECT 1 FROM emails WHERE booking_id = b.id AND id LIKE 'declined:%')"), 0, "every declined guest is told");
  });
}

for (const cron of ["* * * * *", "*/5 * * * *"]) {
  test(`${cron}: sending stops short of the 1,000 own calls, so no mail is left half sent`, async () => {
    const w = await world({ EMAIL: {}, EMAIL_DAILY_CAP: "5000" }), now = Date.now();
    for (let i = 0; i < 300; i++) w.mail(w.booking(now + 3 * DAY + i * HOUR));
    for (let i = 0; i < 100; i++) w.booking(now + 2 * HOUR + i * 5 * MIN);
    const used = await run(w, cron);
    console.log(cron, "own calls", used.own, "sent", w.count("emails WHERE status = 'sent'"));
    assert.equal(w.count("emails WHERE status = 'sending' OR attempts > 0"), 0);
    assert.ok(w.count("emails WHERE status = 'sent'") >= 50, "a batch still goes");
  });
}

test("a waitlist offer refused because the calls ran out has not had a try", async () => {
  const w = await world(), real = globalThis.fetch, log = console.error;
  const start = Math.ceil(Date.now() / DAY) * DAY + 2 * DAY + 10 * HOUR;
  const et = (w.raw.prepare("SELECT id FROM event_types").get() as any).id;
  w.raw.prepare("UPDATE event_types SET waitlist = 1").run();
  w.insert("waitlist_entries", { id: "w1", user_id: "ava", event_type_id: et, name: "G", email: "w@example.com", timezone: "UTC", from_utc: start - DAY, to_utc: start + DAY, seen: "[]", offered_start: start, offered_at: Date.now(), origin: "https://book.test", created_at: 0 });
  w.insert("emails", { id: `wait:w1:${start}`, booking_id: w.booking(start + DAY), to_addr: "w@example.com", mail: JSON.stringify({ to: "w@example.com", subject: "s", text: "t", html: "h" }), next_at: 0, created_at: 0 });
  globalThis.fetch = (async () => { throw new Error("Too many subrequests."); }) as typeof fetch;
  console.error = () => {};
  try { await flush(w.env, undefined, 50, offerStands); } finally { globalThis.fetch = real; console.error = log; }
  assert.deepEqual({ ...w.raw.prepare("SELECT status, attempts FROM emails").get() }, { status: "pending", attempts: 0 });
});

test("no new calendar retry starts after a minute, and one not reached stays due with no try counted", async () => {
  const w = await world(), real = Date.now, now = real();
  for (let i = 0; i < 2; i++) w.booking(now + 9 * DAY + i * HOUR, { status: "cancelled", calendar_event_id: "ev" + i, calendar_retry_at: now - MIN + i, calendar_tries: 1 });
  let later = 0, calls = 0;
  Date.now = () => real() + later;
  // The calendar hangs on the first booking: more than a minute is gone when it answers.
  try { await retryCalendar(w.env.DB, { deleteEvent: async () => { calls++; later += 61_000; } } as any); } finally { Date.now = real; }
  assert.equal(calls, 1);
  assert.deepEqual({ ...w.raw.prepare("SELECT calendar_retry_at, calendar_tries FROM bookings WHERE id = 'bk2'").get() }, { calendar_retry_at: now - MIN + 1, calendar_tries: 1 });
});
