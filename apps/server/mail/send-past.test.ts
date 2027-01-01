// One address that refuses mustn't end a timer's sending while others wait.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../test/owner.fake.ts";
import { timers } from "../timers.ts";

console.error = () => {};
const taken = { mail: 0, hook: 0 };
/** 150 mails and 150 webhooks waiting, one refused in each 50. */
function waiting() {
  Object.assign(taken, { mail: 0, hook: 0 });
  const s = setup();
  // After setup, which answers for Resend itself.
  globalThis.fetch = (async (u: any, init: any) => {
    const hook = String(u).startsWith("https://example.com/");
    if (String(u).endsWith("/dead") || String(init?.body).includes("bad@example.com")) return new Response("no", { status: 422 });
    taken[hook ? "hook" : "mail"]++;
    return new Response('{"id":"x"}', { status: 200 });
  }) as typeof fetch;
  Object.assign(s.env, { RESEND_API_KEY: "k", EMAIL_FROM: "a@example.com", LINK_KEY: "secret" });
  s.owner("ava");
  s.raw.exec("DELETE FROM webhooks");
  for (const [id, path] of [["ok", "h"], ["dead", "dead"]]) s.insert("webhooks", { id, user_id: "ava", url: "https://example.com/" + path, events: "[]", secret: "x", created_at: 0 });
  for (let i = 0; i < 150; i++) {
    const bad = i % 50 === 10;
    s.insert("emails", { id: "booked:b" + i + ":owner", booking_id: "b" + i, to_addr: "x@example.com", mail: JSON.stringify({ to: bad ? "bad@example.com" : "x@example.com", subject: "s", text: "t", html: "t" }), next_at: i, created_at: 0 });
    s.insert("webhook_deliveries", { id: "d" + i, webhook_id: bad ? "dead" : "ok", user_id: "ava", event: "booked", payload: "{}", next_at: i, created_at: 0 });
  }
  const run = async (cron: string) => {
    const done: Promise<unknown>[] = [];
    await timers.scheduled({ cron } as ScheduledController, s.env, { waitUntil: (p: Promise<unknown>) => done.push(p) } as unknown as ExecutionContext);
    await Promise.all(done);
  };
  return { run };
}

test("the minute timer sends past a refused mail", async () => {
  const w = waiting();
  await w.run("* * * * *");
  assert.equal(taken.mail, 147);
});

test("the five-minute timer sends past a refused mail and a dead webhook address", async () => {
  const w = waiting();
  await w.run("*/5 * * * *");
  assert.deepEqual([taken.mail, taken.hook], [147, 147]);
});
