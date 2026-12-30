// The day's email cap, and what a stored reason says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../test/owner.fake.ts";
import { flush, mailer, notify } from "./email.ts";

const mail = { to: "a@b.c", subject: "s", text: "t", html: "h" };
/** How many of `tries` mails of one kind get out. */
async function out(send: ReturnType<typeof mailer>, key: string, tries: number) {
  let n = 0;
  for (let i = 0; i < tries; i++) await send(mail, key + i).then(() => n++, () => {});
  return n;
}
async function capped(cap: string, run: (send: ReturnType<typeof mailer>) => Promise<void>, more = {}) {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ id: "x" })) as typeof fetch;
  try { await run(mailer(setup({ RESEND_API_KEY: "k", EMAIL_FROM: "a@b.c", EMAIL_DAILY_CAP: cap, ...more }).env)); } finally { globalThis.fetch = real; }
}

test("booking mail can't use up the part of the day's cap kept for sign-in links", () => capped("50", async (send) => {
  assert.equal(await out(send, "booked:", 60), 40);
  assert.equal(await out(send, "invite:", 5), 0);
  assert.equal(await out(send, "magic:", 20), 10);
  assert.equal(await out(send, "booked:", 5), 0);
}));

test("sign-in links can use the whole cap, and nothing goes past it", () => capped("10", async (send) => {
  assert.equal(await out(send, "magic:", 7), 7);
  assert.equal(await out(send, "booked:", 20), 3);
  assert.equal(await out(send, "magic:", 5), 0);
}));

test("hosted: Platform signs people in, so booking mail gets the whole cap", () => capped("50", async (send) => {
  assert.equal(await out(send, "booked:", 60), 50);
}, { ACCOUNT_URL: "https://account.test" }));

test("a cap under 5 keeps nothing back", async () => {
  for (const [cap, booked] of [["1", 1], ["4", 4], ["5", 4]] as const) await capped(cap, async (send) => {
    assert.equal(await out(send, "booked:", 9), booked, cap);
    assert.equal(await out(send, "magic:", 9), Number(cap) - booked, cap);
  });
});

test("a cap that can't be read stops sign-in links too", () => capped("lots", async (send) => {
  assert.equal(await out(send, "magic:", 2) + await out(send, "booked:", 2), 0);
}));

test("a reminder held until its meeting started says so, and a cancelled one still says cancelled", async () => {
  const s = setup({ RESEND_API_KEY: "k", EMAIL_FROM: "a@b.c" }), ava = s.owner("ava"), H = 3_600_000, t0 = Date.now();
  await s.call(ava, "create_event_type", { slug: "free", title: "Chat", minutes: 30 });
  const type = s.raw.prepare("SELECT id FROM event_types WHERE slug = 'free'").get()!.id as string;
  for (const id of ["bk_late", "bk_gone"]) {
    s.insert("bookings", { id, event_type_id: type, user_id: "ava", start_utc: t0 + H, end_utc: t0 + 2 * H, guest_name: "Gia", guest_email: "g@example.com", created_at: 0, scheduled_at: 0 });
    await notify(s.env, "remind1", id, { scheduled: 0 });
  }
  s.raw.exec("UPDATE bookings SET status = 'cancelled' WHERE id = 'bk_gone'");
  const realNow = Date.now;
  Date.now = () => t0 + 3 * H;
  try { await flush(s.env, async () => null); } finally { Date.now = realNow; }
  const why = Object.fromEntries(s.raw.prepare("SELECT booking_id, error FROM emails WHERE id LIKE 'remind1:%:guest'").all().map((r: any) => [r.booking_id, r.error]));
  assert.deepEqual(why, { bk_late: "Not sent: the meeting had already started", bk_gone: "Not sent: the booking was cancelled or moved" });
});
