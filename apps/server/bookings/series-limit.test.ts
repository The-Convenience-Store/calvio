// A run of 26 with Google and Zoom needs more outgoing calls than one request may make.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, HOUR, MIN, setup } from "../test/owner.fake.ts";
import { seal } from "../shared/seal.ts";
import { ownerCalendar } from "../calendar/calendar.ts";
import * as B from "./booking.ts";

const LIMIT = 50;

test("booking and cancelling a run of 26: what one request can't do, the retry does", async (t) => {
  const G = "https://g.test";
  const s = setup({ TOKEN_KEY: "11".repeat(32), GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "y", GOOGLE_TOKEN_URL: G + "/token", GOOGLE_API_URL: G,
    ZOOM_CLIENT_ID: "z", ZOOM_CLIENT_SECRET: "z", ZOOM_OAUTH_URL: G + "/zoom", ZOOM_API_URL: G + "/zoom" });
  const u = s.owner("ava");
  s.raw.prepare("INSERT INTO calendar_connections (id, user_id, account_email, refresh_token_enc, access_expires, created_at) VALUES ('c', 'ava', 'a@example.com', ?, 0, 0)").run(await seal(s.env, "r"));
  s.raw.prepare("INSERT INTO zoom_connections (user_id, refresh_token_enc, created_at) VALUES ('ava', ?, 0)").run(await seal(s.env, "r"));
  await s.call(u, "create_event_type", { title: "Chat", slug: "chat", minutes: 30 });
  s.raw.prepare("UPDATE event_types SET location = ?, repeats = ?").run(JSON.stringify({ kind: "zoom" }), JSON.stringify({ every: [1], max: 26 }));

  let calls = 0, made = 0;
  const meetings = new Set<string>(), entries = new Set<string>();
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (url: string, init: any) => {
    if (++calls > LIMIT) throw new Error("Too many subrequests.");
    const to = new URL(String(url)), method = init?.method ?? "GET", last = to.pathname.split("/").pop()!;
    if (last === "token") return Response.json({ access_token: "a", refresh_token: "r", expires_in: 3600 });
    if (last === "freeBusy") return Response.json({ calendars: { primary: { busy: [] } } });
    if (to.pathname.startsWith("/zoom/")) {
      if (method === "POST") { meetings.add(String(++made)); return Response.json({ id: made, join_url: "https://zoom.test/j/" + made }); }
      if (method === "DELETE") meetings.delete(last);
    } else {
      if (method === "POST") { const { id } = JSON.parse(init.body); entries.add(id); return Response.json({ id }); }
      if (method === "DELETE") entries.delete(last);
    }
    return new Response(null, { status: 204 });
  });
  // Each timer run is its own invocation, with its own calls.
  let now = Date.now();
  const timer = async () => { calls = 0; now += 20 * MIN; await B.retryCalendar(s.env.DB, ownerCalendar(s.env), now); };

  const first = Math.floor(Date.now() / DAY + 3) * DAY + 10 * HOUR, starts = Array.from({ length: 26 }, (_, i) => first + i * 7 * DAY);
  const res = await s.req("/api/book", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ handle: "ava", slug: "chat", start: first, name: "Made Up", email: "guest@example.com", repeat: { every_weeks: 1, starts } }) });
  assert.equal(res.status, 201);
  assert.ok(entries.size < 26, "one request can't make them all");
  await timer();
  assert.deepEqual([meetings.size, entries.size], [26, 26]);

  calls = 0;
  await s.call(u, "cancel_series", { id: (s.raw.prepare("SELECT id FROM booking_series").get() as any).id, confirm: true });
  assert.ok(meetings.size + entries.size > 0, "one request can't remove them all");
  await timer();
  assert.deepEqual([meetings.size, entries.size], [0, 0]);
});
