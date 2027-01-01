// A calendar change given up while the calendar was broken is tried again once its owner reconnects.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as B from "../bookings/booking.ts";
import { DAY, HOUR, setup } from "../test/owner.fake.ts";
import { seal } from "../shared/seal.ts";
import { ownerCalendar } from "./calendar.ts";
import { save } from "./connections.ts";

/** An owner with a Google calendar and one booking a month ahead. `google.broken` ends the sign-in; `google.wrote` lists the writes it took. */
async function host(booking: Record<string, unknown> = {}) {
  const s = setup({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret", TOKEN_KEY: "ab".repeat(32) }), ava = s.owner("ava");
  await s.call(ava, "create_event_type", { slug: "free", title: "Chat", minutes: 30 });
  const type = s.raw.prepare("SELECT id FROM event_types WHERE slug = 'free'").get()!.id as string, start = Math.ceil((Date.now() + 30 * DAY) / HOUR) * HOUR;
  s.insert("calendar_connections", { id: "c1", user_id: "ava", account_email: "ava@example.com", refresh_token_enc: await seal(s.env, "r"), access_token_enc: await seal(s.env, "a"), access_expires: Date.now() + 99 * DAY, created_at: 0 });
  const add = (id: string, user_id: string, more: Record<string, unknown> = {}) => s.insert("bookings", { id, event_type_id: type, user_id, start_utc: start, end_utc: start + 30 * 60_000,
    guest_name: "Gia", guest_email: "g@example.com", created_at: 0, scheduled_at: 0, ...more });
  add("bk_1", "ava", booking);
  const google = { broken: false, failing: false, wrote: [] as string[] };
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? "GET";
    if (url.includes("resend.com") || url.includes("hooks.example.com")) return Response.json({ id: "e" });
    if (url.includes("/token")) return google.broken ? Response.json({ error: "invalid_grant" }, { status: 400 }) : Response.json({ access_token: "a2", expires_in: 3600 });
    if (url.endsWith("/freeBusy")) return Response.json({ calendars: { primary: { busy: [] } } });
    if (google.failing) return new Response(null, { status: 500 });
    if (method !== "GET") google.wrote.push(method);
    return Response.json({ id: "ev1" });
  }) as typeof fetch;
  const breaks = () => { google.broken = true; s.raw.exec("UPDATE calendar_connections SET access_expires = 0"); };
  const row = (id = "bk_1") => ({ ...s.raw.prepare("SELECT calendar_tries AS tries, calendar_retry_at AS at FROM bookings WHERE id = ?").get(id) }) as { tries: number; at: number | null };
  const job = (now: number) => B.retryCalendar(s.env.DB, ownerCalendar(s.env), now);
  /** Every retry fails until none is left. */
  const giveUp = async () => {
    for (let i = 0; i < 20 && row().at !== null; i++) await job(row().at!);
    assert.deepEqual(row(), { tries: 9, at: null }, "given up");
  };
  const reconnect = async () => {
    google.broken = google.failing = false;
    await save(s.env, "google", "ava", { id: "c1" }, ["account_email"], { account_email: "ava@example.com", refresh_token_enc: await seal(s.env, "r2"), access_token_enc: await seal(s.env, "a2"), access_expires: Date.now() + 99 * DAY });
    await job(Date.now() + 1);
  };
  return { ...s, ava, type, add, google, breaks, row, job, giveUp, reconnect, done: () => { globalThis.fetch = real; } };
}

test("a cancel given up while the calendar was broken is made after reconnecting", async () => {
  const s = await host({ calendar_event_id: "primary/ev1", calendar_connection: "c1" });
  try {
    s.breaks();
    await s.call(s.ava, "cancel_booking", { id: "bk_1", confirm: true });
    await s.giveUp();
    // Another owner's, and a meeting that's over: neither is this reconnect's to redo.
    s.owner("bo");
    s.add("bk_bo", "bo", { calendar_tries: 9, status: "cancelled" });
    s.add("bk_old", "ava", { calendar_tries: 9, status: "cancelled", start_utc: 0, end_utc: 1 });
    await s.reconnect();
    assert.deepEqual(s.google.wrote, ["DELETE"]);
    assert.deepEqual([s.row(), s.row("bk_bo"), s.row("bk_old")], [{ tries: 0, at: null }, { tries: 9, at: null }, { tries: 9, at: null }]);
  } finally { s.done(); }
});

test("a move given up is made after reconnecting", async () => {
  const s = await host({ calendar_event_id: "primary/ev1", calendar_connection: "c1" });
  try {
    // The move itself fails, and the sign-in ends before a retry gets through.
    s.google.failing = true;
    const start = s.raw.prepare("SELECT start_utc FROM bookings WHERE id = 'bk_1'").get()!.start_utc as number;
    await s.call(s.ava, "reschedule_booking", { id: "bk_1", start: new Date(start + DAY).toISOString(), confirm: true });
    s.breaks();
    await s.giveUp();
    await s.reconnect();
    assert.deepEqual(s.google.wrote, ["PATCH"], "the time; who is on one guest's own entry is left alone");
  } finally { s.done(); }
});

test("a new booking's entry given up is added after reconnecting", async () => {
  const s = await host({ status: "pending" });
  try {
    s.breaks();
    await s.call(s.ava, "approve_booking", { id: "bk_1", confirm: true });
    await s.giveUp();
    await s.reconnect();
    assert.deepEqual(s.google.wrote, ["POST"]);
  } finally { s.done(); }
});

test("a retry that fails is tried again, even when its next time falls on the claim's own", async (t) => {
  const s = await host({ calendar_tries: 1, calendar_retry_at: 1 }), now = Date.now();
  t.mock.method(Date, "now", () => now);
  try {
    s.google.failing = true;
    await s.job(now);
    assert.deepEqual(s.row(), { tries: 2, at: now + 600_000 });
  } finally { s.done(); }
});
