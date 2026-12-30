import { test } from "node:test";
import assert from "node:assert/strict";
import { caldavAccount } from "./caldav.ts";
import { googleAccount } from "./google.ts";
import { outlookAccount } from "./outlook.ts";
import { seal } from "../shared/seal.ts";

const user = { id: "u", name: "Ava Lee", email: "ava@example.com", timezone: "UTC" } as never;
const et = { title: "Chat", seats: 1, description: "" } as never;
const at = (h: number) => Date.UTC(2027, 0, 12, h);
/** A booking that was moved to 15:00 after a first try to add it at 10:00 went unanswered. */
const b = { id: "b1", start_utc: at(15), end_utc: at(16), guest_name: "Gus", guest_email: "gus@example.com", answers: [], location: null, ics_seq: 1, created_at: 0 } as never;

async function withFetch(fake: typeof fetch, run: () => Promise<unknown>) {
  const real = globalThis.fetch;
  globalThis.fetch = fake;
  try { await run(); } finally { globalThis.fetch = real; }
}

test("retrying a CalDAV event that did get added puts it at the booking's time", async () => {
  const env = { TOKEN_KEY: "01".repeat(32), APP_NAME: "Booking" } as never;
  const row = { username: "u", password_enc: await seal(env, "p"), calendars: "[]" } as never;
  let file = "DTSTART:20270112T100000Z";
  await withFetch((async (_url: unknown, init: RequestInit) => {
    if (new Headers(init.headers).get("if-none-match") === "*") return new Response("", { status: 412 });
    file = String(init.body);
    return new Response(null, { status: 204 });
  }) as typeof fetch, () => caldavAccount(env, row).createEvent(user, et, b, "https://dav.test/cal/"));
  assert.match(file, /DTSTART:20270112T150000Z/);
});

test("retrying an Outlook event that did get added moves it to the booking's time", async () => {
  const env = { TOKEN_KEY: "01".repeat(32) } as never;
  const row = { access_token_enc: await seal(env, "t"), access_expires: Date.now() + 3_600_000 } as never;
  const patched: string[] = [];
  await withFetch((async (_url: unknown, init: RequestInit) => {
    if (init.method === "PATCH") { patched.push(JSON.parse(String(init.body)).start.dateTime); return Response.json({}); }
    // Microsoft keeps one event per transactionId: the first try's.
    return Response.json({ id: "ev1", start: { dateTime: "2027-01-12T10:00:00.0000000", timeZone: "UTC" } }, { status: 201 });
  }) as typeof fetch, () => outlookAccount(env, row).createEvent(user, et, b, "cal"));
  assert.deepEqual(patched, ["2027-01-12T15:00:00"]);
});

test("an event whose id was never heard can still be removed, on Google and CalDAV", async () => {
  const env = { TOKEN_KEY: "01".repeat(32) } as never;
  const key = await seal(env, "t"), asked: string[] = [];
  await withFetch((async (url: unknown, init: RequestInit) => {
    asked.push(`${init.method} ${url}`);
    return new Response("gone", { status: 404 });
  }) as typeof fetch, async () => {
    await googleAccount(env, { access_token_enc: key, access_expires: Date.now() + 3_600_000 } as never).forgetEvent!(b, "cal@x");
    await caldavAccount(env, { username: "u", password_enc: key, calendars: "[]" } as never).forgetEvent!(b, "https://dav.test/cal/");
  });
  assert.deepEqual(asked, ["DELETE https://www.googleapis.com/calendar/v3/calendars/cal%40x/events/b1?sendUpdates=all", "DELETE https://dav.test/cal/b1%40booking.ics"]);
});
