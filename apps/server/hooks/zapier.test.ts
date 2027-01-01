import { after, before, test } from "node:test";
import { platformFake } from "../test/platform.fake.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import worker from "../index.ts";
import { createToken } from "../auth/auth.ts";
import { flushHooks } from "./webhooks.ts";
import { day, ORIGIN, refused, setup } from "../test/team.fake.ts";

const OK = { confirm: true }, HOUR = 3_600_000, HOOK = "https://hooks.zapier.com/hooks/standard/1/";
const heard: { url: string; body: any }[] = [];
let answer = 200;
const real = globalThis.fetch;
before(() => { globalThis.fetch = (async (u: any, init: any = {}) => { const url = String(u?.url ?? u); if (!/zapier\.com|own\.example/.test(url)) return real(u, init); heard.push({ url, body: JSON.parse(init.body) }); return new Response("{}", { status: answer }); }) as typeof fetch; });
after(() => { globalThis.fetch = real; });

async function start() {
  const s = await setup();
  heard.length = 0; answer = 200;
  const et = await s.call(s.bo, "create_event_type", { slug: "chat", title: "Chat", minutes: 30 });
  const key = await createToken(s.env, s.bo, "Zapier", "zapier");
  const go = async (path: string, { method = "GET", body, token = key.token, headers = {} }: { method?: string; body?: unknown; token?: string; headers?: Record<string, string> } = {}) => {
    const r = await worker.fetch(new Request(ORIGIN + path, { method, headers: { authorization: "Bearer " + token, "content-type": "application/json", ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) }), s.env, { waitUntil() {}, passThroughOnException() {} } as any) as Response;
    const text = await r.text();
    return { status: r.status, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
  };
  const on = (event: string, url = HOOK + event) => go("/api/zapier/hooks", { method: "POST", body: { url, event } });
  const book = async (hour = 10, email = "gia@example.com") => { const r = await s.web("/api/book", { handle: "bo", slug: "chat", start: day(2) + hour * HOUR, name: "Gia Rossi", email }); assert.equal(r.status, 201, r.text); return r.json.id as string; };
  const flush = async () => { s.raw.exec("UPDATE webhook_deliveries SET next_at = 0"); await flushHooks(s.env); };
  return { ...s, et, key, go, on, book, flush };
}

test("a Zapier key works on Zapier's routes alone, and an agent's token doesn't work there", async () => {
  const s = await start(), agent = await createToken(s.env, s.bo, "Claude");
  assert.deepEqual((await s.go("/api/zapier/me")).body, { name: "Bo", handle: "bo" });
  assert.equal((await s.go("/mcp", { method: "POST", body: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status, 401);
  assert.equal((await s.go("/api/action", { method: "POST", body: { tool: "get_profile" } })).status, 401);
  assert.equal((await s.go("/api/account", { method: "POST", body: { op: "list_tokens" } })).status, 401);
  for (const path of ["me", "samples?event=booked", "bookings?email=a@example.com", "event-types"]) assert.equal((await s.go("/api/zapier/" + path, { token: agent.token })).status, 401, path);
  assert.equal((await s.go("/api/zapier/nope")).status, 404);
  assert.equal((await s.go("/api/zapier/me", { token: "zap_made-up" })).status, 401);
  await assert.rejects(createToken(s.env, s.bo, "Zapier", "zapier"), /already have a Zapier key/);
  assert.ok(!JSON.stringify(s.raw.prepare("SELECT * FROM mcp_tokens").all()).includes(s.key.token));
});

test("only Zapier's own addresses, for the three triggers, with their own limit", async () => {
  const s = await start();
  for (const url of ["https://hooks.zapier.com.example.com/x", "http://hooks.zapier.com/x", "https://evil.example.com/hooks.zapier.com", "https://hooks.zapier.com:8443/x", "https://x@hooks.zapier.com/x"]) assert.equal((await s.on("booked", url)).status, 400, url);
  for (const event of ["requested", "guest_deleted", "toString"]) assert.equal((await s.on(event)).status, 400, event);
  for (let i = 0; i < 10; i++) await s.call(s.bo, "add_webhook", { url: "https://own.example/" + i, events: ["booked"], ...OK });
  for (let i = 0; i < 50; i++) { s.raw.exec("DELETE FROM rate_limits"); assert.equal((await s.on("booked", HOOK + i)).status, 201); }
  assert.match((await s.on("booked")).body.error, /up to 50/);
  await refused(s.call(s.bo, "add_webhook", { url: "https://own.example/11", events: ["booked"], ...OK }), /up to 10/);
  assert.equal((await s.call(s.bo, "list_webhooks")).filter((h: any) => h.zapier).length, 50);
});

test("each trigger fires once in the documented shape, and turning a Zap off or a gone Zap stops it", async () => {
  const s = await start();
  await s.call(s.bo, "update_event_type", { id: s.et.id, requires_approval: true });
  const ids: Record<string, string> = {};
  for (const e of ["booked", "rescheduled", "cancelled"]) ids[e] = (await s.on(e)).body.id;
  const id = await s.book();
  await s.flush();
  assert.equal(heard.length, 0, "a request isn't booked yet");
  await s.call(s.bo, "approve_booking", { id, ...OK }); await s.flush();
  await s.call(s.bo, "reschedule_booking", { id, start: new Date(day(3) + 11 * HOUR).toISOString(), ...OK }); await s.flush();
  await s.call(s.bo, "cancel_booking", { id, ...OK }); await s.flush();
  assert.deepEqual(heard.map((h) => [h.url.replace(HOOK, ""), h.body.event]), [["booked", "booked"], ["rescheduled", "rescheduled"], ["cancelled", "cancelled"]]);
  assert.ok(!/manage/.test(JSON.stringify(heard)), "never the guest's private link");
  const [sample] = (await s.go("/api/zapier/samples?event=cancelled")).body;
  assert.deepEqual([Object.keys(sample), Object.keys(sample.booking)], [Object.keys(heard[2].body), Object.keys(heard[2].body.booking)]);

  assert.equal((await s.go("/api/zapier/hooks/" + ids.cancelled, { method: "DELETE" })).status, 200);
  assert.equal((await s.go("/api/zapier/hooks/" + ids.cancelled, { method: "DELETE" })).status, 404);
  await refused(s.call(s.bo, "update_webhook", { id: ids.booked, url: "https://own.example/x", ...OK }), /Zapier looks after/);
  answer = 500;
  const next = await s.book(12);
  await s.call(s.bo, "approve_booking", { id: next, ...OK }); await s.flush();
  assert.equal(s.n("SELECT COUNT(*) AS n FROM webhooks WHERE id = ?", ids.booked), 1);
  answer = 410; await s.flush();
  assert.deepEqual([s.n("SELECT COUNT(*) AS n FROM webhooks WHERE id = ?", ids.booked), s.n("SELECT COUNT(*) AS n FROM webhook_deliveries WHERE webhook_id = ?", ids.booked)], [0, 0]);
  // The owner's own address saying 410 is only a failed call, as before.
  const own = await s.call(s.bo, "add_webhook", { url: "https://own.example/x", events: ["booked"], ...OK });
  await s.call(s.bo, "approve_booking", { id: await s.book(13), ...OK }); await s.flush();
  assert.equal(s.n("SELECT COUNT(*) AS n FROM webhooks WHERE id = ?", own.id), 1);
});

test("samples are made up when there are none, lookups hold this owner's data only, and a link can be made", async () => {
  const s = await start();
  const [made] = (await s.go("/api/zapier/samples?event=booked")).body;
  assert.equal(made.booking.guest.email, "sam@example.com");
  assert.equal((await s.go("/api/zapier/samples?event=nope")).status, 400);
  const id = await s.book();
  const cyType = await s.call(s.cy, "create_event_type", { slug: "chat", title: "Cy's", minutes: 30 });
  await s.web("/api/book", { handle: "cy", slug: "chat", start: day(2) + 10 * HOUR, name: "Gia", email: "gia@example.com" });
  assert.deepEqual((await s.go("/api/zapier/bookings?email=GIA@example.com")).body.map((b: any) => b.id), [id]);
  assert.deepEqual((await s.go("/api/zapier/samples?event=booked")).body.map((b: any) => b.booking.id), [id]);
  assert.equal((await s.go("/api/zapier/bookings")).status, 400);
  assert.deepEqual((await s.go("/api/zapier/event-types")).body.map((e: any) => e.title), ["Chat"]);
  const slots = await s.go(`/api/zapier/slots?event_type_id=${s.et.id}&days=3`);
  assert.ok(slots.body.length && !slots.body.some((x: any) => Date.parse(x.start) === day(2) + 10 * HOUR));
  for (const bad of ["days=99", "days=1.5", "from=soon"]) assert.equal((await s.go(`/api/zapier/slots?event_type_id=${s.et.id}&${bad}`)).status, 400, bad);
  const link = (event_type_id: string) => s.go("/api/zapier/single-use-links", { method: "POST", body: { event_type_id } });
  assert.match((await link(s.et.id)).body.url, /\/once\//);
  for (const r of [await link(cyType.id), await s.go("/api/zapier/slots?event_type_id=" + cyType.id)]) assert.equal(r.status, 404);
});

test("disconnecting takes the Zaps' webhooks along and leaves the owner's own", async () => {
  const s = await start();
  await s.on("booked"); await s.on("cancelled");
  await s.call(s.bo, "add_webhook", { url: "https://own.example/x", events: ["booked"], ...OK });
  const st = await s.call(s.bo, "zapier_status");
  assert.deepEqual([st.configured, st.connected, st.listening], [true, true, { booked: 1, cancelled: 1 }]);
  assert.ok((await s.call(s.bo, "list_agent_tokens")).some((t: any) => t.scope === "zapier"));
  await refused(s.call(s.cy, "revoke_agent_token", { id: s.key.id, ...OK }), /No such token/, 404);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM webhooks"), 3, "someone else can't stop them");
  await s.call(s.bo, "revoke_agent_token", { id: s.key.id, ...OK });
  assert.deepEqual([(await s.go("/api/zapier/me")).status, s.n("SELECT COUNT(*) AS n FROM webhooks")], [401, 1]);
  // The hosted app keeps the card back until there's somewhere to send people.
  s.env.ACCOUNT_URL = "https://account.test";
  s.env.PLATFORM = platformFake("https://account.test");
  assert.equal((await s.call(s.bo, "zapier_status")).configured, false);
  s.env.ZAPIER_URL = "https://zapier.com/apps/x";
  assert.equal((await s.call(s.bo, "zapier_status")).configured, true);
  delete s.env.ACCOUNT_URL;
});

test("a key is made by a person who signed in lately, never by a token", async () => {
  const s = await start(), sess = "s".repeat(43);
  await s.call(s.bo, "revoke_agent_token", { id: s.key.id, ...OK });
  const make = (expires: number) => { s.raw.prepare("INSERT OR REPLACE INTO sessions (id_hash, user_id, expires_at) VALUES (?, 'bo', ?)").run(createHash("sha256").update(sess).digest("hex"), expires);
    return s.go("/api/account", { method: "POST", body: { op: "create_zapier_key" }, headers: { cookie: "owner_session=" + sess } }); };
  assert.equal((await make(Date.now() + 5 * HOUR)).status, 403);
  const made = await make(Date.now() + 400 * 24 * HOUR);
  assert.match(made.body.result.token, /^zap_/);
});

test("the app in apps/zapier works against this server", async () => {
  const app = (await import(new URL("../../zapier/index.js", import.meta.url).href)).default as any;
  const s = await start(), authData = { server: ORIGIN + "/", key: s.key.token };
  const z = (bundle: any): any => ({
    errors: { Error },
    request: async (o: any) => {
      const req = app.beforeRequest.reduce((r: any, f: any) => f(r, z(bundle), bundle), { headers: {}, ...o }), u = new URL(req.url);
      for (const [k, v] of Object.entries(o.params ?? {})) u.searchParams.set(k, String(v));
      const r = await worker.fetch(new Request(u, { method: req.method ?? "GET", headers: { ...req.headers, "content-type": "application/json" }, ...(req.body ? { body: JSON.stringify(req.body) } : {}) }), s.env, { waitUntil() {}, passThroughOnException() {} } as any) as Response;
      const content = await r.text(), out = { status: r.status, content, data: JSON.parse(content) };
      return o.skipThrowForStatus ? out : app.afterResponse.reduce((x: any, f: any) => f(x, z(bundle), bundle), out);
    },
  });
  const run = (f: any, more: object = {}) => { const bundle = { authData, inputData: {}, ...more }; return f(z(bundle), bundle); };
  assert.equal((await z({ authData }).request(app.authentication.test)).data.name, "Bo");
  const id = await s.book();
  for (const [key, event] of [["meeting_booked", "booked"], ["meeting_moved", "rescheduled"], ["meeting_cancelled", "cancelled"]]) {
    const op = app.triggers[key].operation, sub = await run(op.performSubscribe, { targetUrl: HOOK + key }), [sample] = await run(op.performList);
    assert.equal(s.n("SELECT COUNT(*) AS n FROM webhooks WHERE id = ? AND events = ?", sub.id, JSON.stringify([event])), 1);
    assert.deepEqual([Object.keys(op.sample).sort(), Object.keys(op.sample.booking).sort()], [Object.keys(sample).sort(), Object.keys(sample.booking).sort()], "the sample matches what's sent");
    await run(op.performUnsubscribe, { subscribeData: sub });
    await run(op.performUnsubscribe, { subscribeData: sub });
  }
  assert.equal(s.n("SELECT COUNT(*) AS n FROM webhooks"), 0);
  const [et] = await run(app.triggers.event_types.operation.perform);
  assert.equal((await run(app.searches.find_booking.operation.perform, { inputData: { email: "gia@example.com" } }))[0].id, id);
  assert.ok((await run(app.searches.find_open_times.operation.perform, { inputData: { event_type_id: et.id } })).length);
  assert.match((await run(app.creates.single_use_link.operation.perform, { inputData: { event_type_id: et.id } })).url, /\/once\//);
  await assert.rejects(run(app.creates.single_use_link.operation.perform, { inputData: { event_type_id: "x" } }), /No such event/);
  await assert.rejects(run(app.triggers.event_types.operation.perform, { authData: { server: ORIGIN, key: "zap_no" } }), /doesn't work/);
  await assert.rejects(run(app.triggers.event_types.operation.perform, { authData: { server: "http://book.test", key: "k" } }), /https/);
  assert.deepEqual(Object.keys(app.creates), ["single_use_link"], "nothing that books, moves or cancels");
});

test("one Zapier key makes only so many calls a minute", async () => {
  const s = await start(), real = Date.now, now = real();
  // Held still: a new minute starts a new count.
  Date.now = () => now;
  try {
    for (let i = 0; i < 120; i++) assert.equal((await s.go("/api/zapier/me")).status, 200, String(i));
    assert.equal((await s.go("/api/zapier/me")).status, 429);
  } finally { Date.now = real; }
});
