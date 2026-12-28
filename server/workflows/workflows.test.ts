import { changed } from "../test/d1.fake.ts";
import { test } from "node:test";
import { platformFake } from "../test/platform.fake.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import worker from "../index.ts";
import { exportData } from "../account/account.ts";
import { flush, Held, manageToken, type Mail } from "../mail/email.ts";
import { runTool } from "../assistant/mcp.ts";
import { DAILY, queueWorkflows } from "./workflows.ts";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

function setup(over: Record<string, unknown> = {}) {
  const raw = new DatabaseSync(":memory:"), dir = join(import.meta.dirname, "../../migrations");
  for (const f of readdirSync(dir).sort()) raw.exec(readFileSync(join(dir, f), "utf8"));
  const stmt = (sql: string, args: unknown[] = []): any => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async () => (raw.prepare(sql).get as Function)(...args) ?? null,
    all: async () => ({ results: (raw.prepare(sql).all as Function)(...args) }),
    run: async () => ({ meta: { changes: changed(raw, sql, args) } }),
    inBatch() { return /^\s*SELECT/i.test(sql) ? this.all() : this.run(); },
  });
  const env: any = { DB: { prepare: (sql: string) => stmt(sql), batch: async (s: any[]) => { const out = []; for (const x of s) out.push(await x.inBatch()); return out; } },
    APP_NAME: "booking", LINK_KEY: "link-key", RESEND_API_KEY: "re_test", EMAIL_FROM: "Booking <hi@example.com>", origin: "https://book.test", ...over };
  const insert = (table: string, row: Record<string, any>) => raw.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => "?")})`).run(...Object.values(row));
  const owner = (id: string, more: Record<string, unknown> = {}) => {
    insert("users", { id, handle: id, name: "Ava <Lee>", email: id + "@example.com", timezone: "UTC", remind_24h: 0, remind_1h: 0, ...more });
    insert("event_types", { id: id + "_a", user_id: id, slug: "a", title: "Intro", minutes: 30 });
    insert("event_types", { id: id + "_b", user_id: id, slug: "b", title: "Review", minutes: 30 });
    return raw.prepare("SELECT * FROM users WHERE id = ?").get(id) as any;
  };
  let n = 0;
  const book = (user_id: string, start: number, more: Record<string, unknown> = {}) => {
    const id = "bk" + ++n;
    insert("bookings", { id, event_type_id: user_id + "_a", user_id, start_utc: start, end_utc: start + 30 * MIN, guest_name: "Gia", guest_email: "gia@example.com", guest_tz: "Asia/Kolkata",
      origin: "https://book.test", status: "confirmed", created_at: 0, scheduled_at: 0, answers: "[]", ...more });
    return id;
  };
  /** As the owner's AI calls it, so nothing is confirmed unless it says so. */
  const call = (u: any, tool: string, args: Record<string, unknown> = {}) => runTool(env, u, tool, args, false) as Promise<any>;
  /** Adds one as if it had been on for a long time. */
  const add = async (u: any, a: Record<string, unknown>) => {
    const w = await call(u, "add_workflow", { subject: "Hello {guest_name}", body: "See you", ...a, confirm: true });
    raw.prepare("UPDATE workflows SET since = 0 WHERE id = ?").run(w.id);
    return w;
  };
  const mails = () => (raw.prepare("SELECT id, booking_id, to_addr, mail, status, error FROM emails WHERE own_of IS NOT NULL ORDER BY rowid").all() as any[]).map((r) => ({ ...r, mail: JSON.parse(r.mail) as Mail }));
  return { raw, env, owner, book, call, add, mails, insert };
}
const refused = (p: Promise<unknown>, message: RegExp, status = 400) => assert.rejects(p, (e: any) => { assert.match(e.message, message); assert.equal(e.status, status); return true; });

test("a 3 day and a 15 minute email each go once, and follow-ups go after the end", async () => {
  const s = setup(), ava = s.owner("ava"), now = Date.now();
  const three = await s.add(ava, { trigger: "before_start", offset_min: 3 * 1440 }), soon = await s.add(ava, { trigger: "before_start", offset_min: 15, send_to: "owner" }), after = await s.add(ava, { trigger: "after_end", offset_min: 60 });
  const far = s.book("ava", now + 3 * DAY - MIN), near = s.book("ava", now + 14 * MIN), done = s.book("ava", now - 95 * MIN);
  s.book("ava", now + 3 * DAY + HOUR); s.book("ava", now - 80 * MIN); s.book("ava", now - 10 * DAY);
  s.book("ava", now + DAY, { status: "cancelled" }); s.book("ava", now + DAY, { status: "pending" }); s.book("ava", now - 95 * MIN, { status: "cancelled" }); s.book("ava", now - 95 * MIN, { no_show_at: now });
  s.book("ava", now + 2 * HOUR, { scheduled_at: now - HOUR }); // booked inside the 3 days, so that moment had passed
  for (let i = 0; i < 2; i++) {
    await queueWorkflows(s.env);
    assert.deepEqual(s.mails().map((m) => [m.id.split(":")[1], m.booking_id, m.to_addr]).sort(), [[three.id, far, "gia@example.com"], [three.id, near, "gia@example.com"], [soon.id, near, "ava@example.com"], [after.id, done, "gia@example.com"]].sort(), "run " + i);
  }
});

test("nobody is emailed about a moment before it was turned on", async () => {
  const s = setup(), ava = s.owner("ava"), now = Date.now();
  s.book("ava", now + 2 * DAY); s.book("ava", now - 5 * HOUR); const late = s.book("ava", now + 3 * DAY + MIN);
  const w = await s.call(ava, "add_workflow", { trigger: "before_start", offset_min: 3 * 1440, subject: "s", body: "b", confirm: true });
  await s.call(ava, "add_workflow", { trigger: "after_end", offset_min: 60, subject: "s", body: "b", confirm: true });
  await queueWorkflows(s.env);
  assert.equal(s.mails().length, 0);
  const real = Date.now;
  Date.now = () => real() + 2 * MIN;
  try {
    await s.call(ava, "update_workflow", { id: w.id, active: false });
    await queueWorkflows(s.env);
    assert.equal(s.mails().length, 0, "off sends nothing");
    await s.call(ava, "update_workflow", { id: w.id, active: true, confirm: true });
    await queueWorkflows(s.env);
    assert.equal(s.mails().length, 0, "the moment passed while it was off");
    s.raw.exec("UPDATE workflows SET since = 0");
    await s.call(ava, "update_workflow", { id: w.id, body: "Better words", confirm: true });
    s.raw.prepare("DELETE FROM bookings WHERE id <> ?").run(late);
    await queueWorkflows(s.env);
    assert.deepEqual(s.mails().map((m) => [m.booking_id, m.mail.text.split("\n")[0]]), [[late, "Better words"]], "new words alone don't skip anything");
  } finally { Date.now = real; }
});

test("a move starts over, moving back included, and a time that changed while queued is never sent", async () => {
  const s = setup(), ava = s.owner("ava"), now = Date.now(), t = now + HOUR;
  await s.add(ava, { trigger: "before_start", offset_min: 1440 });
  const id = s.book("ava", t), sent: Mail[] = [], send = async (m: Mail) => { sent.push(m); };
  const move = (start: number, at: number) => s.raw.prepare("UPDATE bookings SET start_utc = ?, end_utc = ?, scheduled_at = ? WHERE id = ?").run(start, start + 30 * MIN, at, id);
  await queueWorkflows(s.env);
  move(now + 5 * DAY, 1);
  await flush(s.env, send);
  assert.equal(sent.length, 0);
  assert.match(s.mails()[0].error, /cancelled or moved/);
  move(t, 2);
  await queueWorkflows(s.env); await flush(s.env, send);
  assert.equal(sent.length, 1);
  await queueWorkflows(s.env);
  assert.equal(s.mails().length, 2);
});

test("only the chosen event types count, and each guest of a group gets their own", async () => {
  const s = setup(), ava = s.owner("ava"), t = Date.now() + HOUR; s.owner("bob");
  await s.add(ava, { trigger: "before_start", offset_min: 1440, event_type_ids: ["ava_b"] });
  s.book("ava", t); s.book("bob", t, { event_type_id: "bob_b" });
  const g = [s.book("ava", t, { event_type_id: "ava_b", guest_email: "one@example.com" }), s.book("ava", t, { event_type_id: "ava_b", guest_email: "two@example.com" })];
  await queueWorkflows(s.env);
  assert.deepEqual(s.mails().map((m) => m.booking_id).sort(), g);
  await refused(s.call(ava, "add_workflow", { trigger: "no_show", subject: "s", body: "b", event_type_ids: ["bob_b"], confirm: true }), /No event type/, 404);
  await refused(s.call(ava, "add_workflow", { trigger: "no_show", subject: "s", body: "b", event_type_ids: [], confirm: true }), /at least one/);
});

test("the job sends own emails alongside the usual reminder, which still goes once", async () => {
  const s = setup(), ava = s.owner("ava", { remind_24h: 1 }), before = globalThis.fetch, sent: any[] = [];
  await s.add(ava, { trigger: "before_start", offset_min: 1440, subject: "Mine" });
  s.book("ava", Date.now() + 23 * HOUR);
  globalThis.fetch = (async (_u: any, init: any) => { sent.push(JSON.parse(init.body)); return Response.json({ id: "re_" + sent.length }); }) as typeof fetch;
  try {
    for (let i = 0; i < 2; i++) { const jobs: Promise<unknown>[] = []; await worker.scheduled({} as any, s.env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as any); await Promise.all(jobs); }
  } finally { globalThis.fetch = before; }
  assert.deepEqual(sent.map((m) => m.subject).sort(), ["Mine", "Reminder, Intro with Ava <Lee> is coming up"]);
});

test("words are filled in as plain text, in each reader's timezone, and only guests get their private link", async () => {
  const s = setup(), ava = s.owner("ava"), start = Math.ceil(Date.now() / DAY) * DAY + 5 * HOUR;
  const body = "Hi {guest_name},\n{event} is on {start} to {end} ({timezone}).\nJoin {join_link}\n{owner_name}";
  await s.add(ava, { trigger: "before_start", offset_min: 4320, subject: "{event} with {guest_name}", body: body + "\nChange {manage_link}" });
  await s.add(ava, { trigger: "before_start", offset_min: 4320, send_to: "owner", subject: "Get ready", body: body + "\n%MANAGE_URL%" });
  const id = s.book("ava", start, { guest_name: "<script>alert(1)</script>{manage_link}", meet_url: "https://meet.example.com/a?b=1&c=2" });
  await queueWorkflows(s.env);
  const sent: Mail[] = [];
  await flush(s.env, async (m) => { sent.push(m); });
  const guest = sent.find((m) => m.to === "gia@example.com")!, own = sent.find((m) => m.to === "ava@example.com")!, token = await manageToken("link-key", id);
  assert.match(guest.text, /at 10:30 AM to 11:00 AM \(Asia\/Kolkata\)/);
  assert.match(own.text, /at 5:00 AM to 5:30 AM \(UTC\)/);
  assert.doesNotMatch(guest.html + own.html, /<script>/);
  assert.match(guest.html, /&#60;script&#62;/);
  assert.match(guest.html, /<a href="https:\/\/meet\.example\.com\/a\?b=1&#38;c=2">/);
  assert.ok(guest.html.includes(`<a href="https://book.test/manage/${token}">`));
  assert.ok(!JSON.stringify(own).includes(token));
  assert.equal(guest.replyTo, "ava@example.com");
});

test("text is checked when it's saved", async () => {
  const s = setup(), ava = s.owner("ava"), base = { trigger: "before_start", offset_min: 60, subject: "s", body: "b", confirm: true };
  for (const [a, why] of [[{ body: "Hi {gest_name}" }, /\{gest_name\} isn't something/], [{ body: " " }, /Write a subject/], [{ subject: "x".repeat(151) }, /150/], [{ subject: "a\nb" }, /one line/], [{ body: "x".repeat(5001) }, /5,000/],
    [{ subject: "{join_link}" }, /not the subject/], [{ send_to: "owner", body: "{manage_link}" }, /only works in emails to guests/], [{ send_to: "x@example.com" }, /guest or owner/],
    [{ trigger: "later" }, /trigger is one of/], [{ offset_min: 4 }, /5 minutes/], [{ offset_min: 43_201 }, /30 days/], [{ offset_min: 1.5 }, /5 minutes/], [{ trigger: "after_end", offset_min: -1 }, /after the end/]] as const)
    await refused(s.call(ava, "add_workflow", { ...base, ...a }), why);
  assert.equal((await s.add(ava, { ...base, subject: "x".repeat(150), body: "x".repeat(5000) })).offset_min, 60);
});

test("saving asks first, and another owner's email can't be seen, changed, tested or removed", async () => {
  const s = setup(), ava = s.owner("ava"), bob = s.owner("bob"), a = { trigger: "no_show", subject: "Missed you", body: "Book again?" };
  assert.match((await s.call(ava, "add_workflow", a)).status, /Not done yet/);
  assert.equal((await s.call(ava, "list_workflows")).workflows.length, 0);
  const w = await s.add(ava, a);
  assert.match((await s.call(ava, "update_workflow", { id: w.id, subject: "New" })).status, /Not done yet/);
  assert.match((await s.call(ava, "remove_workflow", { id: w.id })).status, /Not done yet/);
  assert.equal((await s.call(bob, "list_workflows")).workflows.length, 0);
  for (const [tool, args] of [["update_workflow", { subject: "x" }], ["update_workflow", { active: false }], ["remove_workflow", {}], ["test_workflow", {}]] as const) await refused(s.call(bob, tool, { id: w.id, ...args, confirm: true }), /No email with that id/, 404);
  await refused(s.call(bob, "mark_no_show", { id: s.book("ava", 0), confirm: true }), /No booking/, 404);
  const out = JSON.stringify(await s.call(ava, "list_workflows"));
  assert.match(out, /Missed you/); assert.doesNotMatch(out, /user_id|since/);
  assert.equal((await exportData(s.env, ava)).own_emails[0].subject, "Missed you");
  await s.call(ava, "remove_workflow", { id: w.id, confirm: true });
  assert.equal((await s.call(ava, "list_workflows")).workflows.length, 0);
});

test("a test goes only to the owner, whatever address is passed in", async () => {
  const s = setup(), ava = s.owner("ava"), before = globalThis.fetch, sent: any[] = [];
  globalThis.fetch = (async (_u: any, init: any) => { sent.push(JSON.parse(init.body)); return Response.json({ id: "x" }); }) as typeof fetch;
  try {
    const args = { subject: "Hi {guest_name}", body: "{join_link} {manage_link}", to: "other@example.com", email: "other@example.com" };
    assert.deepEqual(await s.call(ava, "test_workflow", args), { sent_to: "ava@example.com" });
    assert.deepEqual([sent[0].to, sent[0].subject], [["ava@example.com"], "Test, Hi Sam Sample"]);
    assert.doesNotMatch(JSON.stringify(sent), /MANAGE_URL|other@/);
    assert.match(sent[0].text, /^https:\/\/example\.com\/your-meeting-link https:\/\/book\.test\/manage\/sample/);
    for (let i = 0; i < 9; i++) await s.call(ava, "test_workflow", args);
    await refused(s.call(ava, "test_workflow", args), /a lot of tests/, 429);
    assert.equal(s.mails().length, 0);
  } finally { globalThis.fetch = before; }
});

test("a no-show is marked once, only after the end, with one email and one webhook", async () => {
  const s = setup(), ava = s.owner("ava"), now = Date.now();
  await s.add(ava, { trigger: "no_show", subject: "Sorry we missed you" });
  await s.add(ava, { trigger: "after_end", offset_min: 60, subject: "Thanks for coming" });
  s.insert("webhooks", { id: "wh", user_id: "ava", url: "https://hooks.example.com/", events: '["no_show"]', secret: "s", created_at: 0 });
  const on = s.book("ava", now - 10 * MIN), gone = s.book("ava", now - DAY, { status: "cancelled" }), id = s.book("ava", now - 45 * MIN);
  await refused(s.call(ava, "mark_no_show", { id: on, confirm: true }), /meeting is over/);
  await refused(s.call(ava, "mark_no_show", { id: gone, confirm: true }), /Only a confirmed/);
  assert.match((await s.call(ava, "mark_no_show", { id })).status, /Not done yet/);
  for (let i = 0; i < 2; i++) assert.equal((await s.call(ava, "mark_no_show", { id, confirm: true })).id, id);
  const real = Date.now;
  Date.now = () => real() + 2 * HOUR;
  try { await queueWorkflows(s.env); } finally { Date.now = real; }
  assert.deepEqual(s.mails().filter((m) => m.booking_id === id).map((m) => m.mail.subject), ["Sorry we missed you"], "no thank-you for someone who didn't come");
  assert.deepEqual(s.raw.prepare("SELECT event, booking_id FROM webhook_deliveries").all().map((r) => ({ ...r })), [{ event: "no_show", booking_id: id }]);
  assert.ok((await s.call(ava, "list_bookings", { past: true })).find((b: any) => b.id === id).no_show_at);
});

test("without email nothing can be saved, but turning off, removing and no-shows still work", async () => {
  const s = setup(), ava = s.owner("ava"), w = await s.add(ava, { trigger: "no_show" });
  s.insert("webhooks", { id: "wh", user_id: "ava", url: "https://hooks.example.com/", events: '["no_show"]', secret: "s", created_at: 0 });
  delete s.env.RESEND_API_KEY;
  assert.equal((await s.call(ava, "list_workflows")).emails, "off");
  for (const [tool, a] of [["add_workflow", { trigger: "no_show", subject: "s", body: "b" }], ["update_workflow", { id: w.id, subject: "s" }], ["test_workflow", { id: w.id }]] as const) await refused(s.call(ava, tool, { ...a, confirm: true }), /Email isn't set up/);
  await s.call(ava, "mark_no_show", { id: s.book("ava", Date.now() - HOUR), confirm: true });
  assert.equal(s.raw.prepare("SELECT COUNT(*) AS n FROM webhook_deliveries").get()!.n, 1);
  assert.equal(s.mails().length, 0);
  assert.equal((await s.call(ava, "update_workflow", { id: w.id, active: false })).active, false);
  await s.call(ava, "remove_workflow", { id: w.id, confirm: true });
});

test("the 21st is refused, a day's limit makes the rest wait, and an unverified owner can't write any", async () => {
  const s = setup(), ava = s.owner("ava"), bob = s.owner("bob"), now = Date.now(), a = { trigger: "no_show", subject: "s", body: "b" };
  const all = await Promise.allSettled(Array.from({ length: 21 }, () => s.call(ava, "add_workflow", { ...a, confirm: true })));
  assert.deepEqual(all.filter((r) => r.status === "rejected").map((r: any) => r.reason.message), ["You can have up to 20 of your own emails"]);
  s.raw.exec("DELETE FROM workflows");
  for (const u of [ava, bob]) await s.add(u, { trigger: "before_start", offset_min: 1440 });
  for (let i = 0; i < DAILY + 5; i++) s.book("ava", now + HOUR);
  const bobs = s.book("bob", now + 2 * HOUR);
  for (let i = 0; i < 4; i++) await queueWorkflows(s.env);
  const by = (u: string) => s.raw.prepare("SELECT COUNT(*) AS n FROM emails WHERE own_of = ?").get(u)!.n;
  assert.deepEqual([by("ava"), by("bob")], [DAILY, 1], "one owner's limit doesn't hold up another");
  assert.ok(s.mails().some((m) => m.booking_id === bobs));
  assert.equal((await s.call(ava, "list_workflows")).sent_today, DAILY);
  s.raw.exec(`UPDATE emails SET created_at = created_at - ${DAY + HOUR}`);
  await queueWorkflows(s.env);
  assert.equal(by("ava"), DAILY + 5, "the rest go the next day");

  const open = setup({ SIGNUP: "open" }), eve = open.owner("eve");
  await refused(open.call(eve, "add_workflow", { ...a, confirm: true }), /Verify the email/);
  await refused(open.call(eve, "test_workflow", a), /Verify the email/);
  open.insert("identities", { provider: "google", subject: "1", user_id: "eve", email: "eve@example.com", email_verified: 1, created_at: 0 });
  assert.ok((await open.call(eve, "add_workflow", { ...a, confirm: true })).id);
});

test("the plan counts the ones that are on, and a self-hosted copy has no limit", async () => {
  const s = setup({ ACCOUNT_URL: "https://account.test", PLATFORM: platformFake("https://account.test") }), a = { trigger: "no_show", subject: "s", body: "b", confirm: true };
  const ava = s.owner("ava", { account_sub: "x", account_verified: 1, plan_json: JSON.stringify({ name: "T", limits: { workflows: 1 }, upgrade_url: null }), plan_at: Date.now() });
  const both = await Promise.allSettled([s.call(ava, "add_workflow", a), s.call(ava, "add_workflow", a)]) as any[];
  // Either may get there first.
  const [one, two] = both[0].status === "fulfilled" ? both : [both[1], both[0]];
  assert.deepEqual([one.status, two.reason?.status], ["fulfilled", 402]);
  assert.equal(two.reason.message, "Your plan allows 1 email of your own.");
  const off = await s.call(ava, "add_workflow", { ...a, active: false });
  await refused(s.call(ava, "update_workflow", { id: off.id, active: true, confirm: true }), /Your plan allows 1/, 402);
  await s.call(ava, "update_workflow", { id: one.value.id, active: false });
  assert.equal((await s.call(ava, "update_workflow", { id: off.id, active: true, confirm: true })).active, true);
  assert.deepEqual((await s.call(ava, "get_plan")).meters.find((m: any) => m.meter === "workflows"), { meter: "workflows", label: "emails of your own", used: 1, limit: 1 });
});

test("500 due at once all go, once each, a bounded number per run, using the index", async () => {
  const s = setup(), now = Date.now();
  for (const u of ["a", "b", "c", "d"]) { await s.add(s.owner(u), { trigger: "before_start", offset_min: 1440 }); for (let i = 0; i < 125; i++) s.book(u, now + HOUR + i); }
  let queries = 0;
  const { prepare } = s.env.DB;
  s.env.DB.prepare = (sql: string) => { queries++; return prepare(sql); };
  for (let run = 1; run <= 5; run++) { queries = 0; await queueWorkflows(s.env); assert.equal(s.mails().length, run * 100); assert.ok(queries < 130, String(queries)); }
  await queueWorkflows(s.env);
  assert.equal(new Set(s.mails().map((m) => m.booking_id)).size, 500);
  await queueWorkflows(s.env, now - 1);
});

test("a reminder the daily cap held past its meeting is not sent, a follow-up still is", async (t) => {
  const s = setup(), ava = s.owner("ava"), now = Date.now();
  await s.add(ava, { trigger: "before_start", offset_min: 60, subject: "Before" });
  await s.add(ava, { trigger: "after_end", offset_min: 0, subject: "After" });
  s.book("ava", now + 30 * MIN); s.book("ava", now - HOUR);
  await queueWorkflows(s.env);
  await flush(s.env, async () => { throw new Held("Daily email cap", now + HOUR); });
  t.mock.method(Date, "now", () => now + 2 * HOUR);
  const sent: string[] = [];
  await flush(s.env, async (m) => { sent.push(m.subject); });
  assert.deepEqual(sent, ["After"]);
});
