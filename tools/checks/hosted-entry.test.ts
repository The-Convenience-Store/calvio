// An error nothing caught would be logged by Cloudflare itself, message and all. The hosted entry lets none out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("data:text/javascript," + encodeURIComponent(`export const resolve = (s, c, next) => s === "cloudflare:workers"
  ? { url: "data:text/javascript,export class WorkerEntrypoint { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }", shortCircuit: true } : next(s, c);`));
const hosted = await import("../../apps/server/hosted.ts");
const { default: app } = await import("../../apps/server/index.ts");
const { setup, DAY } = await import("../../apps/server/test/owner.fake.ts");

const NAME = "Zed Quillfeather", EMAIL = "zed.quill@example.com";
const boom = (): never => { throw new Error(`D1_ERROR near ${NAME} <${EMAIL}>`); };
const env = new Proxy({}, { get: boom, ownKeys: boom }) as any;
const ctx = { waitUntil() {} } as any;
const clean = (s: string) => { assert.doesNotMatch(s, /Quillfeather|zed\.quill/); };

async function logged(run: () => Promise<unknown>) {
  const real = process.stderr.write;
  let out = "";
  process.stderr.write = ((c: unknown) => { out += String(c); return true; }) as typeof real;
  try { await run(); } finally { process.stderr.write = real; }
  clean(out);
  return out;
}
const fails = (run: () => Promise<unknown>, message: string) => logged(() => assert.rejects(run, (e: Error) => { clean(e.message); assert.equal(e.message, message); return true; }));

test("a request nothing caught is a plain 500", async () => {
  const out = await logged(async () => {
    const r = await hosted.default.fetch!(new Request("https://book.test/x") as any, env, ctx);
    assert.equal(r.status, 500);
    assert.equal(await r.text(), "Something went wrong");
  });
  assert.match(out, /request failed/);
});

test("a scheduled run that throws still fails, with a fixed message", async () => {
  const event = Object.defineProperty({}, "cron", { get: boom }) as any;
  assert.match(await fails(async () => hosted.default.scheduled!(event, env, ctx), "scheduled run failed"), /scheduled run failed/);
});

test("Platform's hooks and assistants fail with a fixed message", async () => {
  const db = { DB: { prepare: boom, batch: boom } } as any;
  const hooks = new (hosted.PlatformHooks as any)(ctx, db);
  await fails(() => hooks.mayDelete("u"), "mayDelete failed");
  await fails(() => hooks.deleteUser("u"), "deleteUser failed");
  await fails(() => hooks.exportUser("u"), "exportUser failed");
  await fails(() => hooks.revoke("u", { signedOutAt: null, sids: [] }), "revoke failed");
  await fails(() => hooks.planChanged("u"), "planChanged failed");
  const mcp = new (hosted.McpHandler as any)(ctx, db);
  await logged(async () => assert.equal((await mcp.fetch(new Request("https://book.test/mcp", { method: "POST", headers: { "cs-user-id": "u" }, body: "{}" }))).status, 500));
});

test("a thrown string keeps none of its words", async () => {
  const boomText = () => { throw `${NAME} +44 7700 900123`; };
  const hooks = new (hosted.PlatformHooks as any)(ctx, { DB: { prepare: boomText, batch: boomText } });
  const out = await fails(() => hooks.mayDelete("u"), "mayDelete failed");
  assert.match(out, /mayDelete failed string/);
  assert.doesNotMatch(out, /7700/);
});

// Work left running after the answer: Cloudflare would log its message if it failed, so it too fails with a fixed one.
const kept = () => { const waiting: Promise<unknown>[] = []; return { waiting, ctx: { waitUntil: (p: Promise<unknown>) => { p.catch(() => {}); waiting.push(p); } } as any }; };

for (const [way, what] of [["fetch", "request"], ["scheduled", "scheduled run"]] as const) test(`work left running by a ${what} fails with a fixed message`, async () => {
  const real = app[way], { waiting, ctx } = kept();
  app[way] = (async (_: unknown, __: unknown, c: ExecutionContext) => { c.waitUntil(Promise.reject(new Error(NAME))); return new Response("ok"); }) as any;
  try {
    await logged(async () => {
      await (hosted.default[way] as any)(new Request("https://book.test/x"), {}, ctx);
      await assert.rejects(waiting[0]!, { message: what + " failed" });
    });
  } finally { app[way] = real as any; }
});

test("work an assistant's call leaves running fails with a fixed message", async () => {
  const s = setup({ RESEND_API_KEY: "re_x", EMAIL_FROM: "a@example.com", APP_ID: "booking" }), ava = s.owner("ava");
  s.raw.exec("UPDATE users SET account_sub = 'sub-ava'");
  await s.call(ava, "create_event_type", { slug: "free", title: "Chat", minutes: 30 });
  const { slots } = (await (await s.req(`/api/slots?handle=ava&slug=free&from=${new Date(Date.now() + DAY).toISOString()}&days=2`)).json()) as any;
  const { id } = (await (await s.req("/api/book", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "ava", slug: "free", start: slots[0], name: NAME, email: EMAIL }) })).json()) as any;
  const prepare = s.env.DB.prepare;
  s.env.DB.prepare = (sql: string) => { if (/status = 'sending'/.test(sql)) throw new Error(`D1_ERROR near ${NAME}`); return prepare(sql); };
  const { waiting, ctx } = kept(), mcp = new (hosted.McpHandler as any)(ctx, s.env);
  await logged(async () => {
    const r = await mcp.fetch(new Request("https://book.test/mcp", { method: "POST", headers: { "content-type": "application/json", "cs-user-id": "sub-ava", "cs-scope": "booking:write" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "cancel_booking", arguments: { id, confirm: true } } }) }));
    assert.equal(r.status, 200);
    assert.ok(waiting.length, await r.text());
    const failed = (await Promise.allSettled(waiting)).filter((x) => x.status === "rejected");
    assert.ok(failed.length);
    for (const f of failed) assert.equal((f as PromiseRejectedResult).reason.message, "assistant call failed");
  });
});

test("an assistant that may only read gets no private link, poll link or webhook address", async () => {
  const s = setup({ APP_ID: "calvio" }), ava = s.owner("ava");
  s.raw.exec("UPDATE users SET account_sub = 'sub-ava'");
  const et = await s.call(ava, "create_event_type", { slug: "coach", title: "Coaching", minutes: 30 });
  await s.call(ava, "create_single_use_link", { event_type_id: et.id });
  const day = Math.floor(Date.now() / 86_400_000) * 86_400_000 + 2 * 86_400_000, { id } = await s.call(ava, "create_poll", { event_type_id: et.id, times: [10, 11].map((h) => new Date(day + h * 3_600_000).toISOString()) });
  await s.call(ava, "add_webhook", { url: "https://hooks.example.com/T0/secret", confirm: true });
  const mcp = new (hosted.McpHandler as any)(ctx, s.env);
  for (const [name, args] of [["list_single_use_links", {}], ["list_webhooks", {}], ["list_polls", {}], ["get_poll", { id }]] as const) for (const [scope, given] of [["calvio:read", false], ["", false], ["calvio:read calvio:write", true]] as const) {
    const r = await (await mcp.fetch(new Request("https://book.test/mcp", { method: "POST", headers: { "content-type": "application/json", "cs-user-id": "sub-ava", "cs-scope": scope },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }))).json() as any;
    const rows = [JSON.parse(r.result.content[0].text)].flat();
    assert.ok(rows.length, name);
    assert.equal(/\/once\/|\/poll\/|T0\/secret/.test(JSON.stringify(rows)), given, `${name} with "${scope}"`);
    if (!given) assert.ok(rows.every((r: object) => !("token" in r)), name);
  }
});

test("an assistant that may only read changes nothing", async () => {
  const s = setup({ APP_ID: "calvio" });
  s.owner("ava");
  s.raw.exec("UPDATE users SET account_sub = 'sub-ava'");
  const mcp = new (hosted.McpHandler as any)(ctx, s.env);
  const rename = async (scope: string) => (await (await mcp.fetch(new Request("https://book.test/mcp", { method: "POST", headers: { "content-type": "application/json", "cs-user-id": "sub-ava", "cs-scope": scope },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "update_profile", arguments: { name: "Changed" } } }) }))).json() as any).result.isError;
  assert.equal(await rename("calvio:read"), true);
  assert.equal(s.raw.prepare("SELECT name FROM users").get()!.name, "Ava Lee");
  assert.ok(!(await rename("calvio:write")));
  assert.equal(s.raw.prepare("SELECT name FROM users").get()!.name, "Changed");
});
