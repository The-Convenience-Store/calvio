// A backlog of calendar changes is worked off in one timer run, after everything else, and stops cleanly when the calls run out.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../index.ts";
import { HOUR, setup } from "../test/owner.fake.ts";
import { seal } from "../shared/seal.ts";

console.error = () => {};

/** Runs the timer once over `n` cancelled bookings whose calendar entries are still to go. Calls out past `calls` fail as Cloudflare's do. */
async function run(n: number, calls = Infinity, mail = false) {
  const asked: string[] = [];
  const s = setup({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret", TOKEN_KEY: "ab".repeat(32), EMAIL: { send: async () => { asked.push("mail"); return { messageId: "m" }; } }, EMAIL_FROM: "a@example.com" });
  await s.call(s.owner("ava"), "create_event_type", { slug: "free", title: "Chat", minutes: 30 });
  const type = s.raw.prepare("SELECT id FROM event_types WHERE slug = 'free'").get()!.id as string, start = Date.now() + 48 * HOUR;
  s.insert("calendar_connections", { id: "c1", user_id: "ava", refresh_token_enc: await seal(s.env, "r"), access_token_enc: await seal(s.env, "a"), access_expires: Date.now() + 99 * HOUR, created_at: 0 });
  for (let i = 0; i < n; i++) s.insert("bookings", { id: "bk_" + i, event_type_id: type, user_id: "ava", start_utc: start + i * HOUR, end_utc: start + i * HOUR + HOUR / 2, guest_name: "G", guest_email: "g@example.com", created_at: 0, scheduled_at: 0, status: "cancelled", calendar_event_id: "primary/ev" + i, calendar_connection: "c1", manage_hash: "h" + i, calendar_retry_at: 1, calendar_tries: 2 });
  if (mail) s.insert("emails", { id: "cancelled:bk_0:guest", booking_id: "bk_0", to_addr: "g@example.com", mail: JSON.stringify({ to: "g@example.com", subject: "s", text: "t", html: "t" }), next_at: 1, created_at: Date.now() });
  const real = globalThis.fetch;
  globalThis.fetch = (async (_u: unknown, init?: RequestInit) => {
    if (init?.method !== "DELETE") return Response.json({});
    if (asked.filter((a) => a === "delete").length >= calls) throw new Error("Too many subrequests.");
    asked.push("delete");
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  try {
    const jobs: Promise<unknown>[] = [];
    await worker.scheduled({} as never, s.env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as never);
    await Promise.all(jobs);
  } finally { globalThis.fetch = real; }
  const rows = (where: string) => (s.raw.prepare("SELECT COUNT(*) AS n FROM bookings WHERE " + where).get() as any).n as number;
  return { asked, rows };
}

test("sixty due calendar changes are all made in one run", async () => {
  const { asked, rows } = await run(60);
  assert.deepEqual([asked.length, rows("calendar_retry_at IS NOT NULL")], [60, 0]);
});

test("a run that's out of calls leaves the rest due, with their tries as they were", async () => {
  const { asked, rows } = await run(60, 25);
  assert.deepEqual([asked.length, rows("calendar_retry_at = 1 AND calendar_tries = 2"), rows("calendar_retry_at IS NULL")], [25, 35, 25]);
});

test("waiting mail goes out before the extra batches", async () => {
  const { asked } = await run(30, Infinity, true);
  assert.deepEqual([asked.filter((a) => a === "delete").length, asked.indexOf("mail")], [30, 10]);
});
