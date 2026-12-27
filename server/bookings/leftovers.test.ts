import { test } from "node:test";
import assert from "node:assert/strict";
import { cancelBooking, makeMeeting, retryCalendar, type Calendar } from "./booking.ts";
import { queueMissed } from "../mail/email.ts";
import { HOUR, setup } from "../test/owner.fake.ts";

/** A booking an hour from now or later, that nobody has been emailed about. */
async function unmailed(env: Record<string, string>) {
  const s = setup(env), ava = s.owner("ava");
  await s.call(ava, "create_event_type", { slug: "free", title: "Chat", minutes: 30 });
  const et = s.raw.prepare("SELECT * FROM event_types WHERE slug = 'free'").get() as any, start = Math.ceil(Date.now() / HOUR) * HOUR + 24 * HOUR;
  s.insert("bookings", { id: "bk_1", event_type_id: et.id, user_id: "ava", start_utc: start, end_utc: start + HOUR / 2, guest_name: "Gia", guest_email: "g@example.com", created_at: 0, scheduled_at: Date.now() - 300_000 });
  const mails = () => s.raw.prepare("SELECT mail FROM emails WHERE booking_id = 'bk_1'").all().map((r: any) => r.mail as string);
  return { s, ava, et, start, mails };
}

test("a missed email is never sent with a manage link that leads nowhere", async () => {
  const emails = { RESEND_API_KEY: "k", EMAIL_FROM: "a@b.example" };
  const bare = await unmailed(emails);
  bare.s.env.APP_URL = undefined;
  await queueMissed(bare.s.env);
  assert.deepEqual(bare.mails(), [], "nowhere to link to");
  bare.s.raw.exec("UPDATE bookings SET origin = 'https://mine.test'");
  await queueMissed(bare.s.env);
  assert.match(bare.mails().join(), /https:\/\/mine\.test\/manage\//);
  const set = await unmailed({ ...emails, APP_URL: "https://book.test" });
  await queueMissed(set.s.env);
  assert.match(set.mails().join(), /https:\/\/book\.test\/manage\//);
});

test("a booking cancelled before its event's retry still has that event looked for and removed", async () => {
  const { s, ava, et } = await unmailed({});
  const gone: string[] = [];
  const cal = { busy: async () => [], createEvent: async () => { throw new Error("answer lost"); }, forgetEvent: async (_u: unknown, _e: unknown, b: { id: string }) => { gone.push(b.id); } } as unknown as Calendar;
  await makeMeeting(s.env.DB, cal, ava, { ...et, location: null }, s.raw.prepare("SELECT * FROM bookings").get() as any);
  await cancelBooking(s.env.DB, cal, ava, "bk_1");
  await retryCalendar(s.env.DB, cal, Date.now() + 24 * HOUR);
  assert.deepEqual(gone, ["bk_1"]);
});
