import { changed } from "../test/d1.fake.ts";
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import worker from "../index.ts";
import { runTool } from "../assistant/mcp.ts";
import { seal } from "../calendar/google.ts";
import { flush } from "../mail/email.ts";
import { flushHooks } from "../hooks/webhooks.ts";
import { hashToken } from "../bookings/booking.ts";
import { TABLES } from "./erase.ts";
import { deleteAccount, exportData } from "./account.ts";

const DAY = 86_400_000, H = 3_600_000, G = "https://g.test", HOOK = "https://hooks.example.com/in", MARK = "zzmarker", GUEST = `${MARK}@example.com`, realFetch = globalThis.fetch;
type Call = { method: string; path: string; body: any };
let env: any, raw: DatabaseSync, calls: Call[], mails: any[], hooked: any[], down: string[], waiting: Promise<any>[];

function d1() {
  raw = new DatabaseSync(":memory:");
  const dir = join(import.meta.dirname, "../migrations");
  for (const f of readdirSync(dir).sort()) raw.exec(readFileSync(join(dir, f), "utf8"));
  raw.exec("PRAGMA foreign_keys = ON");
  const run = (sql: string, args: any[]) => ({ success: true, meta: { changes: changed(raw, sql, args) } });
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => { assert.ok(a.length <= 100, "D1 takes 100 values at most"); return stmt(sql, a); }, first: async () => raw.prepare(sql).get(...args) ?? null, all: async () => ({ results: raw.prepare(sql).all(...args) }),
    run: async () => run(sql, args), now: () => /^\s*SELECT/i.test(sql) ? { results: raw.prepare(sql).all(...args) } : run(sql, args) });
  // Like D1, a batch is one transaction.
  return { prepare: (sql: string) => stmt(sql), batch: async (s: any[]) => { raw.exec("BEGIN"); try { const out = s.map((x) => x.now()); raw.exec("COMMIT"); return out; } catch (e) { raw.exec("ROLLBACK"); throw e; } } };
}
const insert = (table: string, row: Record<string, any>) => raw.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => "?")})`).run(...Object.values(row));
const count = (sql: string, ...a: any[]) => (raw.prepare(sql).get(...a) as any).n as number;
const row = (id: string) => raw.prepare("SELECT * FROM bookings WHERE id = ?").get(id) as any;
const tables = () => (raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as any[]).map((t) => t.name as string);
/** Every table that still holds the word anywhere. */
const holding = (word: string) => tables().filter((t) => JSON.stringify(raw.prepare(`SELECT * FROM ${t}`).all()).toLowerCase().includes(word));
const tool = (name: string, args: any = {}, who = "ava") => runTool(env, raw.prepare("SELECT * FROM users WHERE id = ?").get(who) as any, name, args, false) as Promise<any>;
const erase = (bookings: number, more: any = {}, who = "ava") => tool("delete_guest_data", { email: GUEST, bookings, confirm: true, ...more }, who);
/** Everything started in the background, then whatever is still due. */
const settle = async () => { while (waiting.length) await waiting.shift(); await flush(env); await flushHooks(env); };

let n = 0;
/** A booking days from now. Its event is on Google unless told otherwise. */
function booking(days: number, more: any = {}) {
  const id = more.id ?? "bk_" + ++n, start = Math.floor(Date.now() / H) * H + days * DAY;
  insert("bookings", { id, event_type_id: "et_ava", user_id: "ava", start_utc: start, end_utc: start + H, guest_name: `Zed ${MARK}`, guest_email: GUEST, guest_tz: "Asia/Tokyo", status: "confirmed", created_at: start - 5 * DAY, scheduled_at: start - 5 * DAY,
    answers: JSON.stringify([{ question: "Why", answer: `${MARK} answer` }]), location: JSON.stringify({ kind: "phone", number: `+1 ${MARK}` }), meet_url: `https://meet.test/${MARK}`, manage_hash: "h" + id,
    calendar_event_id: "ev_" + id, origin: "https://book.test", ...more });
  return id;
}

beforeEach(async () => {
  env = { DB: d1(), APP_NAME: "booking", LINK_KEY: "link-key", TOKEN_KEY: "11".repeat(32), origin: "https://book.test", waitUntil: (p: Promise<any>) => void waiting.push(p),
    GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gs", GOOGLE_AUTH_URL: G + "/auth", GOOGLE_TOKEN_URL: G + "/token", GOOGLE_API_URL: G + "/g", GOOGLE_REVOKE_URL: G + "/revoke",
    OUTLOOK_CLIENT_ID: "oid", OUTLOOK_CLIENT_SECRET: "os", MICROSOFT_API_URL: G + "/ms", OUTLOOK_AUTH_URL: G + "/msauth",
    ZOOM_CLIENT_ID: "zid", ZOOM_CLIENT_SECRET: "zs", ZOOM_API_URL: G + "/zoom", ZOOM_AUTH_URL: G,
    RESEND_API_KEY: "key", EMAIL_FROM: "Book <book@example.com>", RESEND_API_URL: G + "/mail" };
  calls = []; mails = []; hooked = []; down = []; waiting = [];
  for (const id of ["ava", "bob"]) {
    insert("users", { id, handle: id, name: id === "ava" ? "Ava" : "Bob", email: id + "@example.com", timezone: "UTC" });
    insert("event_types", { id: "et_" + id, user_id: id, slug: "chat", title: "Chat", minutes: 60 });
  }
  const later = Date.now() + DAY, access = await seal(env, "a"), refresh = await seal(env, "r");
  insert("calendar_connections", { user_id: "ava", account_email: "ava@example.com", refresh_token_enc: refresh, access_token_enc: access, access_expires: later, created_at: 0 });
  insert("webhooks", { id: "wh_1", user_id: "ava", url: HOOK, events: JSON.stringify(["booked", "cancelled", "guest_deleted"]), secret: "s", created_at: 0 });
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = new URL(String(input)), text = String(init?.body ?? ""), body = text.startsWith("{") ? JSON.parse(text) : text;
    if (url.href === HOOK) { hooked.push(body); return down.includes("hook") ? new Response("no", { status: 500 }) : new Response("ok"); }
    assert.equal(url.origin, G, String(input));
    if (url.pathname.startsWith("/mail")) { mails.push(body); return Response.json({ id: "m" + mails.length }); }
    calls.push({ method: init?.method ?? "GET", path: url.pathname + url.search, body });
    if (down.some((d) => url.pathname.includes(d))) return new Response("no", { status: url.pathname.includes("gone") ? 404 : 500 });
    return Response.json({ id: "ev1" });
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });
const cal = () => calls.filter((c) => c.path.startsWith("/g/"));

test("after deleting a guest nothing about them is left in any table", async () => {
  const past = booking(-9), soon = booking(3, { location: JSON.stringify({ kind: "zoom", meeting_id: "z1", join_url: MARK }), manage_hash: await hashToken("tok") }), old = booking(-20, { status: "cancelled", cancelled_by: "guest", cancel_reason: MARK }),
    no = booking(-15, { status: "declined", cancel_reason: MARK, calendar_event_id: null }), upper = booking(-5, { guest_email: GUEST.toUpperCase() });
  insert("zoom_connections", { user_id: "ava", refresh_token_enc: await seal(env, "r"), access_token_enc: await seal(env, "a"), access_expires: Date.now() + DAY, created_at: 0 });
  for (const id of [past, soon, no]) {
    insert("emails", { id: `booked:${id}:guest`, booking_id: id, to_addr: GUEST, mail: JSON.stringify({ to: GUEST, text: MARK }), status: "sent", next_at: 0, created_at: 0 });
    insert("webhook_deliveries", { id: "whd_" + id, webhook_id: "wh_1", user_id: "ava", event: "booked", payload: JSON.stringify({ booking: { id, guest: MARK } }), booking_id: id, status: "sent", next_at: Date.now(), created_at: 0 });
    await tool("add_meeting_note", { booking_id: id, text: MARK });
  }
  insert("polls", { id: "po", user_id: "ava", event_type_id: "et_ava", title: "T", token: "t", created_at: 0 });
  insert("poll_votes", { id: "v", poll_id: "po", name: MARK, email: GUEST, choices: "{}", edit_hash: "e", created_at: 0, updated_at: 0 });

  const seen = await tool("find_guest_data", { email: `  ${GUEST.toUpperCase()} ` });
  assert.deepEqual([seen.bookings, seen.upcoming, seen.emails, seen.notes, seen.poll_answers, seen.past_in_calendars], [5, 1, 3, 3, 1, ["Google Calendar"]]);
  const asked = await tool("delete_guest_data", { email: GUEST, bookings: 5 });
  assert.match(asked.status, /^Not done yet/);
  assert.deepEqual([row(soon).status, calls.length], ["confirmed", 0]);

  const done = await erase(5);
  assert.deepEqual([done.deleted, done.bookings, done.cancelled, done.poll_answers, done.by_hand, done.remaining], [true, 5, 1, 1, [], 0]);
  await settle();
  // The timer: the cancellation, then guest_deleted on the run after.
  await flushHooks(env);
  await flushHooks(env);
  assert.deepEqual(holding(MARK), []);
  // The shell of each booking stays.
  assert.deepEqual([past, soon, old, no, upper].map((id) => row(id).status), ["confirmed", "cancelled", "cancelled", "declined", "confirmed"]);
  assert.deepEqual([row(past).guest_name, row(past).guest_email, row(past).manage_hash], ["Deleted guest", "", null]);
  // One email each for the upcoming meeting, none about past ones, and Google is told to stay quiet about those.
  assert.deepEqual(mails.map((m) => m.to).flat().sort(), ["ava@example.com", GUEST]);
  assert.deepEqual(cal().filter((c) => c.path.includes("ev_" + past)).map((c) => [c.method, c.path.split("?")[1]]), [["DELETE", "sendUpdates=none"]]);
  assert.ok(cal().filter((c) => !c.path.includes("ev_" + soon)).every((c) => c.path.endsWith("sendUpdates=none")));
  assert.ok(calls.some((c) => c.method === "DELETE" && c.path === "/zoom/meetings/z1"));
  // Webhooks hear the cancellation, then ids only.
  const told = hooked.find((h) => h.event === "guest_deleted");
  assert.deepEqual(told.bookings.sort(), [past, soon, old, no, upper].sort());
  assert.ok(!JSON.stringify(told).includes(MARK));
  assert.ok(hooked.some((h) => h.event === "cancelled"));
  assert.equal((await worker.fetch(new Request("https://book.test/manage/tok", { headers: { "cf-connecting-ip": "10.1.1.1" } }), env, { waitUntil: () => {} } as any)).status, 404);

  // Again finds nothing and changes nothing.
  assert.equal((await tool("find_guest_data", { email: GUEST })).bookings, 0);
  mails.length = 0;
  assert.deepEqual([(await erase(0)).bookings, mails.length, count("SELECT COUNT(*) AS n FROM guest_erasures")], [0, 0, 1]);
  const out = await exportData(env, raw.prepare("SELECT * FROM users WHERE id = 'ava'").get() as any);
  assert.deepEqual(out.guests_deleted.map((g: any) => g.bookings), [5]);
  await deleteAccount(env, raw.prepare("SELECT * FROM users WHERE id = 'ava'").get() as any);
  assert.equal(count("SELECT COUNT(*) AS n FROM guest_erasures"), 0);
});

test("every table is on the list, as holding guests' details or not", () => {
  assert.deepEqual(tables().filter((t) => !t.startsWith("sqlite_")).sort(), [...Object.keys(TABLES.guest), ...TABLES.none].sort(), "Add the new table to TABLES in erase.ts, and delete a guest's details from it if it holds any");
});

test("only this owner's bookings with exactly this guest are touched", async () => {
  const mine = booking(-2), near = booking(-3, { guest_email: "a" + GUEST }), under = booking(-4, { guest_email: GUEST.replace("k", "_") });
  const theirs = booking(-2, { user_id: "bob", event_type_id: "et_bob" });
  insert("polls", { id: "pb", user_id: "bob", event_type_id: "et_bob", title: "T", token: "tb", created_at: 0 });
  insert("poll_votes", { id: "vb", poll_id: "pb", name: "Z", email: GUEST, choices: "{}", edit_hash: "eb", created_at: 0, updated_at: 0 });
  const before = [near, under, theirs].map(row);
  await erase(1);
  assert.equal(row(mine).guest_email, "");
  assert.deepEqual([near, under, theirs].map(row), before);
  assert.equal(count("SELECT COUNT(*) AS n FROM poll_votes"), 1);
  await assert.rejects(tool("find_guest_data", { email: "%" }), /full email/);
});

test("a booking made after the preview stops it, and the new details come back", async () => {
  const soon = booking(2); booking(-2); booking(4);
  const r = await erase(2);
  assert.deepEqual([r.deleted, r.bookings, r.upcoming], [false, 3, 2]);
  await assert.doesNotReject(erase(undefined as any));
  assert.deepEqual([row(soon).status, calls.length, count("SELECT COUNT(*) AS n FROM guest_erasures")], ["confirmed", 0, 0]);
});

test("a shared meeting keeps its other guests, past and upcoming", async () => {
  raw.exec("UPDATE event_types SET seats = 5 WHERE id = 'et_ava'");
  const zoom = JSON.stringify({ kind: "zoom", meeting_id: "zg", join_url: "https://z.test" });
  for (const d of [-2, 2]) { booking(d, { calendar_event_id: "grp" + d, location: zoom }); booking(d, { id: "mate" + d, calendar_event_id: "grp" + d, location: zoom, guest_name: "Mia", guest_email: "mia@example.com" }); }
  const before = [row("mate-2"), row("mate2")];
  await erase(2);
  assert.ok(!calls.some((c) => c.method === "DELETE"), "neither the event nor the Zoom meeting goes");
  const past = cal().filter((c) => c.path.includes("grp-2"));
  assert.deepEqual(past.map((c) => [c.method, c.path.split("?")[1], c.body.attendees]), [["PATCH", "sendUpdates=none", [{ email: "mia@example.com", displayName: "Mia" }]]]);
  assert.deepEqual([row("mate-2"), row("mate2")], before);
});

test("a calendar that can't be reached doesn't stop it, and its dates are handed back", async () => {
  const a = booking(-2), b = booking(3); booking(-30, { status: "cancelled", calendar_event_id: "gone1" });
  down = ["/g/"];
  const r = await erase(3);
  assert.deepEqual(r.by_hand.map((x: any) => [x.start, x.where]), [a, b].map((id) => [new Date(row(id).start_utc).toISOString(), "Google Calendar"]));
  assert.equal(row(a).guest_email, "");
  // Disconnected since: the same, never a false "done".
  raw.exec("DELETE FROM calendar_connections");
  booking(-4);
  assert.equal((await erase(1)).by_hand.length, 1);
});

test("old Outlook meetings are left to the owner, since Outlook would email the guest", async () => {
  insert("outlook_connections", { user_id: "ava", refresh_token_enc: await seal(env, "r"), access_token_enc: await seal(env, "a"), access_expires: Date.now() + DAY, calendars: "[]", busy_ids: "[]", created_at: 0 });
  booking(-2, { calendar_event_id: "outlook:old" }); booking(2, { calendar_event_id: "outlook:new" });
  const r = await erase(2);
  assert.deepEqual(r.by_hand.map((x: any) => x.where), ["Outlook"]);
  const ms = calls.filter((c) => c.path.startsWith("/ms"));
  assert.ok(ms.length && ms.every((c) => c.method === "DELETE" && c.path.endsWith("new")));
});

test("past meetings stay in the calendar when the owner wants them", async () => {
  booking(-2); const soon = booking(2);
  const r = await erase(2, { keep_past_events: true });
  assert.deepEqual([r.by_hand, cal().every((c) => c.path.includes("ev_" + soon))], [[], true]);
});

test("a last email or webhook that keeps failing is deleted once it's given up on, and with emails off nothing waits", async () => {
  booking(2); down = ["hook"];
  await erase(1); await settle();
  assert.equal(count("SELECT COUNT(*) AS n FROM webhook_deliveries WHERE event = 'cancelled'"), 1);
  for (let i = 0; i < 6; i++) { raw.exec("UPDATE webhook_deliveries SET next_at = 0"); await flushHooks(env); }
  assert.deepEqual(holding(MARK), []);
  booking(3); delete env.RESEND_API_KEY; down = [];
  const id = booking(-1);
  insert("emails", { id: `cancelled:${id}:guest`, booking_id: id, to_addr: GUEST, mail: "{}", next_at: 0, created_at: 0 });
  await erase(2); await settle();
  assert.deepEqual(holding(MARK), []);
});

test("a regular of many years is deleted a part at a time, upcoming meetings first", async () => {
  for (let i = 1; i <= 59; i++) booking(-i, { calendar_event_id: null });
  const soon = booking(2);
  let left = 60, rounds = 0;
  for (; left; rounds++) { const r = await erase(left); assert.equal(r.deleted, true); left = r.remaining; if (!rounds) assert.equal(row(soon).status, "cancelled"); }
  assert.deepEqual([rounds, count("SELECT COUNT(*) AS n FROM bookings WHERE guest_email = ''")], [6, 60]);
});

// A handover whose removal at the first host didn't work yet leaves their entry, with the guest's name on it.
for (const [days, fails] of [[3, false], [-3, false], [3, true]] as const) test(`deleting a guest takes the ${days > 0 ? "upcoming" : "past"} entry off a first host${fails ? ", or says it's left" : ""}`, async () => {
  insert("calendar_connections", { user_id: "bob", account_email: "bob@example.com", refresh_token_enc: await seal(env, "r"), access_token_enc: await seal(env, "a"), access_expires: Date.now() + DAY, created_at: 0 });
  const id = booking(days, { handed_from: JSON.stringify([{ user: "bob", event: "ev_first", connection: null, zoom: null, seq: 1 }]), calendar_tries: 1, calendar_retry_at: Date.now() + H });
  if (fails) down.push("ev_first");
  const done = await erase(1);
  assert.equal(cal().filter((c) => c.method === "DELETE" && c.path.includes("ev_first")).length, 1);
  assert.deepEqual(done.by_hand.map((x: any) => x.where), fails ? ["Google Calendar"] : []);
  assert.equal(row(id).handed_from, null);
});

test("closing the account of a first host forgets the entry on their calendar", async () => {
  const id = booking(3, { handed_from: JSON.stringify([{ user: "bob", event: "bob@example.com/ev_first", connection: null, zoom: null, seq: 1 }]) });
  await deleteAccount(env, raw.prepare("SELECT * FROM users WHERE id = 'bob'").get() as any);
  assert.equal(row(id).handed_from, null);
});
