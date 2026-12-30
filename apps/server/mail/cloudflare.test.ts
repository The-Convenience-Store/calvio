// Sending through Cloudflare's EMAIL binding, and the daily cap on everything that leaves.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runTool } from "../assistant/mcp.ts";
import { setup } from "../test/owner.fake.ts";
import { emailOn, flush, hearsBack, Held, mailer } from "./email.ts";

const mail = { to: "ana@example.com", subject: "Hi", text: "Hi", html: "<p>Hi</p>" };

function binding(fail?: string) {
  const sent: any[] = [];
  return { sent, send: async (m: any) => { if (fail) throw Object.assign(new Error("no " + m.to), { code: fail }); sent.push(m); return { messageId: "m" + sent.length }; } };
}
function server(fail?: string, more: object = {}) {
  const s = setup(), out = binding(fail);
  const ava = s.owner("ava");
  Object.assign(s.env, { RESEND_API_KEY: undefined, EMAIL_FROM: "Ava's bookings <bookings@example.com>", EMAIL: out, ...more });
  const queue = (id: string) => s.raw.prepare("INSERT INTO emails (id, booking_id, to_addr, mail, next_at, created_at) VALUES (?, 'bk_none', ?, ?, 0, 0)").run(id, mail.to, JSON.stringify(mail));
  const row = (id: string) => s.raw.prepare("SELECT status, attempts, next_at, error FROM emails WHERE id = ?").get(id) as { status: string; attempts: number; next_at: number; error: string | null } | undefined;
  return { ...s, ava, out, queue, row };
}

test("the binding sends, with the name, reply address and invite", async () => {
  const s = server();
  await mailer(s.env)({ ...mail, fromName: "Ava Lee", replyTo: "ava@example.com", ics: { method: "REQUEST", body: "BEGIN:VCALENDAR" } }, "k");
  const [m] = s.out.sent;
  assert.deepEqual(m.from, { name: "Ava Lee", email: "bookings@example.com" });
  assert.equal(m.replyTo, "ava@example.com");
  assert.deepEqual(m.attachments, [{ filename: "invite.ics", content: btoa("BEGIN:VCALENDAR"), type: "text/calendar; method=REQUEST; charset=UTF-8", disposition: "attachment" }]);
  assert.equal(hearsBack({ ...s.env, RESEND_WEBHOOK_SECRET: "whsec" }), false);
});

test("a refused address ends as failed, only the code is kept, and the host is told", async () => {
  const s = server("E_RECIPIENT_NOT_ALLOWED");
  await runTool(s.env, s.ava, "create_event_type", { slug: "chat", title: "Chat", minutes: 30 });
  const { slots } = await (await s.req(`/api/slots?handle=ava&slug=chat&from=${new Date(Date.now() + 86_400_000).toISOString()}&days=14`)).json() as { slots: number[] };
  const booked = await s.req("/api/book", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "ava", slug: "chat", start: slots[0], name: "Gia", email: "gia@example.com" }) });
  assert.equal(booked.status, 201);
  for (let i = 0; i < 8; i++) { s.raw.prepare("UPDATE emails SET next_at = 0").run(); await flush(s.env); }
  const guest = s.raw.prepare("SELECT status, attempts, error FROM emails WHERE to_addr = 'gia@example.com'").get() as { status: string; attempts: number; error: string };
  assert.deepEqual([guest.status, guest.attempts, guest.error], ["failed", 6, "Error: Cloudflare E_RECIPIENT_NOT_ALLOWED"]);
  assert.ok(s.raw.prepare("SELECT 1 FROM emails WHERE id LIKE 'email_failed:%'").get(), "the host is told");
});

test("the 51st mail of a day waits without using a try, and every kind of mail counts", async () => {
  const s = server(undefined, { EMAIL_DAILY_CAP: "50" });
  // As a sign-in link or an invite goes: straight through mailer, not the queue.
  for (let i = 0; i < 50; i++) await mailer(s.env)(mail, "magic:" + i);
  s.queue("x");
  await flush(s.env);
  assert.equal(s.out.sent.length, 50);
  assert.deepEqual([s.row("x")?.status, s.row("x")?.attempts], ["pending", 0]);
  assert.equal(s.row("x")!.next_at % 86_400_000, 0, "until the next day");
  await assert.rejects(mailer(s.env)(mail, "magic:x"), Held);
});

test("a cap that can't be read sends nothing", async () => {
  for (const cap of ["", "0", "-1", "1.5", "fifty"]) {
    const s = server(undefined, { EMAIL_DAILY_CAP: cap });
    await assert.rejects(mailer(s.env)(mail, "k"), Held, cap);
    assert.equal(s.out.sent.length, 0, cap);
  }
});

test("email is off with neither a binding nor a key, and on with either", () => {
  const from = "a@example.com";
  assert.equal(emailOn({ EMAIL_FROM: from } as never), false);
  assert.equal(emailOn({ EMAIL: binding() } as never), false);
  assert.equal(emailOn({ EMAIL_FROM: from, EMAIL: binding() } as never), true);
  assert.equal(emailOn({ EMAIL_FROM: from, RESEND_API_KEY: "k" } as never), true);
});

test("the privacy page names whoever sends the emails", async () => {
  const page = async (s: ReturnType<typeof server>) => (await s.req("/privacy")).text();
  const cloudflare = await page(server()), resend = await page(server(undefined, { EMAIL: undefined, RESEND_API_KEY: "k" }));
  assert.ok(cloudflare.includes("sends the emails and holds") && !cloudflare.includes("Resend"));
  assert.ok(resend.includes("Resend sends the emails") && !resend.includes("sends the emails and holds"));
});
