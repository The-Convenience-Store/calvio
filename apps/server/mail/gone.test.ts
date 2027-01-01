// Nothing goes out about a guest who was deleted, or "booked" about a meeting that has since been cancelled.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, MIN, setup } from "../test/owner.fake.ts";
import { payloadFor } from "../hooks/webhooks.ts";
import { mailLink, notify } from "./email.ts";

function desk() {
  const s = setup({ RESEND_API_KEY: "re_x", EMAIL_FROM: "a@example.com", APP_URL: "https://book.test" }), start = Date.now() + 3 * DAY;
  s.owner("ava");
  s.insert("event_types", { id: "et", user_id: "ava", slug: "chat", title: "Chat", minutes: 30 });
  const booking = (id: string, more: object = {}) => s.insert("bookings", { id, event_type_id: "et", user_id: "ava", start_utc: start, end_utc: start + 30 * MIN, guest_name: "Gia", guest_email: "gia@example.com", status: "confirmed", created_at: 0, manage_hash: id, ...more });
  const queued = () => (s.raw.prepare("SELECT COUNT(*) AS n FROM emails").get() as { n: number }).n;
  return { ...s, booking, queued };
}

test("a deleted guest's booking sends no email and no webhook", async () => {
  const d = desk();
  d.booking("gone", { erased_at: 1 });
  await notify(d.env, "cancelled", "gone", { by: "owner" });
  assert.equal(d.queued(), 0);
  assert.equal(await payloadFor(d.env, "gone"), null);
});

test("a link made after the meeting was cancelled mails nobody that it's booked", async () => {
  const d = desk();
  d.booking("off", { status: "cancelled", start_utc: Date.now() + 4 * DAY });
  await mailLink(d.env, ["off"], 1);
  assert.equal(d.queued(), 0);
  d.booking("on");
  await mailLink(d.env, ["on"], 1);
  assert.equal(d.queued(), 1, "the guest of one still on does hear");
});
