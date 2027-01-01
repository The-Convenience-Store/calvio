import { test } from "node:test";
import { notify } from "../mail/email.ts";
import assert from "node:assert/strict";
import { deleteAccount } from "./account.ts";
import { cancelBooking, retryCalendar } from "../bookings/booking.ts";
import { ownerCalendar } from "../calendar/calendar.ts";
import { deleteUser } from "../platform/hooks.ts";
import { seal } from "../shared/seal.ts";
import { DAY, HOUR, setup } from "../test/owner.fake.ts";

/** An owner with upcoming Zoom meetings, and a fake Zoom that can be down or, like a Worker, allow only so many calls. */
async function zoomOwner(t: { after(f: () => void): void }, count: number) {
  const s = setup({ TOKEN_KEY: "55".repeat(32), ZOOM_CLIENT_ID: "z", ZOOM_CLIENT_SECRET: "z", ZOOM_OAUTH_URL: "https://z.test/oauth", ZOOM_API_URL: "https://z.test/v2", RESEND_API_KEY: "k", EMAIL_FROM: "a@b.example", APP_URL: "https://book.test" });
  const ava = s.owner("ava");
  await s.call(ava, "create_event_type", { slug: "free", title: "Chat", minutes: 30 });
  const et = s.raw.prepare("SELECT id FROM event_types WHERE slug = 'free'").get() as { id: string }, start = Math.ceil(Date.now() / HOUR) * HOUR + DAY;
  s.insert("zoom_connections", { user_id: "ava", access_token_enc: await seal(s.env as any, "a"), refresh_token_enc: await seal(s.env as any, "r"), access_expires: Date.now() + DAY, created_at: 0 });
  const meetings = new Set<string>(), zoom = { down: false, calls: 0, most: Infinity };
  for (let i = 0; i < count; i++) {
    meetings.add(`m${i}`);
    s.insert("bookings", { id: `bk_${i}`, event_type_id: et.id, user_id: "ava", start_utc: start + i * HOUR, end_utc: start + (i + 0.5) * HOUR, guest_name: "Gia", guest_email: `g${i}@example.com`, created_at: 0, location: JSON.stringify({ kind: "zoom", meeting_id: `m${i}` }) });
  }
  const before = globalThis.fetch;
  t.after(() => { globalThis.fetch = before; });
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (++zoom.calls > zoom.most) throw new Error("Too many subrequests");
    const url = new URL(String(input));
    if (url.origin !== "https://z.test") return Response.json({ id: "mail" });
    if (init?.method !== "DELETE") return Response.json({});
    if (zoom.down) return Response.json({ code: 1 }, { status: 500 });
    return new Response(null, { status: meetings.delete(url.pathname.split("/").pop()!) ? 204 : 404 });
  }) as typeof fetch;
  const n = (sql: string) => (s.raw.prepare(sql).get() as { n: number }).n, users = () => n("SELECT COUNT(*) AS n FROM users WHERE id = 'ava'");
  return { s, n, ava, meetings, zoom, users };
}

test("closing a busy account leaves no Zoom meeting behind, in rounds that each stay under the free plan's 50 calls and 50 queries", async (t) => {
  const { s, n, ava, meetings, zoom, users } = await zoomOwner(t, 30);
  // Mail and webhooks go out in the same request, and every guest brought people along.
  for (const id of ["wh_1", "wh_2"]) s.insert("webhooks", { id, user_id: "ava", url: "https://hooks.example.com/" + id, secret: "s", created_at: 0, events: JSON.stringify(["cancelled"]) });
  const later: Promise<unknown>[] = [], { prepare, batch } = s.env.DB;
  let queries = 0;
  s.env.DB.prepare = (sql: string) => { queries++; return prepare(sql); };
  // A batch is one query to a Worker's limits.
  s.env.DB.batch = (all: unknown[]) => { queries -= all.length - 1; return batch(all); };
  (s.env as any).waitUntil = (p: Promise<unknown>) => later.push(p);
  zoom.most = 50;
  let cancelled = 0, rounds = 0;
  for (let done = false; !done; rounds++) {
    assert.ok(rounds < 20, "it ends");
    assert.equal(users(), 1, "the account stays until the last round");
    zoom.calls = queries = 0;
    const r = await deleteAccount(s.env, ava);
    await Promise.all(later.splice(0));
    assert.ok(queries <= 50, `${queries} queries`);
    cancelled += r.cancelled_bookings;
    done = r.deleted;
    if (r.deleted) assert.equal(r.left_behind, 0);
  }
  assert.deepEqual([[...meetings], cancelled, users()], [[], 30, 0]);
  assert.equal(n("SELECT COUNT(*) AS n FROM emails WHERE status <> 'pending'"), 0);
});

test("a Zoom meeting that couldn't be removed is tried again, unless someone else still comes to it", async (t) => {
  const { s, n, ava, meetings, zoom } = await zoomOwner(t, 3);
  s.raw.exec("UPDATE bookings SET location = json_set(location, '$.meeting_id', 'm1') WHERE id = 'bk_2'");
  const cal = ownerCalendar(s.env), retry = () => retryCalendar(s.env.DB, cal, Date.now() + DAY);
  zoom.down = true;
  await cancelBooking(s.env.DB, cal, ava, "bk_0");
  await notify(s.env, "cancelled", "bk_0");
  await cancelBooking(s.env.DB, cal, ava, "bk_1");
  await notify(s.env, "cancelled", "bk_1");
  s.raw.exec("UPDATE bookings SET calendar_tries = 1, calendar_retry_at = 1 WHERE id = 'bk_1'");
  await retry();
  assert.equal(meetings.has("m0"), true, "still down");
  zoom.down = false;
  await retry();
  assert.deepEqual([meetings.has("m0"), meetings.has("m1")], [false, true]);
  assert.equal(n("SELECT COUNT(*) AS n FROM bookings WHERE calendar_retry_at IS NOT NULL"), 0);
});

test("the hosted app waits for Zoom before the account goes, but not forever", async (t) => {
  for (const back of [true, false]) {
    const { s, meetings, zoom, users } = await zoomOwner(t, 3);
    s.raw.exec("UPDATE users SET account_sub = 'sub_ava' WHERE id = 'ava'");
    zoom.down = true;
    assert.deepEqual(await deleteUser(s.env, "sub_ava"), { done: false, retryAfterSeconds: 60 });
    assert.deepEqual(await deleteUser(s.env, "sub_ava"), { done: false, retryAfterSeconds: 3600 });
    zoom.down = !back;
    for (let i = 0; i < 10; i++) await retryCalendar(s.env.DB, ownerCalendar(s.env), Date.now() + 3 * DAY);
    assert.deepEqual(await deleteUser(s.env, "sub_ava"), { done: true });
    assert.deepEqual([meetings.size, users()], [back ? 0 : 3, 0]);
  }
});

test("someone closing their own account isn't held up by Zoom, and hears how many are left", async (t) => {
  const { s, ava, zoom, users } = await zoomOwner(t, 2);
  zoom.down = true;
  const r = await deleteAccount(s.env, ava);
  assert.deepEqual([r.deleted, r.deleted && r.left_behind, users()], [true, 2, 0]);
});

test("while an account is closing, nobody is booked with its owner through a team, and a retry under way isn't cut short", async (t) => {
  const { s, n, meetings, zoom, users } = await zoomOwner(t, 1);
  s.raw.exec("UPDATE users SET account_sub = 'sub_ava' WHERE id = 'ava'");
  const bo = s.owner("bo");
  await s.call(bo, "create_event_type", { slug: "team", title: "Team", minutes: 30 });
  const team = (s.raw.prepare("SELECT id FROM event_types WHERE slug = 'team'").get() as { id: string }).id;
  s.insert("event_type_hosts", { event_type_id: team, user_id: "ava", position: 0 });
  zoom.down = true;
  assert.equal((await deleteUser(s.env, "sub_ava")).done, false);
  assert.equal(n("SELECT COUNT(*) AS n FROM event_type_hosts WHERE user_id = 'ava'"), 0);
  // The account service asks at the very moment Zoom is being tried again.
  const before = globalThis.fetch;
  let asked: unknown;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (init?.method === "DELETE") asked ??= (await deleteUser(s.env, "sub_ava")).done;
    return before(input, init);
  }) as typeof fetch;
  await retryCalendar(s.env.DB, ownerCalendar(s.env), Date.now() + HOUR);
  assert.deepEqual([asked, users(), meetings.size], [false, 1, 1]);
});
