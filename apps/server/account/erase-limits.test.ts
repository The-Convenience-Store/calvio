// Deleting a guest with many bookings on Cloudflare's free plan, where one request makes 50 calls out at most.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, HOUR, MIN, setup } from "../test/owner.fake.ts";
import { seal } from "../shared/seal.ts";
import { eraseGuest } from "./erase.ts";
import { flushHooks } from "../hooks/webhooks.ts";

const G = "https://g.test";

test("a guest with 25 bookings is gone completely after the repeats, with nothing left to remove by hand", async () => {
  const w = setup({ RESEND_API_KEY: "re", EMAIL_FROM: "Book <b@example.com>", APP_URL: "https://book.test", TOKEN_KEY: "11".repeat(32),
    GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "y", GOOGLE_TOKEN_URL: G + "/token", GOOGLE_API_URL: G,
    ZOOM_CLIENT_ID: "z", ZOOM_CLIENT_SECRET: "z", ZOOM_OAUTH_URL: G + "/zoom", ZOOM_API_URL: G + "/zoom" });
  const u = w.owner("ava"), refresh = await seal(w.env, "r"), start = Date.now() + 3 * DAY;
  w.insert("calendar_connections", { id: "c1", user_id: "ava", account_email: "a@example.com", refresh_token_enc: refresh, access_expires: 0, created_at: 0 });
  w.insert("zoom_connections", { user_id: "ava", refresh_token_enc: refresh, created_at: 0 });
  w.insert("event_types", { id: "et1", user_id: "ava", slug: "intro", title: "Intro", minutes: 30 });
  for (let i = 0; i < 25; i++) w.insert("bookings", { id: "b" + i, event_type_id: "et1", user_id: "ava", start_utc: start + i * HOUR, end_utc: start + i * HOUR + 30 * MIN, guest_name: "Gia", guest_email: "gia@example.com", status: "confirmed", created_at: 0, scheduled_at: 0, origin: "https://book.test", manage_hash: "h" + i, calendar_event_id: "ev" + i, location: JSON.stringify({ kind: "zoom", meeting_id: "z" + i }) });

  const before = globalThis.fetch, log = console.error, gone = { calendar: new Set<string>(), zoom: new Set<string>() };
  let out = 0, jobs: Promise<unknown>[] = [];
  w.env.waitUntil = (p: Promise<unknown>) => jobs.push(p);
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (++out > 50) throw new Error("Too many subrequests.");
    const url = String(input);
    if (url.endsWith("/token")) return Response.json({ access_token: "a", expires_in: 3600 });
    if (init?.method === "DELETE") (url.includes("/zoom/") ? gone.zoom : gone.calendar).add(new URL(url).pathname);
    return Response.json({ id: "x" });
  }) as typeof fetch;
  console.error = () => {};
  const by_hand: unknown[] = [];
  let left = 25, calls = 0;
  try {
    // As the dashboard asks: again with what remains, each time a request with its own 50.
    do {
      out = 0;
      const r = await eraseGuest(w.env, u, { email: "gia@example.com", bookings: left });
      await Promise.all(jobs.splice(0));
      assert.ok(r.deleted);
      by_hand.push(...r.by_hand);
      left = r.remaining;
    } while (left > 0 && ++calls < 10);
  } finally { globalThis.fetch = before; console.error = log; }

  assert.deepEqual(by_hand, []);
  assert.deepEqual([gone.calendar.size, gone.zoom.size], [25, 25]);
  const n = (sql: string) => (w.raw.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).get() as { n: number }).n;
  assert.equal(left, 0);
  assert.equal(n("bookings WHERE guest_email <> '' OR guest_name <> 'Deleted guest' OR status <> 'cancelled' OR calendar_retry_at IS NOT NULL"), 0);
  // What the guest still has to hear waits for the timer, with no try counted.
  assert.equal(n("emails WHERE id LIKE 'cancelled:%:guest' AND status = 'pending' AND attempts = 0"), 25);
});

test("a webhook hears guest_deleted only after every delivery about the deleted guest is through, a retried one too", async () => {
  const w = setup({}), u = w.owner("ava"), start = Date.now() + 3 * DAY;
  w.insert("event_types", { id: "et1", user_id: "ava", slug: "intro", title: "Intro", minutes: 30 });
  w.insert("bookings", { id: "b1", event_type_id: "et1", user_id: "ava", start_utc: start, end_utc: start + 30 * MIN, guest_name: "Gia", guest_email: "gia@example.com", status: "confirmed", created_at: 0, scheduled_at: 0, origin: "https://book.test", manage_hash: "h" });
  w.raw.exec("DELETE FROM webhooks");
  w.insert("webhooks", { id: "wh1", user_id: "ava", url: "https://hooks.example.com/in", secret: "s", created_at: 0, events: JSON.stringify(["cancelled", "guest_deleted"]) });
  const before = globalThis.fetch, got: string[] = [], jobs: Promise<unknown>[] = [];
  w.env.waitUntil = (p: Promise<unknown>) => jobs.push(p);
  let down = true;
  globalThis.fetch = (async (_: unknown, init?: RequestInit) => {
    got.push(JSON.parse(String(init!.body)).event);
    return new Response(null, { status: down ? 500 : 200 });
  }) as typeof fetch;
  // The timer's run, with anything put off now due.
  const timer = async () => { w.raw.exec("UPDATE webhook_deliveries SET next_at = 0 WHERE status = 'pending'"); await flushHooks(w.env); };
  try {
    await eraseGuest(w.env, u, { email: "gia@example.com", bookings: 1 });
    await Promise.all(jobs.splice(0));
    assert.deepEqual(got, [], "nothing goes from the deleting request");
    await timer();
    down = false;
    await timer();
    await timer();
  } finally { globalThis.fetch = before; }
  assert.deepEqual(got, ["cancelled", "cancelled", "guest_deleted"]);
});

test("guest_deleted waits for the timer even with nothing ahead of it: the deleting request keeps its calls for the calendars", async () => {
  const w = setup({}), u = w.owner("ava"), start = Date.now() - DAY;
  w.insert("event_types", { id: "et1", user_id: "ava", slug: "intro", title: "Intro", minutes: 30 });
  w.insert("bookings", { id: "b1", event_type_id: "et1", user_id: "ava", start_utc: start, end_utc: start + 30 * MIN, guest_name: "Gia", guest_email: "gia@example.com", status: "confirmed", created_at: 0, scheduled_at: 0, origin: "https://book.test", manage_hash: "h" });
  const jobs: Promise<unknown>[] = [];
  w.env.waitUntil = (p: Promise<unknown>) => jobs.push(p);
  await eraseGuest(w.env, u, { email: "gia@example.com", bookings: 1 });
  assert.equal(jobs.length, 0);
});
