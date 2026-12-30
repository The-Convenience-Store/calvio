import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../index.ts";
import { HOUR, setup } from "../test/owner.fake.ts";
import { seal } from "../shared/seal.ts";

test("a calendar removal Google didn't take is tried again by the background job", async () => {
  const s = setup({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret", TOKEN_KEY: "ab".repeat(32) }), ava = s.owner("ava");
  await s.call(ava, "create_event_type", { slug: "free", title: "Chat", minutes: 30 });
  const type = s.raw.prepare("SELECT id FROM event_types WHERE slug = 'free'").get()!.id as string, start = Date.now() + 48 * HOUR;
  s.insert("calendar_connections", { id: "c1", user_id: "ava", refresh_token_enc: await seal(s.env, "r"), access_token_enc: await seal(s.env, "a"), access_expires: Date.now() + 99 * HOUR, created_at: 0 });
  s.insert("bookings", { id: "bk_1", event_type_id: type, user_id: "ava", start_utc: start, end_utc: start + HOUR, guest_name: "G", guest_email: "g@example.com", created_at: 0, scheduled_at: 0, calendar_event_id: "primary/ev1", calendar_connection: "c1" });
  const realFetch = globalThis.fetch, realNow = Date.now, asked: string[] = [];
  let down = true;
  globalThis.fetch = async (input, init) => {
    if (init?.method !== "DELETE") return Response.json({});
    asked.push(down ? "failed" : "removed");
    return new Response(null, { status: down ? 500 : 204 });
  };
  try {
    await s.call(ava, "cancel_booking", { id: "bk_1", confirm: true });
    down = false;
    Date.now = () => realNow() + HOUR;
    const jobs: Promise<unknown>[] = [];
    await worker.scheduled({} as never, s.env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as never);
    await Promise.all(jobs);
  } finally { globalThis.fetch = realFetch; Date.now = realNow; }
  assert.deepEqual(asked, ["failed", "removed"]);
});
