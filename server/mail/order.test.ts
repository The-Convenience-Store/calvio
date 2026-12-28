// What goes first when more mail is due than one run or the day's cap can take.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../test/owner.fake.ts";
import { flush } from "./email.ts";

const H = 3_600_000, DAY = 24 * H;

async function queue() {
  const s = setup({ RESEND_API_KEY: "k", EMAIL_FROM: "a@b.c" }), ava = s.owner("ava"), now = Date.now();
  await s.call(ava, "create_event_type", { slug: "free", title: "Chat", minutes: 30 });
  const type = s.raw.prepare("SELECT id FROM event_types WHERE slug = 'free'").get()!.id as string;
  /** A due mail, `old` ago, about a meeting that starts `starts` from now, or about none. */
  const add = (id: string, old: number, starts?: number) => {
    if (starts !== undefined) s.insert("bookings", { id: "bk_" + id, event_type_id: type, user_id: "ava", start_utc: now + starts, end_utc: now + starts + H, guest_name: "Gia", guest_email: "g@example.com", created_at: 0, scheduled_at: 0 });
    s.insert("emails", { id, booking_id: starts === undefined ? "ava" : "bk_" + id, to_addr: "g@example.com", mail: JSON.stringify({ to: "g@example.com", subject: id, text: "t", html: "h" }), next_at: now - old, created_at: now - old });
  };
  /** The mails of one run that takes `limit`, in the order they're sent. */
  const run = async (limit: number) => { const sent: string[] = []; await flush(s.env, async (m) => { sent.push(m.subject); return null; }, limit); return sent; };
  return { add, run };
}

test("with a backlog, the soonest meeting's mail goes first, and old mail waits", async () => {
  const q = await queue();
  q.add("over", 2 * DAY, -DAY);
  q.add("next_month", H, 30 * DAY);
  q.add("tomorrow", DAY, DAY - H);
  q.add("today_cancelled", 0, 2 * H);
  q.add("account", H);
  assert.deepEqual(await q.run(3), ["account", "today_cancelled", "tomorrow"]);
  assert.deepEqual(await q.run(3), ["over", "next_month"]);
});

test("after 3 days nothing newer goes ahead of a mail", async () => {
  const q = await queue();
  q.add("over", 4 * DAY, -DAY);
  q.add("next_month", 3 * DAY + H, 30 * DAY);
  q.add("today", 0, H);
  q.add("account", 0);
  assert.deepEqual(await q.run(2), ["over", "next_month"]);
});
