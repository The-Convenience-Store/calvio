import { changed } from "../test/d1.fake.ts";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import worker from "../index.ts";
import { challengeOf, createToken, freeHandle, ownerFor } from "./auth.ts";
import { accessToken, PLATFORM_JWKS, platformFake } from "../test/platform.fake.ts";
import { verifyToken } from "../platform/platform.ts";
import * as P from "../platform/hooks.ts";
import { MAC_APP } from "../pages/desktop.ts";
import { GUEST_BOOKINGS_PER_DAY, GUEST_MADE_PER_DAY, OWNER_BOOKINGS_PER_DAY } from "../bookings/booking.ts";
import { flush, manageToken } from "../mail/email.ts";
import { exportData } from "../account/account.ts";

// Enough of D1 on node:sqlite to run the Worker's sign-in routes.
function testDb() {
  const db = new DatabaseSync(":memory:");
  const dir = join(import.meta.dirname, "../migrations");
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(join(dir, f), "utf8"));
  const stmt = (sql: string, args: unknown[] = []): any => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async () => (db.prepare(sql).get as Function)(...args) ?? null,
    all: async () => ({ results: (db.prepare(sql).all as Function)(...args) }),
    run: async () => ({ success: true, meta: { changes: changed(db, sql, args) } }),
    inBatch() { return /^\s*SELECT/i.test(sql) ? this.all() : this.run(); },
  });
  return { raw: db, prepare: (sql: string) => stmt(sql), batch: async (s: any[]) => { const out = []; for (const x of s) out.push(await x.inBatch()); return out; } };
}

const ORIGIN = "https://book.test";
const ACCOUNT = "https://account.test";
const AUDIENCE = "https://booking.test";
const page = `<html><title>%TITLE%</title><script id="config" type="application/json">%CONFIG%</script></html>`;
let env: any;
let person: { sub: string; email: string; name: string };
let tokenCalls: URLSearchParams[];
/** Changes to the access token Platform would give. */
let claims: object;
/** What the account service says an owner's plan allows; by default no plans at all. */
let entitlement: () => Response;
let entitlementCalls: URLSearchParams[];

beforeEach(() => {
  env = {
    DB: testDb(), APP_NAME: "booking", OWNER_TOKEN: "owner-key", OWNER_HANDLE: "sam",
    ACCOUNT_URL: ACCOUNT, ACCOUNT_CLIENT_ID: "booking-web", APP_ID: "booking", APP_AUDIENCE: AUDIENCE, PLATFORM_JWKS, LINK_KEY: "link-key", TOKEN_KEY: "33".repeat(32),
    PLATFORM: platformFake(ACCOUNT, (id) => (id === person.sub ? { id, email: person.email, name: person.name } : null)),
    ASSETS: { fetch: async () => new Response(page) },
  };
  person = { sub: "u_acc_1", email: "Sam@Example.com", email_verified: true, name: "Sam Lee" };
  tokenCalls = [];
  claims = {};
  entitlementCalls = [];
  entitlement = () => Response.json({ plan: null, limits: {}, upgrade_url: null });
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input) === ACCOUNT + "/entitlements") { entitlementCalls.push(new URLSearchParams(String(init!.body))); return entitlement(); }
    assert.equal(String(input), ACCOUNT + "/oauth/token");
    const f = new URLSearchParams(String(init!.body));
    if (f.has("token")) { env.PLATFORM.asked.push("revoke " + f.get("token")); return new Response(); }
    if (f.get("grant_type") === "refresh_token") return Response.json({ access_token: "access-for-" + f.get("refresh_token"), refresh_token: f.get("refresh_token") + "+" });
    tokenCalls.push(f);
    if (f.get("code") !== "good") return Response.json({ error: "invalid_grant" }, { status: 400 });
    const now = Math.floor(Date.now() / 1000);
    return Response.json({ refresh_token: "r" + tokenCalls.length, access_token: await accessToken({ iss: ACCOUNT, aud: AUDIENCE, client_id: "booking-web", sub: person.sub, sid: "sid_" + tokenCalls.length, iat: now, exp: now + 600, ...claims }) });
  }) as typeof fetch;
});

/** One browser: keeps its cookies across calls. */
function browser() {
  const jar: Record<string, string> = {};
  return {
    jar,
    async call(method: string, path: string, opts: { form?: Record<string, string>; json?: unknown; bearer?: string; origin?: string } = {}) {
      const headers: Record<string, string> = {};
      if (opts.origin) headers.origin = opts.origin;
      const cookie = Object.entries(jar).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join("; ");
      if (cookie) headers.cookie = cookie;
      if (opts.bearer) headers.authorization = "Bearer " + opts.bearer;
      if (opts.json !== undefined) headers["content-type"] = "application/json";
      const body = opts.form ? new URLSearchParams(opts.form) : opts.json !== undefined ? JSON.stringify(opts.json) : undefined;
      const res = await worker.fetch(new Request(ORIGIN + path, { method, headers, body, redirect: "manual" }), env, { waitUntil() {} } as any);
      for (const c of res.headers.getSetCookie()) { const [kv] = c.split(";"); const i = kv.indexOf("="); jar[kv.slice(0, i)] = kv.slice(i + 1); }
      return res;
    },
  };
}

/** Signs in through the account service, as the browser would. */
async function signIn(b = browser(), desktop = "") {
  const start = await b.call("GET", "/login?provider=google" + (desktop ? "&desktop=" + desktop : ""));
  assert.equal(start.status, 303);
  const to = new URL(start.headers.get("location")!);
  assert.equal(to.origin + to.pathname, ACCOUNT + "/authorize");
  assert.equal(to.searchParams.get("client_id"), "booking-web");
  assert.equal(to.searchParams.get("code_challenge_method"), "S256");
  assert.equal(to.searchParams.get("resource"), AUDIENCE);
  const challenge = to.searchParams.get("code_challenge");
  assert.equal(to.searchParams.get("redirect_uri"), ORIGIN + "/auth/callback");
  const sent = tokenCalls.length;
  const back = await b.call("GET", `/auth/callback?code=good&state=${to.searchParams.get("state")}`);
  assert.equal(await challengeOf(tokenCalls[sent].get("code_verifier")!), challenge, "the proof key matches the challenge");
  return { b, back };
}

test("signing in through the account service makes an owner with a handle from their name, and a session", async () => {
  const { b, back } = await signIn();
  assert.equal(back.status, 200);
  assert.match(await back.text(), /url=\/dashboard/);
  assert.equal(tokenCalls[0].get("client_secret"), null, "a public client: no secret");
  assert.equal(tokenCalls[0].get("redirect_uri"), ORIGIN + "/auth/callback");
  assert.match(back.headers.getSetCookie().join("\n"), /owner_session=[\w-]{43}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=2592000; Secure/);
  assert.equal((await b.call("GET", "/dashboard")).status, 200);
  const me = await (await b.call("POST", "/api/action", { json: { tool: "get_profile" } })).json() as any;
  assert.deepEqual([me.result.handle, me.result.name, me.result.email], ["sam-lee", "Sam Lee", "Sam@Example.com"]);

  // The same person again is the same owner.
  await signIn();
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM users").get().n, 1);
  const stored = env.DB.raw.prepare("SELECT id_hash FROM sessions").all() as any[];
  assert.equal(stored.length, 2);
  assert.ok(!stored.some((s) => s.id_hash === b.jar.owner_session), "only the hash is stored");
});

const pageConfig = async (res: Response) => JSON.parse((await res.text()).match(/<script[^>]*id="config"[^>]*>(.*?)<\/script>/s)![1]);

test("hosted: /login is our own page, and only a chosen way goes to the account service", async () => {
  const b = browser();
  for (const path of ["/login", "/login?out", "/login?provider=github", "/login?provider=", "/login?provider=google%20x"]) {
    const res = await b.call("GET", path);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get("location"), null, path);
    assert.deepEqual([(await pageConfig(res)).page, res.headers.getSetCookie().length], ["signin", 0], path);
  }
  for (const way of ["google", "email"]) {
    const res = await b.call("GET", `/login?provider=${way}`);
    assert.equal(res.status, 303);
    const to = new URL(res.headers.get("location")!);
    assert.equal(to.origin + to.pathname, ACCOUNT + "/authorize");
    assert.equal(to.searchParams.get("provider"), way);
  }
});

test("hosted: the page keeps the desktop app's request for its buttons", async () => {
  const desktop = "45678." + "a".repeat(43);
  assert.equal((await pageConfig(await browser().call("GET", "/login?desktop=" + desktop))).desktop, desktop);
});

test("hosted: a no at Google comes back to the same page with its reason", async (t) => {
  t.mock.method(console, "error", () => {});
  const b = browser();
  const to = new URL((await b.call("GET", "/login?provider=google")).headers.get("location")!);
  const back = await b.call("GET", `/auth/callback?error=access_denied&state=${to.searchParams.get("state")}`);
  assert.equal(back.status, 400);
  const page = await pageConfig(back);
  assert.deepEqual([page.page, page.hosted, page.error], ["signin", true, "Sign-in didn't finish. Try again."]);
});

test("hosted: after a no, the page still carries the Mac app's request, taken only from this sign-in's own cookie", async (t) => {
  t.mock.method(console, "error", () => {});
  const desktop = "45678." + "a".repeat(43), other = "45679." + "b".repeat(43);
  const b = browser();
  const start = async () => new URL((await b.call("GET", "/login?provider=google&desktop=" + desktop)).headers.get("location")!).searchParams.get("state");
  const after = async (query: string) => (await pageConfig(await b.call("GET", "/auth/callback?" + query))).desktop;
  let state = await start();
  assert.equal(await after(`error=access_denied&state=${state}`), desktop);
  assert.equal(await after(`code=bad&state=${state}&desktop=${other}`), desktop, "never from the address");
  assert.equal(await after(`error=access_denied&state=wrong&desktop=${other}`), null, "another sign-in's state gets nothing");
  state = await start();
  b.jar.login_state = `${state}~verifier~80.short`;
  assert.equal(await after(`error=access_denied&state=${state}`), null, "checked as /login checks it");
});

test("the callback needs the state from the same browser and a good code", async () => {
  const b = browser();
  const to = new URL((await b.call("GET", "/login?provider=google")).headers.get("location")!);
  assert.equal((await b.call("GET", "/auth/callback?code=good&state=wrong")).status, 400);
  assert.equal((await browser().call("GET", `/auth/callback?code=good&state=${to.searchParams.get("state")}`)).status, 400);
  assert.equal((await b.call("GET", `/auth/callback?code=bad&state=${to.searchParams.get("state")}`)).status, 400);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);
});

test("a failed sign-in logs its step and status, and never the code, a token or who it was", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const last = () => log.mock.calls.at(-1)!.arguments.join(" ");
  const b = browser();
  const to = new URL((await b.call("GET", "/login?provider=google")).headers.get("location")!);
  await b.call("GET", `/auth/callback?code=secret-code&state=${to.searchParams.get("state")}`);
  assert.equal(last(), "sign-in failed at the code exchange step, status 400");
  claims = { aud: "https://other.test" };
  await signIn();
  assert.equal(last(), "sign-in failed at the access token check step, status 200");
  claims = {};
  env.PLATFORM.user = async () => null;
  await signIn();
  assert.equal(last(), "sign-in failed at the person step, status 200");
  assert.equal(log.mock.callCount(), 3);
});

test("a sign-in Platform doesn't confirm shows the sign-in page and logs why", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  for (const [check, why] of [[async () => ({ ok: false }), "refused"], [async () => { throw new Error("away"); }, "no answer"]] as const) {
    env.PLATFORM.checkSession = check;
    const { b, back } = await signIn();
    assert.equal(back.status, 400);
    assert.match(back.headers.get("content-type")!, /text\/html/);
    assert.match(await back.text(), /Sign-in didn't finish\. Try again\./);
    assert.ok(!b.jar.owner_session);
    assert.equal(log.mock.calls.at(-1)!.arguments.join(" "), "sign-in failed at the session check, " + why);
  }
  assert.equal(log.mock.callCount(), 2);
});

test("an existing owner with the same email keeps their data when they first sign in with an account", async () => {
  env.DB.raw.exec(`INSERT INTO users (id, handle, name, email, timezone) VALUES ('u_old', 'sam', 'Sam', 'sam@example.com', 'Asia/Kolkata');
    INSERT INTO users (id, handle, name, email, timezone) VALUES ('u_other', 'ana', 'Ana', 'ana@example.com', 'UTC')`);
  const { b } = await signIn();
  const me = await (await b.call("POST", "/api/action", { json: { tool: "get_profile" } })).json() as any;
  assert.deepEqual([me.result.handle, me.result.timezone], ["sam", "Asia/Kolkata"]);
  assert.equal(env.DB.raw.prepare("SELECT account_sub FROM users WHERE id = 'u_old'").get().account_sub, "u_acc_1");
});

test("an unproven email never takes over an existing owner", async () => {
  // Platform proves every email, so only the rule itself can be shown.
  for (const email_verified of [false, undefined, "false"]) {
    env.DB.raw.exec("DELETE FROM users; INSERT INTO users (id, handle, name, email, timezone) VALUES ('u_old', 'sam', 'Sam', 'sam@example.com', 'UTC')");
    await ownerFor(env, { ...person, email_verified } as any);
    assert.equal(env.DB.raw.prepare("SELECT account_sub FROM users WHERE id = 'u_old'").get().account_sub, null, String(email_verified));
    assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM users WHERE account_sub = 'u_acc_1'").get().n, 1, "they get an account of their own");
  }
});

test("handles are suggested from the name and stay free of taken and reserved ones", async () => {
  env.DB.raw.exec(`INSERT INTO users (id, handle, name, email) VALUES ('a', 'sam-lee', 'x', ''), ('b', 'sam-lee-2', 'x', '')`);
  assert.equal(await freeHandle(env.DB, "Sam Lee"), "sam-lee-3");
  assert.equal(await freeHandle(env.DB, "Zoë O'Brien"), "zoe-o-brien");
  assert.equal(await freeHandle(env.DB, "Login"), "owner");
  assert.equal(await freeHandle(env.DB, "李"), "owner");
});

test("the hosted version has no setup code or self-hosted sign-in, and OWNER_TOKEN is never an API key", async () => {
  const b = browser();
  assert.equal((await b.call("POST", "/login", { form: { key: "owner-key" } })).status, 404);
  assert.equal((await b.call("POST", "/auth/setup", { json: { code: "owner-key", email: "a@example.com", password: "long enough pw" }, origin: ORIGIN })).status, 404);
  assert.equal((await b.call("POST", "/mcp", { json: {}, bearer: "owner-key" })).status, 401);
});

test("hosted: a session that began long ago can still make an MCP token", async () => {
  const { b } = await signIn();
  env.DB.raw.exec("UPDATE sessions SET expires_at = expires_at - 86400000");
  assert.equal((await b.call("POST", "/api/account", { json: { op: "create_token", name: "Claude" } })).status, 200);
});

test("MCP tokens are made by a signed-in owner, shown once, stored as a hash, and stop when revoked", async () => {
  const { b } = await signIn();
  const made = (await (await b.call("POST", "/api/account", { json: { op: "create_token", name: "Claude" } })).json() as any).result;
  assert.match(made.token, /^mcp_[\w-]{43}$/);
  const listed = (await (await b.call("POST", "/api/account", { json: { op: "list_tokens" } })).json() as any).result;
  assert.deepEqual(listed.map((t: any) => [t.name, "token" in t]), [["Claude", false]]);
  assert.equal(env.DB.raw.prepare("SELECT token_hash FROM mcp_tokens").get().token_hash, createHash("sha256").update(made.token).digest("hex"));

  const agent = browser();
  const me = await agent.call("POST", "/api/action", { json: { tool: "get_profile" }, bearer: made.token });
  assert.equal(me.status, 200);
  assert.ok(env.DB.raw.prepare("SELECT last_used_at FROM mcp_tokens").get().last_used_at > 0);
  assert.equal((await agent.call("POST", "/api/account", { json: { op: "create_token", name: "more" }, bearer: made.token })).status, 401, "a token can't make tokens");

  await b.call("POST", "/api/account", { json: { op: "revoke_token", id: made.id } });
  assert.equal((await agent.call("POST", "/api/action", { json: { tool: "get_profile" }, bearer: made.token })).status, 401);
  assert.equal((await b.call("POST", "/api/account", { json: { op: "revoke_token", id: made.id } })).status, 404);
});

test("signing out ends this device, and signing out of all devices ends every session but keeps tokens", async () => {
  const { b: one } = await signIn();
  const { b: two } = await signIn();
  const { b: three } = await signIn();
  await one.call("POST", "/api/account", { json: { op: "create_token", name: "agent" } });

  const out = await one.call("POST", "/logout");
  assert.equal(out.headers.get("location"), "/login?out");
  assert.equal((await one.call("GET", "/dashboard")).status, 303);
  assert.equal((await two.call("GET", "/dashboard")).status, 200);
  const signedOut = await (await one.call("GET", "/login?out")).text();
  assert.match(signedOut, /"hosted":true/, "the signed-out screen, not straight back to the account service");

  await two.call("POST", "/logout?all");
  assert.equal((await three.call("GET", "/dashboard")).status, 303);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM mcp_tokens").get().n, 1);
});

test("agents can list and revoke tokens and sign out everywhere over MCP, each asking first, but never make a token", async () => {
  const { b } = await signIn();
  const mine = (await (await b.call("POST", "/api/account", { json: { op: "create_token", name: "Claude" } })).json() as any).result;
  const spare = (await (await b.call("POST", "/api/account", { json: { op: "create_token", name: "old laptop" } })).json() as any).result;
  const agent = browser();
  const tool = async (name: string, args = {}) => {
    const r = await agent.call("POST", "/mcp", { json: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, bearer: mine.token });
    return JSON.parse(((await r.json()) as any).result.content[0].text);
  };
  const names = (((await (await agent.call("POST", "/mcp", { json: { jsonrpc: "2.0", id: 1, method: "tools/list" }, bearer: mine.token })).json()) as any).result.tools as any[]).map((t) => t.name);
  assert.ok(!names.some((n) => /create.*token|make.*token/.test(n)), "no tool makes a token");

  assert.deepEqual((await tool("list_agent_tokens")).map((t: any) => [t.name, "token" in t]).sort(), [["Claude", false], ["old laptop", false]]);
  assert.match((await tool("revoke_agent_token", { id: spare.id })).status, /^Not done yet/);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM mcp_tokens").get().n, 2);
  assert.deepEqual(await tool("revoke_agent_token", { id: spare.id, confirm: true }), { revoked: true });
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM mcp_tokens").get().n, 1);

  assert.match((await tool("sign_out_all_devices")).status, /^Not done yet/);
  assert.equal((await b.call("GET", "/dashboard")).status, 200);
  assert.deepEqual(await tool("sign_out_all_devices", { confirm: true }), { signed_out: true });
  assert.equal((await b.call("GET", "/dashboard")).status, 303);
  assert.equal((await tool("list_agent_tokens")).length, 1, "the agent's own token keeps working");
});

test("a tool that fails unexpectedly still answers the MCP request with an error result", async () => {
  const { b } = await signIn();
  const { token } = (await (await b.call("POST", "/api/account", { json: { op: "create_token", name: "Claude" } })).json() as any).result;
  const prepare = env.DB.prepare;
  env.DB.prepare = (sql: string) => { if (/FROM event_types/.test(sql)) throw new Error("D1_TYPE_ERROR"); return prepare(sql); };
  const quiet = console.error;
  console.error = () => {};
  try {
    const r = await browser().call("POST", "/mcp", { json: { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "list_event_types", arguments: {} } }, bearer: token });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { jsonrpc: "2.0", id: 7, result: { content: [{ type: "text", text: "Something went wrong" }], isError: true } });
  } finally { console.error = quiet; env.DB.prepare = prepare; }
});

test("the desktop app gets its sign-in back on its loopback address, and only its proof key redeems it", async () => {
  const verifier = "v".repeat(43);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const { b, back } = await signIn(browser(), `51234.${challenge}`);
  assert.equal(back.status, 200, "the browser asks first, so a link someone else made can't send the code to their listener");
  assert.equal(back.headers.get("location"), null);
  assert.match(await back.text(), /<form method="post" action="\/auth\/desktop\/confirm"[\s\S]*desktop app on this computer/);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM desktop_codes").get().n, 1);
  assert.equal((await browser().call("POST", "/auth/desktop/confirm")).status, 400, "another browser has no waiting code");
  const pressed = await b.call("POST", "/auth/desktop/confirm");
  assert.equal(pressed.status, 303);
  const loop = new URL(pressed.headers.get("location")!);
  assert.equal(loop.origin, "http://127.0.0.1:51234");
  assert.equal(b.jar.owner_session, undefined, "the browser itself isn't signed in");
  assert.equal((await b.call("POST", "/auth/desktop/confirm")).status, 400, "the button works once");

  const app = browser();
  const code = loop.searchParams.get("code")!;
  const { token } = await (await app.call("POST", "/auth/desktop", { json: { code, verifier } })).json() as any;
  assert.match(token, /^[\w-]{43}$/);
  assert.equal((await app.call("POST", "/auth/desktop", { json: { code, verifier } })).status, 400, "a code works once");

  const victim = browser();
  for (const origin of [undefined, "https://evil.example", "null"]) {
    const forged = await victim.call("POST", "/auth/resume", { form: { token }, origin });
    assert.equal(forged.status, 403, "another site can't sign a browser into its own account");
    assert.equal(victim.jar.owner_session, undefined);
  }
  const resumed = await app.call("POST", "/auth/resume", { form: { token }, origin: "tauri://localhost" });
  assert.equal(resumed.status, 200);
  assert.equal((await browser().call("POST", "/auth/resume", { form: { token }, origin: ORIGIN })).status, 200, "the window on the server's own page");
  assert.doesNotMatch(resumed.headers.get("set-cookie")!, /Max-Age/, "the window's cookie ends with the app; the keychain keeps the session");
  assert.equal((await app.call("GET", "/dashboard")).status, 200);
  assert.equal((await browser().call("POST", "/auth/resume", { form: { token: "stale" }, origin: "https://tauri.localhost" })).headers.get("location"), "/login?out");

  const other = await signIn(browser(), `51234.${challenge}`);
  const code2 = new URL((await other.b.call("POST", "/auth/desktop/confirm")).headers.get("location")!).searchParams.get("code")!;
  assert.equal((await app.call("POST", "/auth/desktop", { json: { code: code2, verifier: "w".repeat(43) } })).status, 400);
  assert.equal((await browser().call("GET", "/login?desktop=80.short")).status, 400);
});

test("an app older than the server allows can't sign in, and says what to do", async () => {
  const seen = await browser().call("GET", "/api/desktop-version");
  assert.deepEqual(await seen.json(), MAC_APP);
  const { b } = await signIn(), token = b.jar.owner_session, was = MAC_APP.minimum;
  const swap = (version?: string) => browser().call("POST", "/auth/desktop", { json: { code: "x", verifier: "y", version } });
  const resume = (version?: string) => browser().call("POST", "/auth/resume", { form: { token, ...(version ? { version } : {}) }, origin: "tauri://localhost" });
  try {
    MAC_APP.minimum = "0.2.0";
    for (const old of [undefined, "0.1.9"]) {
      assert.equal((await swap(old)).status, 426);
      const r = await resume(old);
      assert.equal(r.status, 426);
      assert.equal(r.headers.get("set-cookie"), null, "no session for the window");
      assert.match(await r.text(), /too old to sign in/);
    }
    assert.equal((await swap("0.2.0")).status, 400, "a current app gets as far as its code");
    assert.match((await resume("0.10.0")).headers.get("set-cookie")!, /owner_session=/);
  } finally { MAC_APP.minimum = was; }
});

test("self-hosted: the setup code makes the first account once, and isn't a sign-in or an API key", async () => {
  env.ACCOUNT_URL = undefined;
  const b = browser();
  assert.match(await (await b.call("GET", "/login")).text(), /"setup":true/);
  assert.equal((await b.call("POST", "/login", { form: { key: "owner-key" } })).status, 404, "the access key form is gone");
  const setup = await b.call("POST", "/auth/setup", { json: { code: "owner-key", email: "sam@example.com", password: "a good password" }, origin: ORIGIN });
  assert.equal(((await setup.json()) as any).to, "/dashboard");
  const me = await (await b.call("POST", "/api/action", { json: { tool: "get_profile" } })).json() as any;
  assert.equal(me.result.handle, "sam");
  assert.equal((await browser().call("POST", "/api/action", { json: { tool: "get_profile" }, bearer: "owner-key" })).status, 401);
  assert.equal((await browser().call("POST", "/mcp", { json: {}, bearer: "owner-key" })).status, 401);
  assert.equal((await b.call("GET", "/auth/callback?code=good&state=x")).status, 404);
});

/** Signs a second person in and gives back a caller for their dashboard actions and one for their MCP token. */
async function owner(sub: string, name: string) {
  person = { sub, email: sub + "@example.com", name };
  const { b } = await signIn();
  const act = async (tool: string, args: Record<string, unknown> = {}) => (await b.call("POST", "/api/action", { json: { tool, args } })).json() as Promise<any>;
  const token = ((await (await b.call("POST", "/api/account", { json: { op: "create_token", name: "agent" } })).json()) as any).result.token;
  const mcp = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await (await browser().call("POST", "/mcp", { json: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, bearer: token })).json()) as any;
    return { error: !!r.result.isError, out: r.result.isError ? r.result.content[0].text : JSON.parse(r.result.content[0].text) };
  };
  const me = (await act("get_profile")).result;
  /** A password is typed in the dashboard: an assistant only gets the link there. */
  const dav = async (args: Record<string, unknown>) => { const r = await act("connect_caldav", args); return { out: r.error ?? r.result }; };
  return { b, act, mcp, dav, token, handle: me.handle as string, id: env.DB.raw.prepare("SELECT id FROM users WHERE handle = ?").get(me.handle).id as string };
}

/** An owner with all-day hours, a 30 minute event type and one booking by a guest. */
async function busyOwner(sub: string, name: string) {
  const o = await owner(sub, name);
  await o.act("set_availability", { timezone: "UTC", windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 0, endMin: 1440 })) });
  const et = (await o.act("create_event_type", { slug: "chat", title: "Chat", minutes: 30 })).result;
  const slots = ((await (await browser().call("GET", `/api/slots?handle=${o.handle}&slug=chat&days=3`)).json()) as any).slots;
  const booked = await browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: slots[4], name: "Guest", email: "guest@example.com" } });
  assert.equal(booked.status, 201);
  const booking = ((await booked.json()) as any).id as string;
  await o.act("set_date_override", { date: "2031-01-02" });
  return { ...o, et, booking, slots };
}

test("with emails off and no calendar, guest pages promise no email or invite", async () => {
  const o = await busyOwner("u_bob", "Bob");
  const r = (await (await browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: o.slots[8], name: "Ada", email: "ada@example.com" } })).json()) as any;
  assert.equal(r.invited, false);
  assert.doesNotMatch(await (await browser().call("GET", `/${o.handle}/chat`)).text(), /The invite and joining details go here/);
  assert.match(await (await browser().call("GET", new URL(r.manage_url).pathname + "/reschedule")).text(), /"mail":false/);
  assert.equal((await o.mcp("get_profile")).out.emails, "off", "the dashboard hides its promises from this");
});

test("past bookings stay listed, newest first, a page at a time, with the guest's answers", async () => {
  const o = await busyOwner("u_past", "Pat");
  const db = env.DB.raw;
  const day = 86_400_000, t0 = Date.now() - 2 * day;
  db.prepare("UPDATE bookings SET start_utc = ?, end_utc = ?, answers = ? WHERE id = ?").run(t0, t0 + 1_800_000, JSON.stringify([{ question: "Topic?", answer: "Pricing" }]), o.booking);
  assert.ok(!(await o.mcp("list_bookings")).out.some((b: any) => b.id === o.booking), "an ended meeting leaves the upcoming list");
  // Fifty older meetings and one cancelled one, copied from the first.
  db.exec("CREATE TEMP TABLE past_copy AS SELECT * FROM bookings WHERE 0");
  for (let i = 1; i <= 51; i++) {
    db.prepare("INSERT INTO past_copy SELECT * FROM bookings WHERE id = ?").run(o.booking);
    db.prepare("UPDATE past_copy SET id = ?, manage_hash = ?, start_utc = start_utc - ?, end_utc = end_utc - ?, status = ?").run("past" + i, "h" + i, i * day, i * day, i === 51 ? "cancelled" : "confirmed");
    db.exec("INSERT INTO bookings SELECT * FROM past_copy; DELETE FROM past_copy");
  }
  const first = (await o.mcp("list_bookings", { past: true })).out;
  assert.equal(first.length, 50);
  assert.equal(first[0].id, o.booking, "newest first");
  assert.deepEqual(first[0].answers, [{ question: "Topic?", answer: "Pricing" }]);
  assert.ok(first.every((b: any, i: number) => !i || b.start_utc < first[i - 1].start_utc));
  const next = (await o.mcp("list_bookings", { past: true, offset: 50 })).out;
  assert.deepEqual(next.map((b: any) => b.id), ["past50"], "the next page has the rest, without the cancelled one");
  assert.deepEqual((await o.act("list_bookings", { past: true })).result.length, 50, "the dashboard gets them too");
});

test("one owner can't see or change another owner's data through the dashboard, MCP or public pages", async () => {
  const bob = await busyOwner("u_bob", "Bob");
  const amy = await busyOwner("u_amy", "Amy");
  env.DB.raw.prepare("INSERT INTO calendar_connections (user_id, refresh_token_enc, created_at) VALUES (?, 'sealed', 0)").run(bob.id);

  assert.deepEqual((await amy.act("list_date_overrides")).result.length, 1);
  for (const call of [amy.act, (t: string, a?: Record<string, unknown>) => amy.mcp(t, a).then((r) => (r.error ? { error: r.out } : { result: r.out }))]) {
    for (const [tool, args] of [
      ["update_event_type", { id: bob.et.id, title: "Mine now" }],
      ["delete_event_type", { id: bob.et.id, confirm: true }],
      ["cancel_booking", { id: bob.booking, confirm: true }],
      ["reschedule_booking", { id: bob.booking, start: bob.slots[6], confirm: true }],
      ["revoke_agent_token", { id: env.DB.raw.prepare("SELECT id FROM mcp_tokens WHERE user_id = ?").get(bob.id).id, confirm: true }],
    ] as const) {
      const r: any = await call(tool, args);
      assert.ok(r.error, `${tool} on another owner's record is refused`);
    }
    const events = (await call("list_event_types")) as any;
    assert.deepEqual(events.result.map((e: any) => e.id), [amy.et.id]);
    const bookings = (await call("list_bookings")) as any;
    assert.deepEqual(bookings.result.map((x: any) => x.id), [amy.booking]);
    await call("disconnect_calendar", { confirm: true });
    await call("set_availability", { windows: [], confirm: true });
    await call("remove_date_override", { date: "2031-01-02", confirm: true });
  }

  assert.equal(env.DB.raw.prepare("SELECT title FROM event_types WHERE id = ?").get(bob.et.id).title, "Chat");
  assert.equal(env.DB.raw.prepare("SELECT status FROM bookings WHERE id = ?").get(bob.booking).status, "confirmed");
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM calendar_connections WHERE user_id = ?").get(bob.id).n, 1);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM availability WHERE user_id = ?").get(bob.id).n, 7);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM date_overrides WHERE user_id = ?").get(bob.id).n, 1);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM mcp_tokens WHERE user_id = ?").get(bob.id).n, 1);
  assert.equal((await browser().call("GET", `/${amy.handle}/chat`)).status, 200);
  assert.equal((await browser().call("GET", `/api/slots?handle=${amy.handle}&slug=${bob.et.slug}x`)).status, 404);
  const crossBook = await browser().call("POST", "/api/book", { json: { handle: amy.handle, slug: "nope", start: bob.slots[8], name: "G", email: "g@example.com" } });
  assert.equal(crossBook.status, 404);
});

test("an owner can export all their data, without secrets or anyone else's", async () => {
  const bob = await busyOwner("u_bob", "Bob");
  await busyOwner("u_amy", "Amy");
  const out = await bob.mcp("export_data");
  assert.equal(out.error, false);
  const data = out.out;
  assert.equal(data.profile.handle, bob.handle);
  assert.deepEqual(data.event_types.map((e: any) => e.slug), ["chat"]);
  assert.deepEqual(data.bookings.map((x: any) => x.id), [bob.booking]);
  assert.equal(data.availability.length, 7);
  assert.equal(data.date_overrides.length, 1);
  assert.deepEqual(data.agent_tokens.map((t: any) => t.name), ["agent"]);
  const text = JSON.stringify(data);
  for (const secret of ["manage_hash", "token_hash", "refresh_token_enc", "Amy", bob.token]) assert.ok(!text.includes(secret), secret + " stays out");
});

test("deleting an account asks first, cancels upcoming bookings and tells guests, removes everything, and holds the handle", async () => {
  env.RESEND_API_KEY = "re_test"; env.EMAIL_FROM = "Booking <hi@example.com>";
  const bob = await busyOwner("u_bob", "Bob Ray");
  const amy = await busyOwner("u_amy", "Amy");

  const asked = await bob.mcp("delete_account");
  assert.match(asked.out.status, /^Not done yet/);
  assert.equal(asked.out.upcoming_bookings_cancelled, 1);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM users WHERE id = ?").get(bob.id).n, 1);

  const done = await bob.mcp("delete_account", { confirm: true });
  assert.equal(done.out.deleted, true);
  assert.equal(done.out.cancelled_bookings, 1);
  for (const t of ["users", "event_types", "bookings", "availability", "date_overrides", "sessions", "mcp_tokens", "old_handles"]) {
    const col = t === "users" ? "id" : "user_id";
    assert.equal(env.DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${col} = ?`).get(bob.id).n, 0, t + " is empty");
  }
  const mail = env.DB.raw.prepare("SELECT to_addr, mail FROM emails WHERE booking_id = ? AND id LIKE 'cancelled:%'").all(bob.booking);
  assert.deepEqual(mail.map((m: any) => m.to_addr), ["guest@example.com"], "the guest is told, and the closed account gets no mail");
  assert.match(mail[0].mail, /closed their booking account/);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM emails WHERE booking_id = ?").get(bob.booking).n, 1, "older mail about the booking is gone");
  const amyMail = env.DB.raw.prepare("SELECT COUNT(*) AS n FROM emails WHERE booking_id = ?").get(amy.booking).n;
  assert.ok(amyMail > 0);
  // The request's own send attempt failed (no mail server here); make the row due again.
  await new Promise((r) => setTimeout(r, 20));
  env.DB.raw.prepare("UPDATE emails SET status = 'pending', next_at = 0 WHERE booking_id = ?").run(bob.booking);
  const sent: string[] = [];
  await flush(env, async (m) => { sent.push(m.to); });
  assert.ok(sent.includes("guest@example.com"), "the cancellation still goes out");
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM emails WHERE booking_id = ?").get(bob.booking).n, 0, "and leaves no copy once sent");
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM emails WHERE booking_id = ?").get(amy.booking).n, amyMail, "other owners keep their mail");

  assert.equal((await bob.b.call("GET", "/dashboard")).status, 303, "the session is gone");
  assert.equal((await browser().call("POST", "/mcp", { json: { jsonrpc: "2.0", id: 1, method: "ping" }, bearer: bob.token })).status, 401, "the token is gone");
  assert.equal((await browser().call("GET", "/" + bob.handle)).status, 404);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM bookings WHERE user_id = ?").get(amy.id).n, 1, "other owners keep theirs");

  const taken = await amy.act("update_profile", { handle: bob.handle });
  assert.match(taken.error, /taken/);
  const again = await owner("u_new", "Bob Ray");
  assert.notEqual(again.handle, bob.handle, "a new owner isn't given the held handle");
  env.DB.raw.prepare("UPDATE held_handles SET until = 0").run();
  assert.ok((await amy.act("update_profile", { handle: bob.handle })).result, "after the hold the handle is free");
});

test("a new owner gets a working link in one step, can finish with or without the calendar, and isn't asked again", async () => {
  const amy = await owner("u_amy", "Amy");
  const bob = await owner("u_bob", "Bob");
  assert.equal((await bob.act("get_profile")).result.setup_step, 0, "new owners start setup");

  const taken = await bob.act("quick_start", { handle: amy.handle });
  assert.match(taken.error, /taken/);
  assert.equal((await bob.act("list_event_types")).result.length, 0, "nothing changes when the handle is taken");

  const made = (await bob.act("quick_start", { handle: "bob-books", timezone: "Asia/Kolkata" })).result;
  assert.equal(made.link, ORIGIN + "/bob-books/30min");
  assert.equal((await browser().call("GET", "/bob-books/30min")).status, 200, "the link works straight away");
  const hours = (await bob.act("get_availability")).result;
  assert.equal(hours.timezone, "Asia/Kolkata");
  assert.deepEqual(hours.windows.map((w: any) => [w.weekday, w.startMin, w.endMin]), [1, 2, 3, 4, 5].map((d) => [d, 540, 1020]));
  assert.equal((await bob.act("get_profile")).result.setup_step, 1, "a reload comes back to the calendar step");
  assert.match((await bob.act("quick_start")).error, /already made/);

  await bob.act("finish_setup");
  assert.equal((await bob.act("get_profile")).result.setup_step, 2);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM event_types WHERE user_id = ?").get(bob.id).n, 1);
});

test("an owner picks which calendars count as busy and which gets bookings, and a revoked connection asks to reconnect", async () => {
  const { seal } = await import("../calendar/google.ts");
  const G = "https://g.test";
  Object.assign(env, { GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsecret", TOKEN_KEY: "11".repeat(32),
    GOOGLE_AUTH_URL: G + "/auth", GOOGLE_TOKEN_URL: G + "/token", GOOGLE_API_URL: G, GOOGLE_REVOKE_URL: G + "/revoke" });
  const o = await busyOwner("u_cal", "Cal");
  env.DB.raw.prepare("UPDATE bookings SET status = 'cancelled' WHERE user_id = ?").run(o.id);
  env.DB.raw.prepare("INSERT INTO calendar_connections (user_id, account_email, refresh_token_enc, access_expires, created_at) VALUES (?, 'cal@example.com', ?, 0, 0)")
    .run(o.id, await seal(env, "refresh-1"));

  // A fake Google: three calendars exist, two can take events, and access can be revoked.
  const seen = new Set(["primary", "work@example.com", "readonly@example.com"]);
  const writable = new Set(["primary", "work@example.com"]);
  let revoked = false, busyAll = new Set<string>();
  let scope = "openid https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy";
  const calls: string[] = [];
  const accountFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== G) return accountFetch(input, init);
    calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
    if (url.pathname === "/token") {
      const f = new URLSearchParams(String(init!.body));
      if (f.get("grant_type") === "refresh_token") return revoked ? Response.json({ error: "invalid_grant" }, { status: 400 }) : Response.json({ access_token: "a", expires_in: 3600 });
      return Response.json({ access_token: "a2", expires_in: 3600, refresh_token: "refresh-2", scope, id_token: "x." + btoa(JSON.stringify({ email: "cal@example.com" })) + ".y" });
    }
    if (url.pathname === "/calendar/v3/freeBusy") {
      const items = JSON.parse(String(init!.body)).items as { id: string }[];
      const body = JSON.parse(String(init!.body));
      return Response.json({ calendars: Object.fromEntries(items.map(({ id }) => [id, seen.has(id)
        ? { busy: busyAll.has(id) ? [{ start: body.timeMin, end: body.timeMax }] : [] } : { errors: [{ reason: "notFound" }], busy: [] }])) });
    }
    const m = url.pathname.match(/^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/);
    if (m && init?.method === "POST" && writable.has(decodeURIComponent(m[1]))) return Response.json({ id: "ev1" });
    // Like Google, listing events works on a view-only calendar too; only accessRole tells them apart.
    if (m && seen.has(decodeURIComponent(m[1]))) return Response.json({ accessRole: writable.has(decodeURIComponent(m[1])) ? "writer" : "reader", items: [] });
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  assert.match((await o.mcp("set_calendars", { busy_calendars: ["primary", "nope@example.com"], confirm: true })).out, /can't see the calendar nope@example.com/);
  assert.match((await o.mcp("set_calendars", { new_events_calendar: "readonly@example.com", confirm: true })).out, /can't add bookings to the calendar readonly@example.com/);
  const set = await o.mcp("set_calendars", { busy_calendars: ["primary", "work@example.com"], new_events_calendar: "work@example.com", confirm: true });
  assert.deepEqual([set.out.busy_calendars, set.out.new_events_calendar], [["primary", "work@example.com"], "work@example.com"]);

  const slots = async () => browser().call("GET", `/api/slots?handle=${o.handle}&slug=chat&days=2`);
  busyAll = new Set(["work@example.com"]);
  assert.deepEqual(((await (await slots()).json()) as any).slots, [], "busy time on the second calendar blocks times");
  busyAll = new Set();
  const open = ((await (await slots()).json()) as any).slots as string[];
  assert.ok(open.length > 0);

  const booked = await browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: open[0], name: "Guest", email: "guest@example.com" } });
  const id = ((await booked.json()) as any).id;
  assert.ok(calls.includes("POST /calendar/v3/calendars/work%40example.com/events"), "the booking lands on the chosen calendar");
  await o.mcp("set_calendars", { new_events_calendar: "primary", confirm: true });
  await o.mcp("cancel_booking", { id, confirm: true });
  assert.ok(calls.includes("DELETE /calendar/v3/calendars/work%40example.com/events/ev1"), "cancelling finds the event on the calendar it was put on");

  revoked = true;
  env.DB.raw.prepare("UPDATE calendar_connections SET access_expires = 0").run();
  const down = await slots();
  assert.equal(down.status, 400);
  assert.match(((await down.json()) as any).error, /needs reconnecting/, "guests see a clear message instead of times");
  assert.equal((await o.mcp("calendar_status")).out.needs_reconnect, true);
  const before = calls.length;
  await slots();
  assert.equal(calls.length, before, "a broken connection doesn't keep asking Google");

  revoked = false;
  const connect = async () => {
    const start = await o.b.call("GET", "/oauth/google/start");
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    return (await o.b.call("GET", `/oauth/google/callback?code=c&state=${encodeURIComponent(state)}`)).text();
  };
  scope = "openid https://www.googleapis.com/auth/calendar.events";
  assert.match(await connect(), /calendar access was not allowed/, "unticking a calendar box on Google's consent screen is refused");
  assert.equal((await o.mcp("calendar_status")).out.needs_reconnect, true, "and the connection still asks to reconnect");
  scope = "openid https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy";
  await connect();
  const back = (await o.mcp("calendar_status")).out;
  assert.equal(back.needs_reconnect, false, "reconnecting fixes it");
  assert.deepEqual(back.busy_calendars, ["primary", "work@example.com"], "and keeps the chosen calendars");
  assert.ok(((await (await slots()).json()) as any).slots.length > 0);
});

test("an owner connects Zoom, and each Zoom booking gets its own meeting that moves and is deleted with it", async () => {
  const Z = "https://zoom.test";
  Object.assign(env, { ZOOM_CLIENT_ID: "zid", ZOOM_CLIENT_SECRET: "zsecret", TOKEN_KEY: "22".repeat(32), ZOOM_OAUTH_URL: Z + "/oauth", ZOOM_API_URL: Z + "/v2" });
  const o = await busyOwner("u_zoom", "Zed");
  assert.match((await o.mcp("update_event_type", { id: o.et.id, location: { kind: "zoom" } })).out, /Connect Zoom first/);

  // A fake Zoom: it hands out tokens, rotates the refresh token, and keeps meetings.
  const meetings = new Map<string, { start_time: string; duration: number; topic: string }>();
  const calls: string[] = [];
  let revoked = 0, refreshes = 0, live = "", badSecret = false;
  // When set, refresh calls wait here until two are in flight, so both start with the same token.
  let race: { waiting: number; go: () => void; gate: Promise<void> } | null = null;
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== Z) return before(input, init);
    calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
    if (url.pathname === "/oauth/token") {
      assert.equal(new Headers(init!.headers).get("authorization"), "Basic " + btoa("zid:zsecret"));
      if (badSecret) return Response.json({ reason: "Invalid client_id or client_secret", error: "invalid_client" }, { status: 401 });
      const f = new URLSearchParams(String(init!.body));
      if (f.get("grant_type") === "refresh_token") {
        if (race && ++race.waiting === 2) race.go();
        await race?.gate;
        // Zoom rotates refresh tokens: a used one is refused.
        if (f.get("refresh_token") !== live) return Response.json({ reason: "Invalid Token!", error: "invalid_grant" }, { status: 400 });
        refreshes++;
      }
      live = "zoom-refresh-token-" + refreshes;
      return Response.json({ access_token: "za" + refreshes, expires_in: f.get("grant_type") === "refresh_token" ? 3600 : 0, refresh_token: live });
    }
    if (url.pathname === "/oauth/revoke") { revoked++; return Response.json({ status: "success" }); }
    if (url.pathname === "/v2/users/me") return Response.json({ email: "zed@example.com" });
    if (url.pathname === "/v2/users/me/meetings") {
      const id = String(meetings.size + 100);
      meetings.set(id, JSON.parse(String(init!.body)));
      return Response.json({ id: Number(id), join_url: `https://zoom.test/j/${id}` }, { status: 201 });
    }
    const m = url.pathname.match(/^\/v2\/meetings\/(\d+)$/);
    if (m && meetings.has(m[1])) {
      if (init?.method === "DELETE") meetings.delete(m[1]);
      else meetings.set(m[1], JSON.parse(String(init!.body)));
      return new Response(null, { status: 204 });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  const begin = async () => {
    const to = new URL((await o.b.call("GET", "/oauth/zoom/start")).headers.get("location")!);
    assert.equal(to.origin + to.pathname, Z + "/oauth/authorize");
    return to.searchParams.get("state")!;
  };
  assert.match(await (await o.b.call("GET", `/oauth/zoom/callback?code=c&state=x${encodeURIComponent(await begin())}`)).text(), /could not be connected/, "a wrong state is refused");
  const state = await begin();
  assert.match(await (await o.b.call("GET", `/oauth/zoom/callback?code=c&state=${encodeURIComponent(state)}`)).text(), /Zoom is connected/);
  assert.deepEqual((await o.mcp("zoom_status")).out, { provider: "zoom", configured: true, connected: true, account: "zed@example.com", needs_reconnect: false });
  const sealed = env.DB.raw.prepare("SELECT refresh_token_enc FROM zoom_connections").get().refresh_token_enc;
  // A long plain token, since random ciphertext can hold any short string by chance.
  assert.ok(!sealed.includes("zoom-refresh-token"), "tokens are stored encrypted");

  await o.mcp("update_event_type", { id: o.et.id, location: { kind: "zoom" }, confirm: true });
  assert.equal((await (await browser().call("GET", `/${o.handle}/chat`)).text()).includes("Zoom"), true, "the booking page says Zoom");
  const booked = (await (await browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: o.slots[8], name: "Guest", email: "g@example.com" } })).json()) as any;
  assert.equal(booked.link, "https://zoom.test/j/100");
  assert.equal(booked.where, "Join on Zoom at https://zoom.test/j/100");
  assert.equal(meetings.get("100")!.start_time, new Date(o.slots[8]).toISOString());
  assert.equal(meetings.get("100")!.topic, `${o.et.title} with Guest`);
  assert.equal(refreshes, 1, "the first token had expired, so it was refreshed and the new refresh token kept");
  assert.ok((await o.mcp("list_bookings")).out.some((b: any) => b.where === "Zoom at https://zoom.test/j/100"));

  await o.mcp("reschedule_booking", { id: booked.id, start: o.slots[10], confirm: true });
  assert.equal(meetings.get("100")!.start_time, new Date(o.slots[10]).toISOString(), "moving the booking moves the meeting");
  await o.mcp("cancel_booking", { id: booked.id, confirm: true });
  assert.equal(meetings.has("100"), false, "cancelling deletes the meeting");

  await o.mcp("update_event_type", { id: o.et.id, seats: 2 });
  const g1 = (await (await browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: o.slots[14], name: "One", email: "one@example.com" } })).json()) as any;
  const g2 = (await (await browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: o.slots[14], name: "Two", email: "two@example.com" } })).json()) as any;
  assert.equal(g2.link, g1.link, "a group shares one Zoom meeting");
  assert.equal(meetings.size, 1);
  assert.equal([...meetings.values()][0].topic, o.et.title, "the shared meeting isn't named after one guest");
  await o.mcp("cancel_booking", { id: g1.id, confirm: true });
  assert.equal(meetings.size, 1, "the meeting stays while a guest is still coming");
  await o.mcp("cancel_booking", { id: g2.id, confirm: true });
  assert.equal(meetings.size, 0, "and goes with the last one");
  await o.mcp("update_event_type", { id: o.et.id, seats: 1 });

  const expire = () => env.DB.raw.prepare("UPDATE zoom_connections SET access_expires = 0").run();
  const book = async (i: number) => (await (await browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: o.slots[i], name: "G" + i, email: `g${i}@example.com` } })).json()) as any;
  expire();
  let go = () => {};
  race = { waiting: 0, go: () => go(), gate: new Promise<void>((res) => { go = res; }) };
  const [r1, r2] = await Promise.all([book(16), book(18)]);
  race = null;
  assert.equal(refreshes, 2, "only one of the two refreshes went through");
  assert.ok(r1.link && r2.link && r1.link !== r2.link, "both guests get a meeting when two refreshes race");
  assert.equal((await o.mcp("zoom_status")).out.needs_reconnect, false, "losing the race doesn't mark Zoom broken");

  expire();
  badSecret = true;
  assert.equal((await book(20)).where, "Zed will send you the Zoom link.", "a wrong client secret means no meeting");
  assert.equal((await o.mcp("zoom_status")).out.needs_reconnect, false, "but the owner isn't told to reconnect");
  badSecret = false;
  assert.match((await book(22)).link, /zoom\.test\/j\//, "fixing the secret brings meetings back");

  assert.match((await o.mcp("disconnect_zoom")).out.status, /confirm/, "disconnecting asks first");
  await o.act("disconnect_zoom");
  assert.equal(revoked, 1);
  assert.equal((await o.mcp("zoom_status")).out.connected, false);
  assert.equal((await o.mcp("update_event_type", { id: o.et.id, title: "Chat again" })).out.title, "Chat again", "an event type that uses Zoom can still be edited");
  const later = (await (await browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: o.slots[12], name: "Guest", email: "g@example.com" } })).json()) as any;
  assert.equal(later.where, "Zed will send you the Zoom link.", "with Zoom gone the booking still stands");
});

test("the privacy and terms pages name who runs the server only when it's set, and every guest page links to them", async () => {
  const get = async (p: string) => (await browser().call("GET", p)).text();
  const bare = await get("/privacy");
  assert.match(bare, /Limited Use requirements/);
  assert.match(bare, /run by the people who run it/);
  assert.doesNotMatch(bare, /mailto/, "no contact line when no email is set");
  Object.assign(env, { OPERATOR_NAME: "Store <Ltd>", CONTACT_EMAIL: "privacy@example.com" });
  for (const p of ["/privacy", "/terms"]) {
    const page = await get(p);
    assert.match(page, /run by Store &#60;Ltd&#62;/, "the name is escaped");
    assert.match(page, /mailto:privacy@example.com/);
  }
  const o = await busyOwner("u_legal", "Lee");
  for (const p of [`/${o.handle}`, `/${o.handle}/chat`, "/nobody-here"]) assert.match(await get(p), /href="\/privacy"/, p);
  const { checkHandle } = await import("../account/profile.ts");
  for (const h of ["privacy", "terms"]) assert.throws(() => checkHandle(h), /reserved/);
});

test("the public slots and booking calls are limited per address each minute", async (t) => {
  // The limits count by the clock's minute, so the clock stands still.
  const at = Date.now();
  t.mock.method(Date, "now", () => at);
  const o = await busyOwner("u_rate", "Rio");
  const call = (method: string, path: string, ip: string) => worker.fetch(new Request(ORIGIN + path, { method, headers: { "cf-connecting-ip": ip, "content-type": "application/json" },
    body: method === "POST" ? JSON.stringify({ handle: o.handle, slug: "chat", start: 0, name: "Guest", email: "g@example.com" }) : undefined }), env, { waitUntil() {} } as any);
  const slots = `/api/slots?handle=${o.handle}&slug=chat&days=1`;
  for (let i = 0; i < 60; i++) assert.equal((await call("GET", slots, "1.1.1.1")).status, 200);
  assert.equal((await call("GET", slots, "1.1.1.1")).status, 429, "the 61st look in a minute waits");
  assert.equal((await call("GET", slots, "2.2.2.2")).status, 200, "another address isn't held up");
  for (let i = 0; i < 10; i++) assert.equal((await call("POST", "/api/book", "3.3.3.3")).status, 400);
  assert.equal((await call("POST", "/api/book", "3.3.3.3")).status, 429, "the 11th booking try in a minute waits");
  for (let i = 0; i < 10; i++) assert.equal((await call("POST", "/api/book", `2001:db8:1:2::${i + 1}`)).status, 400);
  assert.equal((await call("POST", "/api/book", "2001:0db8:0001:00ff:ffff::9")).status, 429, "an IPv6 client is counted by its /56, not each address in it");
  assert.equal((await call("POST", "/api/book", "2001:db8:1:102::1")).status, 400, "the next /56 isn't held up");
  // A guest opening their booking link too often gets a page to read, while the page's own requests still get JSON.
  for (let i = 0; i < 30; i++) assert.equal((await call("GET", "/manage/nope", "4.4.4.4")).status, 404);
  const page = await call("GET", "/manage/nope", "4.4.4.4");
  assert.equal(page.status, 429);
  assert.match(page.headers.get("content-type")!, /text\/html/);
  assert.match(await page.text(), /<h1>Too many requests\. Wait a minute and try again\.<\/h1>\n<\/main>/);
  assert.match(((await (await call("POST", "/api/manage/nope/cancel", "4.4.4.4")).json()) as any).error, /Too many requests/);
});

test("oversized request bodies are refused before they're read, with or without a length", async () => {
  const send = (path: string, size: number, length: boolean) => {
    const bytes = new TextEncoder().encode(JSON.stringify({ pad: "x".repeat(size) }));
    const body = length ? bytes : new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } });
    const headers: Record<string, string> = { "content-type": "application/json", ...(length ? { "content-length": String(bytes.byteLength) } : {}) };
    return worker.fetch(new Request(ORIGIN + path, { method: "POST", headers, body, duplex: "half" } as RequestInit), env, { waitUntil() {} } as any);
  };
  for (const length of [true, false]) {
    for (const path of ["/api/book", "/auth/desktop"]) assert.equal((await send(path, 70_000, length)).status, 413, path);
    assert.equal((await send("/api/action", 3_600_000, length)).status, 413);
    assert.equal((await send("/api/book", 1_000, length)).status, 404, "a small one is read as usual");
    assert.equal((await send("/api/action", 70_000, length)).status, 401, "an owner's route has room for a photo");
  }
});

test("one guest address is booked or moved only so many times a day, and deleting the account doesn't reset it", async (t) => {
  // The limits count by the clock's minute, so the clock stands still.
  const at = Date.now();
  t.mock.method(Date, "now", () => at);
  const o = await busyOwner("u_spam", "Sid");
  const victim = "victim@example.com";
  const book = (handle: string, start: number, email = victim) => browser().call("POST", "/api/book", { json: { handle, slug: "chat", start, name: "V", email } });
  const first = (await (await book(o.handle, o.slots[8])).json()) as any;
  const path = new URL(first.manage_url).pathname.replace("/manage/", "/api/manage/");
  for (let i = 1; i < GUEST_BOOKINGS_PER_DAY; i++) assert.equal((await browser().call("POST", path + "/reschedule", { json: { start: o.slots[10 + i] } })).status, 200);
  const moved = await browser().call("POST", path + "/reschedule", { json: { start: o.slots[30] } });
  assert.equal(moved.status, 429, "the move that would bring fresh mails and reminders is refused");
  assert.match(((await moved.json()) as any).error, /can't be made right now/);
  const again = await book(o.handle, o.slots[32], "Victim@Example.com");
  assert.equal(again.status, 429, "a new booking for the address is refused, not made without its mail");
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM bookings WHERE guest_email = ?").get(victim).n, 1);
  assert.equal((await book(o.handle, o.slots[34], "someone@example.com")).status, 201, "other guests still book");
  assert.equal((await o.mcp("delete_account", { confirm: true })).error, false);
  const fresh = await busyOwner("u_spam2", "Sid");
  assert.equal((await book(fresh.handle, fresh.slots[8])).status, 429, "a new account starts no fresh count for the address");
});

test("one owner takes only so many bookings a day, from guests or through the agent", async (t) => {
  // The limits count by the clock's minute, so the clock stands still.
  const at = Date.now();
  t.mock.method(Date, "now", () => at);
  const o = await busyOwner("u_flood", "Flo");
  const cols = env.DB.raw.prepare("PRAGMA table_info(bookings)").all().map((c: any) => c.name);
  const copy = env.DB.raw.prepare(`INSERT INTO bookings (${cols}) SELECT ${cols.map((c: string) => c === "id" || c === "manage_hash" ? `${c} || ?` : c === "status" ? "'cancelled'" : c)} FROM bookings WHERE id = ?`);
  for (let i = 1; i < GUEST_MADE_PER_DAY; i++) copy.run(`_${i}`, `_${i}`, o.booking);
  const book = (email: string) => browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: o.slots[8], name: "G", email } });
  const r = await book("late@example.com");
  assert.equal(r.status, 429);
  assert.match(((await r.json()) as any).error, /can't take more bookings today/);
  env.DB.raw.prepare("UPDATE bookings SET made_by = 'owner' WHERE user_id = ? AND rowid IN (SELECT rowid FROM bookings WHERE user_id = ? LIMIT ?)").run(o.id, o.id, OWNER_BOOKINGS_PER_DAY);
  assert.match((await o.mcp("book", { slug: "chat", start: new Date(o.slots[8]).toISOString(), name: "G", email: "late@example.com", confirm: true })).out, /can't take more bookings today/);
  env.DB.raw.prepare("UPDATE bookings SET created_at = ? WHERE user_id = ?").run(Date.now() - 2 * 86_400_000, o.id);
  assert.equal((await book("late@example.com")).status, 201, "the next day it books again");
});

test("a guest's open times are read in three trips to the database, not one after another", async () => {
  const o = await busyOwner("u_trips", "Tia");
  // Counts waves: calls that start while others are still out join the same wave.
  let out = 0, waves = 0;
  const prepare = env.DB.prepare;
  env.DB.prepare = (sql: string) => {
    const st = prepare(sql);
    const wrap = (f: Function) => async (...a: unknown[]) => { if (out++ === 0) waves++; await Promise.resolve(); try { return await f(...a); } finally { out--; } };
    const bound = (s: any): any => ({ ...s, bind: (...a: unknown[]) => bound(s.bind(...a)), first: wrap(s.first), all: wrap(s.all), run: wrap(s.run) });
    return bound(st);
  };
  // A batch is one trip, whatever is in it.
  const batch = env.DB.batch;
  env.DB.batch = async (all: any[]) => { if (out++ === 0) waves++; await Promise.resolve(); try { return await batch(all); } finally { out--; } };
  const r = await browser().call("GET", `/api/slots?handle=${o.handle}&slug=chat&days=3`);
  assert.equal(r.status, 200);
  assert.ok(waves <= 3, `the limit and lookup, the event type, then hours, bookings, overrides and calendars together: ${waves} waves`);
});

test("a daily cap hides a full day's times and refuses one more booking that day, while the next day stays open", async () => {
  const o = await busyOwner("u_cap", "Cal");
  await o.mcp("update_event_type", { id: o.et.id, daily_cap: 2 });
  // Two days out, since busyOwner's own booking lands tomorrow late in the UTC day.
  const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const onDay = (s: number) => new Date(s).toISOString().slice(0, 10) === day;
  const list = async () => ((await (await browser().call("GET", `/api/slots?handle=${o.handle}&slug=chat&from=${day}T00:00:00Z&days=2`)).json()) as any).slots as number[];
  const book = (start: number) => browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start, name: "Guest", email: "g@example.com" } });
  const times = (await list()).filter(onDay);
  assert.equal((await book(times[0])).status, 201);
  assert.ok((await list()).some(onDay), "one booking leaves the day open");
  assert.equal((await book(times[2])).status, 201);
  const after = await list();
  assert.ok(!after.some(onDay), "the full day shows no times");
  assert.ok(after.length > 0, "the next day still does");
  const third = await book(times[4]);
  assert.equal(third.status, 400);
  assert.match(((await third.json()) as any).error, /fully booked/);
});

test("built files are cached for good, fonts and the icon for a day, and only known services can be connected", async () => {
  const cache = async (path: string) => (await browser().call("GET", path)).headers.get("cache-control");
  assert.equal(await cache("/app/assets/index-abc123.js"), "public, max-age=31536000, immutable");
  assert.equal(await cache("/app/fonts/inter-tight-latin.woff2"), "public, max-age=86400");
  assert.equal(await cache("/app/favicon.svg"), "public, max-age=86400", "the icon is served, not taken for a booking link");
  assert.equal(await cache("/app/hero.svg"), "public, max-age=86400", "the sign-in art is served, not taken for a booking link");
  for (const s of ["google", "microsoft", "zoom"]) assert.equal((await browser().call("GET", `/oauth/${s}/start`)).headers.get("location"), "/login", s + " asks to sign in first");
  for (const s of ["constructor", "__proto__", "toString", "github"]) assert.equal((await browser().call("GET", `/oauth/${s}/start`)).status, 404, s);
  const back = await browser().call("GET", "/oauth/zoom/callback?code=x&state=y");
  assert.match(await back.text(), /Zoom was not connected|Zoom could not be connected/);
  assert.match(back.headers.get("set-cookie") ?? "", /Max-Age=0/, "the state cookie is cleared");
});

test("a reminder is queued once, and later runs don't read it again", async () => {
  Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "Booking <hi@example.com>" });
  const o = await busyOwner("u_rem", "Rae");
  const soon = Date.now() + 30 * 60_000;
  env.DB.raw.prepare("UPDATE bookings SET start_utc = ?, end_utc = ?, scheduled_at = ? WHERE id = ?").run(soon, soon + 30 * 60_000, Date.now() - 2 * 86_400_000, o.booking);
  const seen: string[] = [];
  const prepare = env.DB.prepare;
  env.DB.prepare = (sql: string) => (seen.push(sql), prepare(sql));
  const run = async () => { const jobs: Promise<unknown>[] = []; await worker.scheduled({} as any, env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as any); await Promise.all(jobs); };
  await run();
  const queued = () => env.DB.raw.prepare("SELECT COUNT(*) AS n FROM emails WHERE booking_id = ? AND id LIKE 'remind1:%'").get(o.booking).n;
  assert.equal(queued(), 1, "the hour reminder is queued");
  seen.length = 0;
  await run();
  assert.equal(queued(), 1, "it isn't queued twice");
  assert.ok(!seen.some((s) => s.startsWith("SELECT * FROM bookings WHERE id")), "the second run skips it without reading the booking");
  env.DB.prepare = prepare;
  env.DB.raw.prepare("UPDATE bookings SET scheduled_at = scheduled_at + 1 WHERE id = ?").run(o.booking);
  await run();
  assert.equal(queued(), 2, "moved away and back to the same time, it's reminded again");
  const plan = env.DB.raw.prepare("EXPLAIN QUERY PLAN SELECT id FROM bookings WHERE status = 'pending' AND start_utc <= 1").all().map((r: any) => r.detail).join(" ");
  assert.match(plan, /bookings_status_time/, "the job's lookups use the index");

  // A retried reminder is dropped once the booking is moved or cancelled, and sent while it still stands.
  const sent: string[] = [];
  const retry = async () => { env.DB.raw.prepare("UPDATE emails SET status = 'pending', next_at = 0, error = NULL WHERE booking_id = ? AND id LIKE 'remind1:%'").run(o.booking); await flush(env, async (m) => { sent.push(m.subject); }); };
  const reminder = () => env.DB.raw.prepare("SELECT status, error FROM emails WHERE booking_id = ? AND id LIKE 'remind1:%' ORDER BY rowid DESC").get(o.booking);
  env.DB.raw.prepare("UPDATE bookings SET start_utc = ? WHERE id = ?").run(soon + 3_600_000, o.booking);
  await retry();
  assert.deepEqual({ ...reminder() }, { status: "failed", error: "Not sent: the booking was cancelled or moved" }, "a moved booking's old reminder isn't sent");
  env.DB.raw.prepare("UPDATE bookings SET start_utc = ?, status = 'cancelled' WHERE id = ?").run(soon, o.booking);
  await retry();
  assert.equal(reminder().status, "failed", "a cancelled booking's reminder isn't sent");
  env.DB.raw.prepare("UPDATE bookings SET status = 'confirmed' WHERE id = ?").run(o.booking);
  await retry();
  assert.equal(reminder().status, "sent", "a reminder for the booking as it stands still goes out");
  assert.equal(sent.length, 1);
});

test("a busy hour reminds every guest and sends them all in one run", async () => {
  Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "Booking <hi@example.com>" });
  const o = await busyOwner("u_rush", "Rex");
  const soon = Date.now() + 30 * 60_000;
  env.DB.raw.prepare("UPDATE bookings SET start_utc = ?, end_utc = ?, scheduled_at = ? WHERE id = ?").run(soon, soon + 30 * 60_000, Date.now() - 2 * 86_400_000, o.booking);
  // 80 more guests at the same time: more than one page of reminders and more than one batch of sends.
  const cols = env.DB.raw.prepare("PRAGMA table_info(bookings)").all().map((c: any) => c.name);
  const copy = env.DB.raw.prepare(`INSERT INTO bookings (${cols}) SELECT ${cols.map((c: string) => c === "id" || c === "manage_hash" ? `${c} || ?` : c)} FROM bookings WHERE id = ?`);
  for (let i = 0; i < 80; i++) copy.run(`_${i}`, `_${i}`, o.booking);
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
    new URL(String(input)).origin === "https://api.resend.com" ? Response.json({ id: "e" }) : before(input, init)) as typeof fetch;
  const jobs: Promise<unknown>[] = [];
  await worker.scheduled({} as any, env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as any);
  await Promise.all(jobs);
  const count = (status: string) => env.DB.raw.prepare("SELECT COUNT(*) AS n FROM emails WHERE id LIKE 'remind1:%' AND status = ?").get(status).n;
  assert.equal(count("sent"), 81, "all 81 hour reminders went out in the first run");
});

test("moving a booking back to a time it held before still tells both sides", async () => {
  Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "Booking <hi@example.com>" });
  const o = await busyOwner("u_back", "Bea");
  for (const i of [6, 7, 6]) await o.mcp("reschedule_booking", { id: o.booking, start: o.slots[i], confirm: true });
  const moved = env.DB.raw.prepare("SELECT to_addr FROM emails WHERE booking_id = ? AND id LIKE 'moved:%'").all(o.booking) as any[];
  assert.equal(moved.length, 6, "three moves, each mailed to the guest and the owner");
  const last = JSON.parse(env.DB.raw.prepare("SELECT mail FROM emails WHERE booking_id = ? AND id LIKE 'moved:%:guest' ORDER BY rowid DESC").get(o.booking).mail);
  assert.match(JSON.stringify(last), /SEQUENCE:3/, "the guest's calendar file carries the latest change");
});

test("an event type can need approval, its requests hold the time until the owner approves or declines, and unanswered ones lapse", async () => {
  const o = await busyOwner("u_appr", "Ada");
  await o.mcp("update_event_type", { id: o.et.id, requires_approval: true });
  const ask = async (i: number) => (await (await browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: o.slots[i], name: "Guest", email: "g@example.com" } })).json()) as any;
  const open = async () => ((await (await browser().call("GET", `/api/slots?handle=${o.handle}&slug=chat&days=3`)).json()) as any).slots as string[];

  const r = await ask(8);
  assert.equal(r.pending, true);
  assert.ok(!(await open()).includes(o.slots[8]), "a request holds its time");
  assert.match(await (await browser().call("GET", new URL(r.manage_url).pathname)).text(), /Waiting for Ada to confirm/);
  const token = new URL(r.manage_url).pathname.split("/")[2];
  assert.equal((await browser().call("POST", `/api/manage/${token}/reschedule`, { json: { start: o.slots[9] } })).status, 409, "a request can't be moved before it's confirmed");
  assert.deepEqual((await o.mcp("list_requests")).out.map((b: any) => b.id), [r.id]);

  assert.match((await o.mcp("approve_booking", { id: r.id })).out.status, /confirm/, "approving asks first");
  assert.equal((await o.mcp("approve_booking", { id: r.id, confirm: true })).out.status, "confirmed");
  assert.equal((await o.mcp("list_requests")).out.length, 0);
  assert.match((await o.mcp("approve_booking", { id: r.id, confirm: true })).out, /No waiting request/, "only waiting requests can be approved");

  // Once approved, only the owner can move it: a guest's new time would skip the approval.
  const moveIt = await browser().call("POST", `/api/manage/${token}/reschedule`, { json: { start: o.slots[9] } });
  assert.equal(moveIt.status, 409);
  assert.match(((await moveIt.json()) as any).error, /Ada approves each time/);
  assert.equal((await browser().call("GET", `/manage/${token}/reschedule`)).status, 303, "no page to move it either");
  const page = await (await browser().call("GET", "/manage/" + token)).text();
  assert.doesNotMatch(page, />Move</);
  assert.match(page, /cancel this booking and ask for another/);
  assert.equal((await o.mcp("reschedule_booking", { id: r.id, start: o.slots[9], confirm: true })).out.status, "confirmed", "the owner still can");

  const r2 = await ask(10);
  assert.match((await o.mcp("decline_booking", { id: r2.id })).out.status, /confirm/, "declining asks first");
  assert.equal((await o.act("decline_booking", { id: r2.id, reason: "Away" })).result.status, "declined");
  assert.ok((await open()).includes(o.slots[10]), "declining frees the time");
  assert.match(await (await browser().call("GET", new URL(r2.manage_url).pathname)).text(), /couldn't take this time/);

  const r3 = await ask(12);
  env.DB.raw.prepare("UPDATE bookings SET start_utc = ? WHERE id = ?").run(Date.now() - 1000, r3.id);
  const jobs: Promise<unknown>[] = [];
  await worker.scheduled({} as any, env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as any);
  await Promise.all(jobs);
  const row = env.DB.raw.prepare("SELECT status, cancel_reason FROM bookings WHERE id = ?").get(r3.id);
  assert.deepEqual({ ...row }, { status: "declined", cancel_reason: "It wasn't confirmed in time." }, "a request nobody answered lapses");

  await o.mcp("update_event_type", { id: o.et.id, requires_approval: false, confirm: true });
  assert.equal((await ask(14)).pending, false, "turning approval off books straight away");
});

test("a guest email can't hold more than a few waiting bookings, the refusal reads like the rate limit, and many waiting requests don't lock the owner out", async (t) => {
  // The limits count by the clock's minute, so the clock stands still.
  const at = Date.now();
  t.mock.method(Date, "now", () => at);
  const o = await busyOwner("u_hold", "Hal");
  await o.mcp("update_event_type", { id: o.et.id, requires_approval: true });
  const ask = (i: number, email: string) => browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: o.slots[i], name: "Guest", email } });
  for (const i of [8, 10, 12]) assert.equal((await ask(i, "g@example.com")).status, 201);
  const fourth = await ask(14, "G@example.com");
  assert.equal(fourth.status, 429);
  assert.equal(((await fourth.json()) as any).error, "Too many requests. Wait a minute and try again.", "nothing says this email has bookings waiting");
  assert.equal((await ask(14, "h@example.com")).status, 201, "another guest still can");

  // Requests waiting for approval have no cap of their own across guests.
  const insert = env.DB.raw.prepare("INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, status, created_at) VALUES (?, ?, ?, ?, ?, 'X', ?, 'pending', 0)");
  const far = Date.now() + 30 * 86_400_000;
  for (let i = 0; i < 60; i++) insert.run(`bk_fill${i}`, o.et.id, o.id, far + i * 3_600_000, far + i * 3_600_000 + 1_800_000, `x${i}@example.com`);
  assert.equal((await ask(16, "new@example.com")).status, 201, "no cap across all guests");
});

test("with Turnstile set, the booking form shows the check and the server books only a guest who passed it", async () => {
  const o = await busyOwner("u_ts", "Tia");
  const checks: URLSearchParams[] = [];
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input) !== "https://challenges.cloudflare.com/turnstile/v0/siteverify") return before(input, init);
    const f = new URLSearchParams(String(init!.body));
    checks.push(f);
    return Response.json({ success: f.get("secret") === "ts-secret" && f.get("response") === "passed" });
  }) as typeof fetch;
  const book = (i: number, extra = {}) => browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: o.slots[i], name: "Guest", email: "t@example.com", ...extra } });

  // Off: no check on the page, and booking works as before.
  assert.doesNotMatch(await (await browser().call("GET", `/${o.handle}/chat`)).text(), /class="cf-turnstile"|turnstile\/v0\/api\.js/);
  assert.equal((await book(8)).status, 201);
  assert.equal(checks.length, 0);

  env.TURNSTILE_SITE_KEY = "ts-site";
  env.TURNSTILE_SECRET = "ts-secret";
  const page = await browser().call("GET", `/${o.handle}/chat`);
  assert.match(await page.text(), /<div class="cf-turnstile" data-sitekey="ts-site">/);
  assert.match(page.headers.get("content-security-policy")!, /frame-src https:\/\/challenges\.cloudflare\.com; script-src https:\/\/challenges\.cloudflare\.com/);
  for (const extra of [{}, { turnstile: "failed" }]) {
    const r = await book(10, extra);
    assert.equal(r.status, 403);
    assert.equal(((await r.json()) as any).error, "Confirm you're not a robot, then try again.");
  }
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM bookings WHERE start_utc = ?").get(o.slots[10]).n, 0, "nothing was booked");
  assert.equal((await book(10, { turnstile: "passed" })).status, 201);
  assert.equal(checks.at(-1)!.get("response"), "passed");
  assert.equal((await o.mcp("book", { slug: "chat", start: o.slots[12], name: "Ann", email: "ann@example.com", confirm: true })).error, false, "the owner's own bookings skip it");
  assert.equal(checks.length, 3);
});

test("a hidden event type stays off the public page but its link works, and a single-use link books once without showing the event's own link", async () => {
  const o = await busyOwner("u_once", "Una");
  await o.mcp("update_event_type", { id: o.et.id, hidden: true });
  assert.ok(!(await (await browser().call("GET", "/" + o.handle)).text()).includes("/chat"), "hidden from the public page");
  assert.equal((await browser().call("GET", `/${o.handle}/chat`)).status, 200, "its own link still works");

  const link = (await o.mcp("create_single_use_link", { event_type_id: o.et.id })).out;
  assert.match(link.url, /\/once\/[\w-]{32}$/, "the link is long and random");
  const path = new URL(link.url).pathname;
  const page = await (await browser().call("GET", path)).text();
  assert.ok(!page.includes(`"slug":"chat"`) && !page.includes("/chat"), "the page doesn't give away the event's own link");
  const slots = ((await (await browser().call("GET", "/api/slots?once=" + link.token + "&days=3")).json()) as any).slots;
  assert.ok(slots.length > 0);

  // Two guests at once: only one gets through.
  const try1 = (start: string, email: string) => browser().call("POST", "/api/book", { json: { once: link.token, start, name: "Guest", email } });
  const [a, b] = await Promise.all([try1(slots[1], "a@example.com"), try1(slots[2], "b@example.com")]);
  assert.deepEqual([a.status, b.status].sort(), [201, 400]);
  assert.equal((await browser().call("GET", path)).status, 410, "a used link says so");
  assert.equal((await browser().call("GET", "/api/slots?once=" + link.token)).status, 410);
  const listed = (await o.mcp("list_single_use_links")).out;
  assert.equal(listed.length, 1);
  assert.ok(listed[0].used_at && listed[0].booking_id);

  // A failed booking gives the link back.
  const again = (await o.mcp("create_single_use_link", { event_type_id: o.et.id })).out;
  const bad = await browser().call("POST", "/api/book", { json: { once: again.token, start: "2001-01-01T00:00:00Z", name: "Guest", email: "c@example.com" } });
  assert.equal(bad.status, 400);
  assert.equal((await browser().call("GET", new URL(again.url).pathname)).status, 200, "still usable after a failed try");

  assert.match((await o.mcp("revoke_single_use_link", { token: again.token })).out.status, /confirm/, "revoking asks first");
  await o.act("revoke_single_use_link", { token: again.token });
  assert.equal((await browser().call("GET", new URL(again.url).pathname)).status, 404, "a revoked link stops working");

  const other = await owner("u_other", "Otto");
  assert.match((await other.mcp("create_single_use_link", { event_type_id: o.et.id })).out, /No such event/, "only for your own event types");
  assert.match((await other.mcp("revoke_single_use_link", { token: link.token, confirm: true })).out, /No such link/);
});

test("a group event takes several guests per time, sharing one calendar event, and the last place can't be taken twice", async () => {
  const { seal } = await import("../calendar/google.ts");
  const G = "https://g.test";
  Object.assign(env, { GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsecret", TOKEN_KEY: "11".repeat(32),
    GOOGLE_AUTH_URL: G + "/auth", GOOGLE_TOKEN_URL: G + "/token", GOOGLE_API_URL: G, GOOGLE_REVOKE_URL: G + "/revoke" });
  const o = await busyOwner("u_grp", "Gia");
  env.DB.raw.prepare("UPDATE bookings SET status = 'cancelled' WHERE user_id = ?").run(o.id);
  env.DB.raw.prepare("INSERT INTO calendar_connections (user_id, account_email, refresh_token_enc, access_expires, created_at) VALUES (?, 'gia@example.com', ?, 0, 0)")
    .run(o.id, await seal(env, "refresh-1"));

  // A fake Google that keeps events, reports them as busy, and tracks each event's guests.
  const events = new Map<string, { start: string; end: string; summary: string; guests: string[] }>();
  const accountFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== G) return accountFetch(input, init);
    if (url.pathname === "/token") return Response.json({ access_token: "a", expires_in: 3600 });
    if (url.pathname === "/calendar/v3/freeBusy") {
      const busy = [...events.values()].map((e) => ({ start: e.start, end: e.end }));
      return Response.json({ calendars: { primary: { busy } } });
    }
    const m = url.pathname.match(/^\/calendar\/v3\/calendars\/primary\/events(?:\/([^/]+))?$/);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (m && init?.method === "POST") {
      const id = "ev" + (events.size + 1);
      events.set(id, { start: body.start.dateTime, end: body.end.dateTime, summary: body.summary, guests: body.attendees.map((x: any) => x.email) });
      return Response.json({ id });
    }
    if (m?.[1] && init?.method === "PATCH") { events.get(m[1])!.guests = body.attendees.map((x: any) => x.email); return Response.json({}); }
    if (m?.[1] && init?.method === "DELETE") { events.delete(m[1]); return new Response(null, { status: 204 }); }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  assert.match((await o.mcp("update_event_type", { id: o.et.id, seats: 0 })).out, /Guests per time/);
  await o.mcp("update_event_type", { id: o.et.id, title: "Workshop", seats: 3, daily_cap: 1 });
  const slots = async () => ((await (await browser().call("GET", `/api/slots?handle=${o.handle}&slug=chat&days=3`)).json()) as any);
  const first = await slots();
  const t = first.slots[6];
  assert.equal(first.places[t], 3);
  const join = (email: string, start = t) => browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start, name: email.split("@")[0], email } });

  const a = (await (await join("a@example.com")).json()) as any;
  assert.equal(events.size, 1);
  assert.equal([...events.values()][0].summary, "Workshop", "the shared event isn't named after one guest");
  const after = await slots();
  assert.equal(after.places[t], 2, "the time stays open, with a place gone, even though its event is on the calendar");
  assert.equal(after.slots.filter((s: number) => new Date(s).toISOString().slice(0, 10) === new Date(t).toISOString().slice(0, 10)).length, 1, "the daily cap counts sessions, so only this one is left that day");

  await join("b@example.com");
  assert.equal(events.size, 1, "the second guest joins the same event");
  assert.deepEqual([...events.values()][0].guests, ["a@example.com", "b@example.com"]);
  const iso = new Date(t).toISOString();
  assert.deepEqual((await o.mcp("find_slots", { slug: "chat", from: iso, days: 1 })).out[0], { start: iso, places_left: 1 });

  const [c, d] = await Promise.all([join("c@example.com"), join("d@example.com")]);
  assert.deepEqual([c.status, d.status].sort(), [201, 400], "two guests racing for the last place can't both get it");
  assert.ok(!(await slots()).slots.includes(t), "a full time disappears");
  const mine = (await o.mcp("list_bookings")).out.find((x: any) => x.id === a.id);
  assert.deepEqual(mine.group, { places: 3, guests: 3 });

  assert.match((await o.mcp("reschedule_booking", { id: a.id, start: first.slots[7], confirm: true })).out, /can't be moved/);
  assert.ok(!(await (await browser().call("GET", new URL(a.manage_url).pathname)).text()).includes("/reschedule"));
  const token = new URL(a.manage_url).pathname.split("/")[2];
  assert.equal((await browser().call("POST", `/api/manage/${token}/cancel`, { json: {} })).status, 200);
  assert.equal(events.size, 1, "the event stays for the others");
  assert.equal([...events.values()][0].guests.includes("a@example.com"), false, "and the guest who left is taken off it");
  assert.equal((await slots()).places[t], 1, "cancelling frees only that place");

  for (const b of (await o.mcp("list_bookings")).out) await o.mcp("cancel_booking", { id: b.id, confirm: true });
  assert.equal(events.size, 0, "when the last guest cancels, the event goes");
});

test("the bookings list keeps every upcoming booking, however many cancelled ones come first", async () => {
  const o = await busyOwner("u_many", "Max");
  const copy = env.DB.raw.prepare(`INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, status, created_at)
    SELECT ?, event_type_id, user_id, ?, ?, guest_name, guest_email, ?, created_at FROM bookings WHERE id = ?`);
  const soon = Date.now() + 3_600_000;
  for (let i = 0; i < 250; i++) copy.run("c" + i, soon + i, soon + i + 1, "cancelled", o.booking);
  for (let i = 0; i < 210; i++) copy.run("g" + i, soon + 1000 + i, soon + 1001 + i, "confirmed", o.booking);
  const all = (await o.mcp("list_bookings", { include_cancelled: true })).out as any[];
  assert.equal(all.filter((b) => b.status === "confirmed").length, 211, "no upcoming booking is dropped");
  assert.equal(all.filter((b) => b.status === "cancelled").length, 200, "cancelled ones stay capped");
  assert.equal((await o.mcp("list_bookings")).out.length, 211);
});

test("webhooks get signed calls for the events they picked, retry when the address fails, and never see a guest's private link", async () => {
  const { sign } = await import("../hooks/webhooks.ts");
  const H = "https://hooks.test";
  const o = await busyOwner("u_hook", "Hal");
  assert.match((await o.mcp("add_webhook", { url: "http://hooks.test/x" })).out, /must start with https/);
  for (const url of ["https://127.0.0.1/x", "https://2130706433/x", "https://10.0.0.5/x", "https://[::1]/x", "https://169.254.169.254/latest"])
    assert.match((await o.mcp("add_webhook", { url })).out, /not an IP address/, url);
  for (const url of ["https://localhost/x", "https://api.localhost./x", "https://db.internal/x", "https://printer.local/x", "https://nas.lan/x", "https://nas.home.arpa./x", "https://intranet/x"])
    assert.match((await o.mcp("add_webhook", { url })).out, /public internet/, url);
  for (const url of [ORIGIN + "/api/x", ACCOUNT + "/token"])
    assert.match((await o.mcp("add_webhook", { url })).out, /back at this service/, url);
  assert.match((await o.mcp("add_webhook", { url: H + "/x", events: ["nonsense"] })).out, /Unknown event nonsense/);
  // Guest details would leave for this address, so an agent asks first, on /mcp and on the dashboard's route alike.
  assert.match((await o.mcp("add_webhook", { url: H + "/all" })).out.status, /Not done yet/);
  const viaAction = await browser().call("POST", "/api/action", { json: { tool: "add_webhook", args: { url: H + "/all" } }, bearer: o.token });
  assert.match(((await viaAction.json()) as any).result.status, /Not done yet/, "an agent token can't skip asking through /api/action");
  assert.deepEqual((await o.mcp("list_webhooks")).out, [], "nothing was added before confirming");
  const hook = (await o.mcp("add_webhook", { url: H + "/all", confirm: true })).out;
  assert.match(hook.secret, /^whsec_/);
  const onlyCancels = (await o.mcp("add_webhook", { url: H + "/cancels", events: ["cancelled"], confirm: true })).out;
  assert.ok(!JSON.stringify((await o.mcp("list_webhooks")).out).includes(hook.secret), "the secret is shown only once");
  assert.match((await o.mcp("update_webhook", { id: onlyCancels.id, url: "https://elsewhere.test/x" })).out.status, /Not done yet/, "a new address is asked about first");
  assert.equal((await o.mcp("list_webhooks")).out.find((h: any) => h.id === onlyCancels.id).url, H + "/cancels");
  assert.deepEqual((await o.mcp("update_webhook", { id: onlyCancels.id, events: ["cancelled", "rescheduled"] })).out.events, ["rescheduled", "cancelled"], "changing only the events needs no asking");

  // A fake receiver: it fails the first call, then takes the rest, and keeps what it got.
  const got: { path: string; headers: Headers; body: string }[] = [];
  let fails = 1;
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== H) return before(input, init);
    if (fails-- > 0) return new Response("down", { status: 500 });
    got.push({ path: url.pathname, headers: new Headers(init!.headers), body: String(init!.body) });
    return new Response("ok");
  }) as typeof fetch;
  const run = async () => { const jobs: Promise<unknown>[] = []; await worker.scheduled({} as any, env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as any); await Promise.all(jobs); };

  const booked = (await (await browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: o.slots[8], name: "Guest", email: "g@example.com" } })).json()) as any;
  await run();
  let d = (await o.mcp("list_webhooks")).out.find((h: any) => h.id === hook.id).recent[0];
  assert.deepEqual([d.event, d.status, d.response_code], ["booked", "pending", 500], "a failed call waits to be tried again");
  assert.match(d.error, /answered 500/);
  assert.equal((await o.mcp("list_webhooks")).out.find((h: any) => h.id === onlyCancels.id).recent.length, 0, "a webhook only gets the events it picked");

  env.DB.raw.prepare("UPDATE webhook_deliveries SET next_at = 0").run();
  await run();
  d = (await o.mcp("list_webhooks")).out.find((h: any) => h.id === hook.id).recent[0];
  assert.deepEqual([d.status, d.attempts, d.response_code], ["sent", 2, 200], "the retry gets through");
  const call = got[0];
  const body = JSON.parse(call.body);
  assert.deepEqual([body.event, body.booking.id, body.booking.guest.email], ["booked", booked.id, "g@example.com"]);
  const ts = Number(call.headers.get("webhook-timestamp"));
  assert.equal(call.headers.get("webhook-signature"), "v1=" + await sign(hook.secret, ts, call.body), "the call is signed with the secret");
  const token = new URL(booked.manage_url).pathname.split("/")[2];
  assert.ok(!call.body.includes(token) && !call.body.includes("/manage/"), "the guest's private link isn't sent");

  await o.mcp("cancel_booking", { id: booked.id, confirm: true });
  // The cancel sends right away in the background; wait for both calls to land.
  for (let i = 0; i < 100 && got.length < 3; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(got.slice(1).map((c) => [c.path, JSON.parse(c.body).event]).sort(), [["/all", "cancelled"], ["/cancels", "cancelled"]]);

  assert.match((await o.mcp("roll_webhook_secret", { id: hook.id })).out.status, /confirm/, "a new secret asks first");
  const rolled = (await o.mcp("roll_webhook_secret", { id: hook.id, confirm: true })).out;
  assert.notEqual(rolled.secret, hook.secret);
  const other = await owner("u_hook2", "Ivy");
  assert.match((await other.mcp("remove_webhook", { id: hook.id, confirm: true })).out, /No such webhook/, "another owner can't touch it");
  assert.match((await o.mcp("remove_webhook", { id: hook.id })).out.status, /confirm/, "removing asks first");
  await o.act("remove_webhook", { id: hook.id });
  assert.deepEqual((await o.mcp("list_webhooks")).out.map((h: any) => h.id), [onlyCancels.id]);
  const exported = JSON.stringify((await o.mcp("export_data")).out);
  assert.ok(exported.includes(onlyCancels.id) && !exported.includes(onlyCancels.secret), "the export lists webhooks without their secrets");
});

test("one owner's slow webhook address doesn't hold up another owner's, and a new booking sends only its own deliveries", async () => {
  const { flushHooks, queueHooks } = await import("../hooks/webhooks.ts");
  const slow = await busyOwner("u_slow", "Sol");
  const fast = await busyOwner("u_fast", "Fay");
  const slowHook = (await slow.mcp("add_webhook", { url: "https://slow.test/x", confirm: true })).out;
  const fastHook = (await fast.mcp("add_webhook", { url: "https://fast.test/x", confirm: true })).out;
  const put = (id: string, hook: string, user: string, at: number) => env.DB.raw.prepare(`INSERT INTO webhook_deliveries (id, webhook_id, user_id, event, payload, next_at, created_at)
    VALUES (?, ?, ?, 'booked', '{}', ?, ?)`).run(id, hook, user, at, at);
  put("whd_slow", slowHook.id, slow.id, 1);
  put("whd_fast", fastHook.id, fast.id, 2);

  // The slow address doesn't answer until let go; the fast one answers at once.
  let release!: () => void;
  const hold = new Promise<void>((r) => (release = r));
  const hit: string[] = [];
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (!url.hostname.endsWith("slow.test") && !url.hostname.endsWith("fast.test")) return before(input, init);
    hit.push(url.hostname);
    if (url.hostname === "slow.test") await hold;
    return new Response("ok");
  }) as typeof fetch;
  const status = (id: string) => env.DB.raw.prepare("SELECT status FROM webhook_deliveries WHERE id = ?").get(id)?.status;

  const flushing = flushHooks(env);
  for (let i = 0; i < 100 && status("whd_fast") !== "sent"; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(status("whd_fast"), "sent", "the other owner's delivery goes while the slow address still hangs");
  release();
  assert.equal(await flushing, 2);

  // A new booking's flush leaves rows it didn't queue to the cron.
  put("whd_waiting", slowHook.id, slow.id, 3);
  const jobs: Promise<unknown>[] = [];
  await queueHooks({ ...env, waitUntil: (p: Promise<unknown>) => jobs.push(p) }, "cancelled", fast.booking);
  await Promise.all(jobs);
  assert.equal(status("whd_waiting"), "pending", "another owner's due row isn't claimed by this request");
  assert.deepEqual(hit.slice(2), ["fast.test"]);
  globalThis.fetch = before;
});

test("only the public booking pages can be framed, and only when asked for the embed version", async () => {
  const o = await busyOwner("u_embed", "Eve");
  const fa = (r: Response) => /frame-ancestors ([^;]+)/.exec(r.headers.get("content-security-policy") ?? "")?.[1];
  const get = (path: string) => browser().call("GET", path);

  for (const path of [`/${o.handle}`, `/${o.handle}/chat`]) {
    assert.equal(fa(await get(path)), "'none'", path + " stays unframeable by default");
    const framed = await get(path + "?embed=1");
    assert.equal(framed.status, 200);
    assert.equal(fa(framed), "*", path + " can be framed when embedded");
    const page = await framed.text();
    assert.match(page, /<base target="_blank">/, "links that leave the page open outside the frame");
    assert.match(page, /booking-embed:height/, "the page tells the site its height");
    assert.match(page, /nav\.legal \{ position: static !important; background: var\(--background\)/, "legal links keep their contrast on any host page");
    assert.match(page, /<nav class="legal"/, "the links carry the name that styles them, in any language");
  }
  // Everything else keeps refusing frames, even when asked.
  const link = (await o.mcp("create_single_use_link", { event_type_id: o.et.id })).out;
  for (const path of ["/dashboard?embed=1", "/login?embed=1", new URL(link.url).pathname + "?embed=1", "/privacy?embed=1"]) {
    const r = await o.b.call("GET", path);
    if (r.status < 300) assert.equal(fa(r), "'none'", path + " can't be framed");
  }

  assert.match(await (await get(`/${o.handle}/chat?embed=1`)).text(), /\.book \{ min-height: 0/, "nothing grows with the frame's own height");
  assert.match(await (await get(`/${o.handle}?embed=1`)).text(), /\.home \{ padding: 20px; background: var\(--background\)[\s\S]*<main class="home">/, "the framed profile has its own background");

  const code = (await o.mcp("get_embed_code", { event_type_id: o.et.id })).out;
  assert.equal(code.path, `/${o.handle}/chat`);
  assert.match(code.inline, new RegExp(`data-booking-inline="/${o.handle}/chat"`));
  assert.match(code.button, /src="https?:\/\/[^"]+\/embed\.js" data-button=/);
  assert.equal((await o.mcp("get_embed_code")).out.path, `/${o.handle}`);
  assert.match((await (await owner("u_embed2", "Fay")).mcp("get_embed_code", { event_type_id: o.et.id })).out, /No such event type/);

  const js = await get("/embed.js");
  assert.equal(js.status, 200);
  assert.match(js.headers.get("content-type")!, /javascript/);
  const script = await js.text();
  assert.doesNotThrow(() => new Function(script), "the script parses");
  assert.match(script, /bookingInline/);
  assert.match(script, /e\.origin !== origin/, "it only listens to its own pages");
  assert.match(script, /dialog\.setAttribute\("aria-label", "Book a time"\)/, "the popup has a name");
});

test("a CalDAV calendar blocks busy times and holds bookings as they're made, moved and cancelled", async () => {
  Object.assign(env, { TOKEN_KEY: "ab".repeat(32), RESEND_API_KEY: "re_test", EMAIL_FROM: "Booking <hi@example.com>" });
  const o = await busyOwner("u_dav", "Dee");
  const DAV = "https://dav.test", AUTH = "Basic " + btoa("dee@example.com:app-pass-1");
  const day = Math.floor(o.slots[0] / 86_400_000) * 86_400_000 + 86_400_000; // tomorrow, UTC
  const t = (h: number, m = 0) => day + h * 3_600_000 + m * 60_000;
  const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const vevent = (lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", ...lines, "BEGIN:VALARM", "TRIGGER:-PT5M", "END:VALARM", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  // What's on the owner's work calendar: a busy hour at 10:00, a free (transparent) hour at 12:00, and a 45 minute call at 14:00 given as a duration.
  const files = new Map<string, string>([
    ["/cal/dee/work/busy.ics", vevent(["UID:a", `DTSTART:${stamp(t(10))}`, `DTEND:${stamp(t(11))}`, "SUMMARY:Dentist"])],
    ["/cal/dee/work/free.ics", vevent(["UID:b", `DTSTART:${stamp(t(12))}`, `DTEND:${stamp(t(13))}`, "TRANSP:TRANSPARENT"])],
    ["/cal/dee/work/call.ics", vevent(["UID:c", `DTSTART:${stamp(t(14))}`, "DURATION:PT45M"])],
  ]);
  let mode: "ok" | "down" | "revoked" | "repeats" | "odd repeat" = "ok";
  const ms = (xml: string) => new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">${xml}</d:multistatus>`, { status: 207 });
  const before = globalThis.fetch;
  const asked: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== DAV) return before(input, init);
    asked.push(url.pathname);
    const h = new Headers(init?.headers), m = init?.method ?? "GET";
    if (h.get("authorization") !== AUTH || mode === "revoked") return new Response("no", { status: 401 });
    if (m === "PROPFIND" && url.pathname === "/") return ms(`<d:response><d:href>/</d:href><d:propstat><d:prop><d:current-user-principal><d:href>/principals/dee/</d:href></d:current-user-principal></d:prop></d:propstat></d:response>`);
    if (m === "PROPFIND" && url.pathname === "/principals/dee/") return ms(`<d:response><d:href>/principals/dee/</d:href><d:propstat><d:prop><cal:calendar-home-set><d:href>/cal/dee/</d:href></cal:calendar-home-set></d:prop></d:propstat></d:response>`);
    if (m === "PROPFIND" && url.pathname === "/cal/dee/") return ms([
      `<d:response><d:href>/cal/dee/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>`,
      `<d:response><d:href>/cal/dee/work/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><cal:calendar/></d:resourcetype><d:displayname>Work &amp; life</d:displayname><cal:supported-calendar-component-set><cal:comp name="VEVENT"/></cal:supported-calendar-component-set><d:current-user-privilege-set><d:privilege><d:read/></d:privilege><d:privilege><d:write/></d:privilege></d:current-user-privilege-set></d:prop></d:propstat></d:response>`,
      `<d:response><d:href>/cal/dee/holidays/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><cal:calendar/></d:resourcetype><d:displayname>Holidays</d:displayname><d:current-user-privilege-set><d:privilege><d:read/></d:privilege></d:current-user-privilege-set></d:prop></d:propstat></d:response>`,
      `<d:response><d:href>/cal/dee/tasks/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><cal:calendar/></d:resourcetype><d:displayname>Tasks</d:displayname><cal:supported-calendar-component-set><cal:comp name="VTODO"/></cal:supported-calendar-component-set></d:prop></d:propstat></d:response>`,
    ].join(""));
    if (m === "REPORT") {
      if (mode === "down") return new Response("oops", { status: 500 });
      assert.match(String(init!.body), /<c:expand start="\d{8}T\d{6}Z"/, "repeats are asked for expanded");
      const mine = [...files].filter(([k]) => k.startsWith(url.pathname));
      if (mode === "repeats") mine.push(["/r.ics", vevent(["UID:r", `DTSTART:${stamp(t(9) - 7 * 86_400_000)}`, `DTEND:${stamp(t(9, 30) - 7 * 86_400_000)}`, "RRULE:FREQ=DAILY"])]);
      if (mode === "odd repeat") mine.push(["/r.ics", vevent(["UID:r", `DTSTART:${stamp(t(9) + 5 * 86_400_000)}`, `DTEND:${stamp(t(9, 30) + 5 * 86_400_000)}`, "RRULE:FREQ=MONTHLY;BYSETPOS=-1;BYDAY=MO,TU"])]);
      const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      return ms(mine.map(([k, v]) => `<d:response><d:href>${k}</d:href><d:propstat><d:prop><cal:calendar-data>${esc(v)}</cal:calendar-data></d:prop></d:propstat></d:response>`).join(""));
    }
    if (m === "PUT") {
      if (h.get("if-none-match") === "*" && files.has(url.pathname)) return new Response("", { status: 412 });
      files.set(url.pathname, String(init!.body));
      return new Response("", { status: 201 });
    }
    if (m === "GET") return files.has(url.pathname) ? new Response(files.get(url.pathname), { headers: { etag: '"1"' } }) : new Response("", { status: 404 });
    if (m === "DELETE") return new Response("", { status: files.delete(url.pathname) ? 204 : 404 });
    return new Response("", { status: 405 });
  }) as typeof fetch;

  assert.match((await o.dav({ server_url: "http://dav.test", username: "dee@example.com", password: "app-pass-1" })).out, /must start with https/);
  assert.match((await o.dav({ server_url: DAV, username: "dee@example.com", password: "wrong" })).out, /didn't accept/);
  assert.deepEqual(asked, ["/"], "a turned-down password isn't tried again at the server's other address");
  const st = (await o.dav({ server_url: DAV, username: "dee@example.com", password: "app-pass-1" })).out;
  assert.deepEqual(st.calendars.map((c: any) => [c.name, c.writable]), [["Work & life", true], ["Holidays", false]], "finds event calendars and which can be edited");
  assert.equal(st.new_events_calendar, DAV + "/cal/dee/work/");
  assert.equal(st.busy_calendars.length, 2);
  const stored = env.DB.raw.prepare("SELECT password_enc FROM caldav_connections").get().password_enc;
  assert.ok(!stored.includes("app-pass-1"), "the app password is stored encrypted");
  assert.match((await o.mcp("set_caldav_calendars", { new_events_calendar: "Holidays", confirm: true })).out, /can't add events to Holidays/);

  const open = async () => ((await o.mcp("find_slots", { slug: "chat", from: new Date(day).toISOString(), days: 1 })).out as any[]).map((s) => typeof s === "string" ? Date.parse(s) : Date.parse(s.start));
  let times = await open();
  assert.ok(!times.includes(t(10)) && !times.includes(t(10, 30)), "a busy event blocks its time");
  assert.ok(times.includes(t(12)), "a free event doesn't");
  assert.ok(!times.includes(t(14, 30)) && times.includes(t(15)), "an event given as a duration blocks just that long");

  const booked = (await o.mcp("book", { slug: "chat", start: new Date(t(16)).toISOString(), name: "Gus", email: "gus@example.com", confirm: true })).out;
  const ref = env.DB.raw.prepare("SELECT calendar_event_id AS c FROM bookings WHERE id = ?").get(booked.id).c as string;
  assert.ok(ref.startsWith("caldav:" + DAV + "/cal/dee/work/"), "the booking is on the work calendar");
  const path = new URL(ref.slice(7)).pathname;
  assert.match(files.get(path)!, new RegExp(`DTSTART:${stamp(t(16))}[\\s\\S]*SUMMARY:Chat with Gus`));
  assert.ok(!(await open()).includes(t(16)));
  const guestMail = (id: string) => env.DB.raw.prepare("SELECT mail FROM emails WHERE booking_id = ? AND to_addr = ?").get(id, "gus@example.com").mail as string;
  assert.match(guestMail(booked.id), /BEGIN:VCALENDAR/, "a CalDAV event doesn't invite the guest, so the email carries the calendar file");

  await o.mcp("reschedule_booking", { id: booked.id, start: new Date(t(17)).toISOString(), confirm: true });
  assert.match(files.get(path)!, new RegExp(`DTSTART:${stamp(t(17))}\\r\\nDTEND:${stamp(t(17, 30))}`), "moving the booking moves the event");
  assert.match(files.get(path)!, /SEQUENCE:1/);
  await o.mcp("cancel_booking", { id: booked.id, confirm: true });
  assert.ok(!files.has(path), "cancelling removes the event");

  // Reconnected to another server: cancelling an older booking leaves the old server alone, so it never sees the new login.
  const old = (await o.mcp("book", { slug: "chat", start: new Date(t(16)).toISOString(), name: "Gus", email: "gus@example.com", confirm: true })).out;
  const oldPath = new URL((env.DB.raw.prepare("SELECT calendar_event_id AS c FROM bookings WHERE id = ?").get(old.id).c as string).slice(7)).pathname;
  const cals = env.DB.raw.prepare("SELECT calendars FROM caldav_connections").get().calendars as string;
  env.DB.raw.prepare("UPDATE caldav_connections SET calendars = ?").run(cals.replaceAll(DAV, "https://other.test"));
  const kept = files.get(oldPath);
  await o.mcp("reschedule_booking", { id: old.id, start: new Date(t(17)).toISOString(), confirm: true });
  await o.mcp("cancel_booking", { id: old.id, confirm: true });
  assert.equal(files.get(oldPath), kept, "the old server's event isn't moved or removed");
  env.DB.raw.prepare("UPDATE caldav_connections SET calendars = ?").run(cals);

  mode = "repeats";
  // A server that sent a daily repeat from last week without expanding it: the engine expands it, so today's 9:00 is busy.
  const expanded = (await o.mcp("find_slots", { slug: "chat", from: new Date(day).toISOString(), days: 1 })).out as string[];
  assert.ok(!expanded.includes(new Date(t(9)).toISOString()) && expanded.includes(new Date(t(9, 30)).toISOString()), "an unexpanded repeat is expanded");
  mode = "odd repeat";
  // An invite with a repeat that can't be read exactly holds its time from its start in five days on, not every time, and the owner is told where it is.
  times = await open();
  assert.ok(!times.includes(t(10)) && times.includes(t(12)) && times.includes(t(15)), "the odd repeat doesn't take today's times away");
  assert.deepEqual((await o.mcp("caldav_status")).out.unreadable_events_in, ["Work & life", "Holidays"]);
  mode = "ok";
  await open();
  assert.deepEqual((await o.mcp("caldav_status")).out.unreadable_events_in, [], "cleared once the calendar reads cleanly");
  mode = "down";
  assert.match((await o.mcp("find_slots", { slug: "chat", from: new Date(day).toISOString(), days: 1 })).out, /could not be checked/, "no times when the calendar can't be checked");
  mode = "revoked";
  assert.match((await o.mcp("find_slots", { slug: "chat", from: new Date(day).toISOString(), days: 1 })).out, /needs reconnecting/);
  assert.equal((await o.mcp("caldav_status")).out.needs_reconnect, true);
  mode = "ok";

  assert.match((await o.mcp("disconnect_caldav")).out.status, /confirm/, "disconnecting asks first");
  assert.ok(!JSON.stringify((await o.mcp("export_data")).out).includes("app-pass-1"), "the export leaves the password out");
  await o.mcp("disconnect_caldav", { confirm: true });
  assert.equal((await o.mcp("caldav_status")).out.connected, false);
  assert.ok((await open()).includes(t(10)), "once disconnected, its busy times no longer block");
});

test("an owner connects Outlook: busy times block, bookings invite the guest with a Teams link, and an expired connection asks to reconnect", async () => {
  const M = "https://ms.test";
  Object.assign(env, { MICROSOFT_CLIENT_ID: "mid", MICROSOFT_CLIENT_SECRET: "msecret", TOKEN_KEY: "33".repeat(32),
    MICROSOFT_AUTH_URL: M + "/authorize", MICROSOFT_TOKEN_URL: M + "/token", MICROSOFT_API_URL: M + "/v1.0", RESEND_API_KEY: "re_test", EMAIL_FROM: "Booking <hi@example.com>" });
  const o = await busyOwner("u_ms", "Mo");
  // Without a Microsoft app the dashboard hides Teams, so the status must say it isn't configured.
  const { MICROSOFT_CLIENT_ID } = env;
  delete (env as Partial<typeof env>).MICROSOFT_CLIENT_ID;
  assert.deepEqual((await o.mcp("outlook_status")).out, { provider: "outlook", configured: false, connected: false });
  env.MICROSOFT_CLIENT_ID = MICROSOFT_CLIENT_ID;
  env.DB.raw.prepare("UPDATE bookings SET status = 'cancelled' WHERE user_id = ?").run(o.id);
  assert.match((await o.mcp("update_event_type", { id: o.et.id, location: { kind: "teams" } })).out, /Connect an Outlook/);

  // A stand-in Microsoft: a default calendar that allows Teams, a shared one that can't be edited, and events that can be read and changed.
  const cals = [
    { id: "AAMk-main=", name: "Calendar", canEdit: true, isDefaultCalendar: true, allowedOnlineMeetingProviders: ["teamsForBusiness"] },
    { id: "AAMk-team=", name: "Team rota", canEdit: false, isDefaultCalendar: false, allowedOnlineMeetingProviders: [] },
  ];
  const day = Math.floor(Date.now() / 86_400_000) * 86_400_000 + 2 * 86_400_000;
  const t = (h: number, m = 0) => day + h * 3_600_000 + m * 60_000;
  const at = (ms: number) => new Date(ms).toISOString().slice(0, 19) + ".0000000";
  const busy: Record<string, any[]> = {
    "AAMk-main=": [
      { start: { dateTime: at(t(9)) }, end: { dateTime: at(t(10)) }, showAs: "busy" },
      { start: { dateTime: at(t(11)) }, end: { dateTime: at(t(12)) }, showAs: "free" },
      { start: { dateTime: at(t(13)) }, end: { dateTime: at(t(14)) }, showAs: "busy", isCancelled: true },
    ],
    "AAMk-team=": [{ start: { dateTime: at(t(15)) }, end: { dateTime: at(t(15, 30)) }, showAs: "tentative" }],
  };
  const events = new Map<string, any>();
  let expired = false, down = false;
  const calls: string[] = [];
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== M) return before(input, init);
    const m = init?.method ?? "GET";
    calls.push(`${m} ${url.pathname}`);
    if (url.pathname === "/token") {
      const f = new URLSearchParams(String(init!.body));
      assert.match(f.get("scope")!, /offline_access/);
      if (f.get("grant_type") === "refresh_token") return expired ? Response.json({ error: "invalid_grant" }, { status: 400 }) : Response.json({ access_token: "a", expires_in: 3600, refresh_token: "r-next" });
      return Response.json({ access_token: "a1", expires_in: 3600, refresh_token: "outlook-refresh-token-1", id_token: "x." + btoa(JSON.stringify({ preferred_username: "mo@contoso.example" })) + ".y" });
    }
    assert.match(new Headers(init?.headers).get("authorization")!, /^Bearer a1?$/);
    if (url.pathname === "/v1.0/me/calendars") return Response.json({ value: cals });
    const view = url.pathname.match(/^\/v1\.0\/me\/calendars\/([^/]+)\/calendarView$/);
    if (view) {
      if (down) return new Response("oops", { status: 503 });
      assert.equal(new Headers(init?.headers).get("prefer"), 'outlook.timezone="UTC"');
      const list = busy[decodeURIComponent(view[1])] ?? [];
      // Two pages, to check the next link is followed.
      return url.searchParams.get("page") ? Response.json({ value: list.slice(1) }) : Response.json({ value: list.slice(0, 1), "@odata.nextLink": `${M}/v1.0${url.pathname.slice(5)}?page=2` });
    }
    const add = url.pathname.match(/^\/v1\.0\/me\/calendars\/([^/]+)\/events$/);
    if (add && m === "POST") {
      const ev = { id: "ev-" + (events.size + 1), calendar: decodeURIComponent(add[1]), ...JSON.parse(String(init!.body)) };
      if (ev.isOnlineMeeting) ev.onlineMeeting = { joinUrl: "https://teams.microsoft.com/l/meetup-join/abc" };
      events.set(ev.id, ev);
      return Response.json(ev, { status: 201 });
    }
    const one = url.pathname.match(/^\/v1\.0\/me\/events\/([^/]+)$/);
    if (one && events.has(one[1])) {
      if (m === "PATCH") Object.assign(events.get(one[1]), JSON.parse(String(init!.body)));
      if (m === "DELETE") events.delete(one[1]);
      return m === "DELETE" ? new Response(null, { status: 204 }) : Response.json(events.get(one[1]));
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  assert.match(await (await o.b.call("GET", `/oauth/microsoft/callback?code=c&state=wrong`)).text(), /could not be connected/, "a forged callback is refused");
  const start = await o.b.call("GET", "/oauth/microsoft/start");
  const to = new URL(start.headers.get("location")!);
  assert.equal(to.origin + to.pathname, M + "/authorize");
  assert.equal(to.searchParams.get("redirect_uri"), ORIGIN + "/oauth/microsoft/callback");
  const state = to.searchParams.get("state")!;
  await o.b.call("GET", `/oauth/microsoft/callback?code=c&state=${encodeURIComponent(state)}`);
  let st = (await o.mcp("outlook_status")).out;
  assert.deepEqual([st.connected, st.account, st.busy_calendars, st.new_events_calendar, st.teams_ready], [true, "mo@contoso.example", ["AAMk-main="], "AAMk-main=", true]);
  const stored = env.DB.raw.prepare("SELECT refresh_token_enc FROM outlook_connections").get().refresh_token_enc;
  assert.ok(!stored.includes("outlook-refresh-token"), "tokens are stored encrypted");

  assert.match((await o.mcp("set_outlook_calendars", { new_events_calendar: "Team rota", confirm: true })).out, /can't add events to Team rota/);
  st = (await o.mcp("set_outlook_calendars", { busy_calendars: ["Calendar", "Team rota"], confirm: true })).out;
  assert.deepEqual(st.busy_calendars, ["AAMk-main=", "AAMk-team="]);

  const open = async () => ((await (await browser().call("GET", `/api/slots?handle=${o.handle}&slug=chat&from=${new Date(day).toISOString()}&days=1`)).json()) as any);
  const times = (await open()).slots as number[];
  assert.ok(!times.includes(t(9)) && !times.includes(t(9, 30)), "a busy event blocks its time");
  assert.ok(times.includes(t(11)), "a free event doesn't");
  assert.ok(times.includes(t(13)), "nor does a cancelled one");
  assert.ok(!times.includes(t(15)), "a tentative event on the second page of the second calendar does");

  await o.mcp("update_event_type", { id: o.et.id, location: { kind: "teams" }, confirm: true });
  const booked = await browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: new Date(t(16)).toISOString(), name: "Gia", email: "gia@example.com" } });
  const res = (await booked.json()) as any;
  assert.equal(res.link, "https://teams.microsoft.com/l/meetup-join/abc", "the guest gets the Teams link");
  const ev = events.get("ev-1");
  assert.deepEqual([ev.calendar, ev.subject, ev.attendees[0].emailAddress.address, ev.onlineMeetingProvider, ev.start],
    ["AAMk-main=", "Chat with Gia", "gia@example.com", "teamsForBusiness", { dateTime: new Date(t(16)).toISOString().slice(0, 19), timeZone: "UTC" }]);

  const mail = env.DB.raw.prepare("SELECT mail FROM emails WHERE booking_id = ? AND to_addr = ?").get(res.id, "gia@example.com").mail as string;
  assert.ok(!mail.includes("BEGIN:VCALENDAR"), "Microsoft sends the invite, so the email doesn't send a second one");
  assert.match(mail, /teams\.microsoft\.com/, "and it has the Teams link");
  await o.mcp("reschedule_booking", { id: res.id, start: new Date(t(17)).toISOString(), confirm: true });
  assert.equal(events.get("ev-1").start.dateTime, new Date(t(17)).toISOString().slice(0, 19), "moving the booking moves the event");
  await o.mcp("cancel_booking", { id: res.id, confirm: true });
  assert.ok(!events.has("ev-1"), "cancelling removes the event, and Microsoft tells the guest");

  down = true;
  assert.match((await open()).error, /could not be checked/, "no times when Outlook can't be checked");
  down = false;
  expired = true;
  env.DB.raw.prepare("UPDATE outlook_connections SET access_expires = 0").run();
  assert.match((await open()).error, /needs reconnecting/, "guests see a clear message instead of times");
  assert.equal((await o.mcp("outlook_status")).out.needs_reconnect, true);
  const n = calls.length;
  await open();
  assert.equal(calls.length, n, "a broken connection doesn't keep asking Microsoft");

  expired = false;
  const again = new URL((await o.b.call("GET", "/oauth/microsoft/start")).headers.get("location")!).searchParams.get("state")!;
  await o.b.call("GET", `/oauth/microsoft/callback?code=c&state=${encodeURIComponent(again)}`);
  st = (await o.mcp("outlook_status")).out;
  assert.equal(st.needs_reconnect, false, "reconnecting fixes it");
  assert.deepEqual(st.busy_calendars, ["AAMk-main=", "AAMk-team="], "and keeps the chosen calendars");

  assert.match((await o.mcp("disconnect_outlook")).out.status, /confirm/, "disconnecting asks first");
  assert.ok(!JSON.stringify((await o.mcp("export_data")).out).includes("r-"), "the export leaves the tokens out");
  await o.mcp("disconnect_outlook", { confirm: true });
  assert.equal((await o.mcp("outlook_status")).out.connected, false);
});

test("plans come from the account service, stop only the next new thing, and never touch bookings already made", async () => {
  entitlement = () => Response.json({ plan: { id: "test", name: "Test" }, limits: { event_types: 1, bookings_per_month: 2, calendars: 0, unknown_meter: 1 }, upgrade_url: ACCOUNT + "/plans?app=booking" });
  const o = await owner("u_plan", "Pia");
  await o.act("set_availability", { timezone: "UTC", windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 0, endMin: 1440 })) });

  // Event types: one allowed.
  const chat = (await o.act("create_event_type", { slug: "chat", title: "Chat", minutes: 30 })).result;
  assert.equal(chat.slug, "chat");
  assert.equal(entitlementCalls.at(-1)!.get("sub"), "u_plan", "the app asks about this owner, by their account id");
  const second = await o.b.call("POST", "/api/action", { json: { tool: "create_event_type", args: { slug: "more", title: "More", minutes: 30 } } });
  assert.equal(second.status, 402);
  assert.equal(((await second.json()) as any).error, "Your plan allows 1 event type. See plans in Settings to get more.");
  // A deleted event type frees its place; a hidden one keeps it.
  await o.act("delete_event_type", { id: chat.id, confirm: true });
  const again = (await o.act("create_event_type", { slug: "chat", title: "Chat", minutes: 30, hidden: true })).result;
  assert.equal((await o.b.call("POST", "/api/action", { json: { tool: "create_event_type", args: { slug: "more", title: "More", minutes: 30 } } })).status, 402, "a hidden type still counts");
  chat.id = again.id;

  // Bookings: two a month, counting one made through a single-use link and one by the owner's agent.
  const slots = ((await (await browser().call("GET", `/api/slots?handle=${o.handle}&slug=chat&days=3`)).json()) as any).slots;
  const guest = (start: string, extra = {}) => browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start, name: "Guest", email: "g@example.com", ...extra } });
  const first = await guest(slots[2]);
  assert.equal(first.status, 201);
  const manage = ((await first.json()) as any).manage_url.split("/manage/")[1];
  assert.equal((await o.mcp("book", { slug: "chat", start: slots[4], name: "Ann", email: "ann@example.com", confirm: true })).error, false);
  const full = await guest(slots[6]);
  assert.equal(full.status, 402);
  assert.equal(((await full.json()) as any).error, "Pia can't take new bookings right now. Try again later.", "guests aren't told about plans");
  assert.match((await o.mcp("book", { slug: "chat", start: slots[8], name: "Bo", email: "bo@example.com", confirm: true })).out, /allows 2 new bookings this month/);
  const once = (await o.act("create_single_use_link", { event_type_id: chat.id })).result;
  const onceToken = String(once.url).split("/").pop()!;
  assert.equal((await browser().call("POST", "/api/book", { json: { once: onceToken, start: slots[10], name: "C", email: "c@example.com" } })).status, 402);
  assert.equal(env.DB.raw.prepare("SELECT used_at FROM once_links WHERE token = ?").get(onceToken).used_at, null, "a refused booking leaves the link unused");

  // What's already booked keeps working: the guest can move and cancel.
  assert.equal((await browser().call("POST", `/api/manage/${manage}/reschedule`, { json: { start: slots[12] } })).status, 200);
  assert.equal((await browser().call("POST", `/api/manage/${manage}/cancel`, { json: {} })).status, 200);
  assert.equal((await guest(slots[14])).status, 201, "a booking the guest cancelled frees its place");
  // Declined and guest-cancelled bookings don't count either.
  const insert = env.DB.raw.prepare("INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, status, cancelled_by, created_at) VALUES (?, ?, ?, ?, ?, 'X', 'x@example.com', ?, ?, ?)");
  for (const [i, status, by] of [[3, "declined", "owner"], [4, "cancelled", "guest"]] as const) insert.run(`bk_free${i}`, chat.id, o.id, Date.now() + (40 + i) * 86_400_000, Date.now() + (40 + i) * 86_400_000 + 1_800_000, status, by, Date.now());

  // Calendars: none on this plan.
  assert.match((await o.dav({ server_url: "https://dav.test", username: "u", password: "p" })).out, /^Your plan doesn't include connected calendar accounts\. See plans in Settings to get more\.$/);

  // The plan report, for Settings and agents. The unknown meter is ignored.
  env.DB.raw.prepare("UPDATE users SET plan_at = 0 WHERE id = ?").run(o.id);
  entitlement = () => Response.json({ plan: { id: "test", name: "Test" }, limits: { event_types: 1, bookings_per_month: 2, calendars: 0 }, upgrade_url: ACCOUNT + "/plans?app=booking" });
  const report = (await o.act("get_plan")).result;
  assert.equal(report.plan, "Test");
  assert.equal(report.upgrade_url, ACCOUNT + "/billing/checkout?app=booking");
  assert.deepEqual(report.meters.map((m: any) => [m.meter, m.used, m.limit]), [["event_types", 1, 1], ["bookings_per_month", 2, 2], ["calendars", 0, 0], ["workflows", 0, null], ["routing_forms", 0, null]]);

  // The answer is kept for a few minutes, and an outage keeps the last plan rather than lifting or tightening limits.
  const asked = entitlementCalls.length;
  await o.act("get_plan");
  assert.equal(entitlementCalls.length, asked, "no second call within five minutes");
  env.DB.raw.prepare("UPDATE users SET plan_at = 0 WHERE id = ?").run(o.id);
  entitlement = () => new Response("down", { status: 503 });
  assert.equal((await o.act("get_plan")).result.plan, "Test");
  const failed = entitlementCalls.length;
  assert.equal((await o.act("get_plan")).result.plan, "Test");
  assert.equal(entitlementCalls.length, failed, "a failed check waits a minute before asking again");
  env.DB.raw.prepare("UPDATE users SET plan_at = 0 WHERE id = ?").run(o.id);
  entitlement = () => Response.json({ plan: { id: "test", name: "Test" }, limits: { event_types: 1, bookings_per_month: 2, calendars: 0 }, upgrade_url: null });
  await o.act("get_plan");
  assert.equal(entitlementCalls.length, failed + 1, "and asks again once that minute is up");
});

test("waiting requests count toward the monthly bookings, so approving them can't go past the plan", async () => {
  entitlement = () => Response.json({ plan: { id: "test", name: "Test" }, limits: { bookings_per_month: 3 }, upgrade_url: null });
  const o = await busyOwner("u_plan_appr", "Pat");
  await o.mcp("update_event_type", { id: o.et.id, requires_approval: true });
  const ask = (i: number) => browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: o.slots[i], name: "Guest", email: `g${i}@example.com` } });
  const ids: string[] = [];
  for (const i of [8, 10]) {
    const r = await ask(i);
    assert.equal(r.status, 201);
    ids.push(((await r.json()) as any).id);
  }
  assert.equal((await ask(12)).status, 402, "with one booked and two waiting, the next request is refused");
  for (const id of ids) assert.equal((await o.mcp("approve_booking", { id, confirm: true })).out.status, "confirmed");
  assert.deepEqual((await o.act("get_plan")).result.meters.find((m: any) => m.meter === "bookings_per_month"), { meter: "bookings_per_month", label: "new bookings this month", used: 3, limit: 3 });
});

test("owners hear once when the month's bookings are nearly used, and once when they're full", async () => {
  const allow = (n?: number) => { entitlement = () => Response.json({ plan: { id: "test", name: "Test" }, limits: n === undefined ? {} : { bookings_per_month: n }, upgrade_url: ACCOUNT + "/plans?app=booking" }); env.DB.raw.exec("UPDATE users SET plan_at = 0"); };
  allow(5);
  const o = await owner("u_warn", "Wes");
  Object.assign(env, { RESEND_API_KEY: "k", EMAIL_FROM: "x@example.com" });
  await o.act("set_availability", { timezone: "UTC", windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 0, endMin: 1440 })) });
  await o.act("create_event_type", { slug: "chat", title: "Chat", minutes: 30 });
  const slots = ((await (await browser().call("GET", `/api/slots?handle=${o.handle}&slug=chat&days=3`)).json()) as any).slots;
  let next = 0;
  const book = async () => (await browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: slots[next += 2], name: "Guest", email: `g${next}@example.com` } })).status;
  const mails = () => env.DB.raw.prepare("SELECT id, to_addr, mail FROM emails WHERE id LIKE 'limit:%' ORDER BY created_at, id").all().map((m: any) => ({ ...JSON.parse(m.mail), id: m.id }));
  const warning = async () => (await o.act("get_plan")).result.warning;

  for (let i = 0; i < 3; i++) assert.equal(await book(), 201);
  assert.equal(await warning(), null);
  assert.equal(mails().length, 0, "three of five says nothing");
  assert.equal(await book(), 201);
  assert.equal((await warning()).level, "near");
  assert.equal(mails().length, 1);
  assert.match(mails()[0].subject, /4 of 5/);
  assert.match(mails()[0].text, /account\.test\/billing\/checkout/);
  assert.equal(await book(), 201);
  assert.equal((await warning()).level, "full");
  assert.deepEqual(mails().map((m: any) => m.id.split(":")[1]).sort(), ["full", "near"]);

  // The guest cancelling frees a place; filling it again isn't news.
  env.DB.raw.exec("UPDATE bookings SET status = 'cancelled', cancelled_by = 'guest' WHERE id = (SELECT id FROM bookings LIMIT 1)");
  assert.equal(await book(), 201);
  assert.equal(await book(), 402);
  assert.equal(mails().length, 2, "each is sent once a month");

  allow(7);
  assert.equal(await book(), 201);
  assert.equal(mails().length, 3, "a bigger plan warns again near its own limit");
  allow();
  assert.equal(await book(), 201);
  assert.equal(await warning(), null, "no limit, no warning");
  assert.equal(mails().length, 3);
});

test("a smaller plan pauses the extra event types, the owner picks which stay live, and a bigger one brings them all back", async () => {
  const allow = (n?: number) => { entitlement = () => Response.json({ plan: { id: "test", name: "Test" }, limits: n === undefined ? {} : { event_types: n }, upgrade_url: ACCOUNT + "/plans?app=booking" }); };
  allow();
  const o = await owner("u_pause", "Pau");
  const sql = (q: string, ...a: any[]) => env.DB.raw.prepare(q).run(...a);
  const change = (n?: number) => { allow(n); sql("UPDATE users SET plan_at = 0 WHERE id = ?", o.id); };
  await o.act("set_availability", { timezone: "UTC", windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 0, endMin: 1440 })) });
  const made: any[] = [];
  for (const [slug, more] of [["one", {}], ["two", { seats: 5 }], ["three", { hidden: true }]] as const) made.push((await o.act("create_event_type", { slug, title: "Type " + slug, minutes: 30, ...more })).result);
  const [one, two, three] = made;
  const open = (slug: string) => browser().call("GET", `/api/slots?handle=${o.handle}&slug=${slug}&days=3`);
  const slots = ((await (await open("two")).json()) as any).slots;
  const guest = (json: object) => browser().call("POST", "/api/book", { json: { name: "Gia", email: "gia@example.com", ...json } });
  assert.equal((await guest({ handle: o.handle, slug: "two", start: slots[4] })).status, 201, "a group with places left");
  const booked = await guest({ handle: o.handle, slug: "three", start: slots[24] });
  assert.equal(booked.status, 201);
  const manage = ((await booked.json()) as any).manage_url.split("/manage/")[1];
  const once = String((await o.act("create_single_use_link", { event_type_id: two.id })).result.url).split("/").pop()!;
  const paused = async () => (await o.act("list_event_types")).result.filter((e: any) => e.paused).map((e: any) => e.slug).sort();
  const page = async (path: string) => { const r = await browser().call("GET", path); return { status: r.status, text: await r.text() }; };
  assert.deepEqual(await paused(), [], "nothing is paused without a limit");

  change(1);
  assert.deepEqual(await paused(), ["three", "two"], "the oldest stays live");
  const meter = (await o.act("get_plan")).result.meters.find((m: any) => m.meter === "event_types");
  assert.deepEqual([meter.used, meter.limit, meter.paused], [3, 1, 2], "hidden ones count");
  const list = await page("/" + o.handle);
  assert.match(list.text, /Type one/);
  assert.doesNotMatch(list.text, /Type two/);

  // Every way to start a new booking is closed, and guests aren't told about plans.
  const WAIT = "Pau can't take new bookings right now. Try again later.";
  for (const r of [await open("two"), await browser().call("GET", `/api/slots?once=${once}&days=3`), await guest({ handle: o.handle, slug: "two", start: slots[4] }), await guest({ handle: o.handle, slug: "two", start: slots[8] }), await guest({ once, start: slots[10] })]) {
    assert.equal(r.status, 402);
    assert.equal(((await r.json()) as any).error, WAIT);
  }
  assert.equal(env.DB.raw.prepare("SELECT used_at FROM once_links WHERE token = ?").get(once).used_at, null, "the link isn't used up");
  for (const path of [`/${o.handle}/two`, `/${o.handle}/two?embed=1`, "/once/" + once]) {
    const p = await page(path);
    assert.equal(p.status, 404, path);
    assert.match(p.text, /Not taking bookings right now/);
    assert.doesNotMatch(p.text, /plan/i);
  }
  for (const [tool, args] of [["book", { slug: "two", start: slots[10], name: "Bo", email: "bo@example.com", confirm: true }], ["create_single_use_link", { event_type_id: two.id }], ["create_poll", { event_type_id: three.id, title: "When", times: [slots[10], slots[12]] }]] as const)
    assert.match((await o.mcp(tool, args)).out, /^This event type is paused on your plan\./, tool);
  assert.equal((await guest({ handle: o.handle, slug: "one", start: slots[20] })).status, 201, "the live one still books");

  // What's already booked carries on, and a paused type can be edited.
  assert.equal((await browser().call("GET", `/api/manage/${manage}/slots?days=3`)).status, 200);
  const moved = await browser().call("POST", `/api/manage/${manage}/reschedule`, { json: { start: slots[14] } });
  assert.equal(moved.status, 200, await moved.text());
  assert.equal((await browser().call("POST", `/api/manage/${manage}/cancel`, { json: {} })).status, 200);
  assert.equal((await o.act("update_event_type", { id: two.id, title: "Type 2" })).result.title, "Type 2");
  assert.deepEqual(await paused(), ["three", "two"], "editing one doesn't bring it back");

  // The owner's choice, and nobody else's.
  for (let i = 0; i < 2; i++) {
    assert.deepEqual((await o.act("update_event_type", { id: three.id, keep_live: true })).result, { id: three.id, live: true, now_paused: i ? [] : ["Type one"] });
    assert.deepEqual(await paused(), ["one", "two"]);
  }
  const both = (await o.act("update_event_type", { id: two.id, keep_live: true, title: "Second" })).result;
  assert.deepEqual([both.title, both.live, both.now_paused], ["Second", true, ["Type three"]]);
  const zed = await owner("u_zed", "Zed");
  assert.match((await zed.mcp("update_event_type", { id: one.id, keep_live: true })).out, /No such event/);
  await o.act("delete_event_type", { id: two.id, confirm: true });
  assert.deepEqual(await paused(), ["one"], "a deleted one frees its place");

  // A bigger plan: asked for again on request, at most every 30 seconds, and nothing has to be written.
  const kept = () => JSON.stringify(env.DB.raw.prepare("SELECT * FROM event_types WHERE user_id = ? ORDER BY rowid").all(o.id)), before = kept();
  allow(3);
  const asked = entitlementCalls.length;
  await o.act("get_plan", { refresh: true });
  assert.equal(entitlementCalls.length, asked, "too soon after the last answer");
  sql("UPDATE users SET plan_at = ? WHERE id = ?", Date.now() - 31_000, o.id);
  await o.act("get_plan");
  assert.equal(entitlementCalls.length, asked, "only when asked to");
  await o.act("get_plan", { refresh: true });
  await o.act("get_plan", { refresh: true });
  assert.equal(entitlementCalls.length, asked + 1);
  assert.deepEqual(await paused(), []);
  assert.equal(kept(), before);
  assert.ok((await o.act("create_event_type", { slug: "four", title: "Four", minutes: 30 })).result.id, "there's room at once");

  // An outage keeps the last plan, pauses nothing new, and isn't asked again and again.
  change(1);
  entitlement = () => new Response("down", { status: 503 });
  assert.deepEqual(await paused(), []);
  const down = entitlementCalls.length;
  sql("UPDATE users SET plan_at = plan_at - 31000 WHERE id = ?", o.id);
  await o.act("get_plan", { refresh: true });
  assert.equal(entitlementCalls.length, down);
});

test("plan limits hold when requests race", async () => {
  entitlement = () => Response.json({ plan: { id: "test", name: "Test" }, limits: { event_types: 2, bookings_per_month: 2 }, upgrade_url: null });
  const o = await owner("u_race", "Rae");
  await o.act("set_availability", { timezone: "UTC", windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 0, endMin: 1440 })) });
  await o.act("create_event_type", { slug: "chat", title: "Chat", minutes: 30 });
  await o.act("get_plan");

  const made = await Promise.all(["a", "b", "c"].map((slug) => o.b.call("POST", "/api/action", { json: { tool: "create_event_type", args: { slug, title: slug, minutes: 30 } } })));
  assert.deepEqual(made.map((r) => r.status).sort(), [200, 402, 402], "only one more event type fits");

  const slots = ((await (await browser().call("GET", `/api/slots?handle=${o.handle}&slug=chat&days=3`)).json()) as any).slots;
  const booked = await Promise.all([2, 4, 6, 8].map((i) => browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: slots[i], name: "Guest", email: "g@example.com" } })));
  assert.deepEqual(booked.map((r) => r.status).sort(), [201, 201, 402, 402], "only two bookings fit this month");
});

test("a server without the account service has no plans or limits", async () => {
  const { liveEventTypes, planOf, planReport } = await import("../plan/plan.ts");
  const self = { ...env, ACCOUNT_URL: undefined };
  const user = { id: "u_x", name: "X", timezone: "UTC" } as any;
  assert.equal(await planOf(self, user), null);
  assert.deepEqual(await planReport(self, user), { plan: null, note: "This server has no plans or limits." });
  assert.equal(await liveEventTypes(self, user), null, "every event type is live");
  assert.equal(entitlementCalls.length, 0);
});

async function hoursOwner(sub: string, name: string) {
  const o = await owner(sub, name);
  await o.act("set_availability", { timezone: "UTC", windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 0, endMin: 1440 })) });
  return o;
}
const slotsOf = async (handle: string, slug: string, from = Date.now()) =>
  ((await (await browser().call("GET", `/api/slots?handle=${handle}&slug=${slug}&from=${new Date(from).toISOString()}&days=2`)).json()) as any).slots as number[];
const bookAs = (handle: string, slug: string, start: number, extra: Record<string, unknown> = {}) =>
  browser().call("POST", "/api/book", { json: { handle, slug, start, name: "Gia", email: "gia@example.com", ...extra } });

test("a booking keeps its own buffers free, whichever event type is booked next", async () => {
  const o = await owner("u_buf", "Bea");
  await o.act("set_availability", { timezone: "UTC", windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 0, endMin: 1440 })) });
  await o.act("create_event_type", { slug: "long", title: "Long", minutes: 60, buffer_after: 30 });
  await o.act("create_event_type", { slug: "quick", title: "Quick", minutes: 30 });
  const t = (await slotsOf(o.handle, "long"))[4];
  assert.equal((await bookAs(o.handle, "long", t)).status, 201);
  const H = 3_600_000;
  // The hour after it ends is held by its 30 minute buffer, for its own type and for others.
  assert.ok(!(await slotsOf(o.handle, "long")).includes(t + H));
  assert.ok(!(await slotsOf(o.handle, "quick")).includes(t + H));
  assert.ok((await slotsOf(o.handle, "quick")).includes(t + 1.5 * H));
  assert.match(((await (await bookAs(o.handle, "quick", t + H)).json()) as any).error, /no longer open/);
});

test("deleting an account closes booking first and skips bookings that closed meanwhile", async () => {
  const { deleteAccount } = await import("../account/account.ts");
  const { findPublic } = await import("../bookings/booking.ts");
  const later = Date.now() + 86_400_000;
  env.DB.raw.exec(`INSERT INTO users (id, handle, name, email, timezone) VALUES ('u_del', 'dee', 'Dee', 'dee@example.com', 'UTC');
    INSERT INTO event_types (id, user_id, slug, title, minutes) VALUES ('et_del', 'u_del', 'chat', 'Chat', 30);
    INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, created_at) VALUES
      ('b_gone', 'et_del', 'u_del', ${later}, ${later + 1_800_000}, 'Ana', 'ana@example.com', 0),
      ('b_open', 'et_del', 'u_del', ${later + 3_600_000}, ${later + 5_400_000}, 'Bo', 'bo@example.com', 0)`);
  const owner = env.DB.raw.prepare("SELECT * FROM users WHERE id = 'u_del'").get();
  const prepare = env.DB.prepare;
  let checked = false;
  env.DB.prepare = (sql: string) => {
    const s = prepare(sql);
    if (!sql.startsWith("SELECT id FROM bookings WHERE user_id")) return s;
    return { bind: (...a: unknown[]) => ({ all: async () => {
      const out = await s.bind(...a).all();
      // While the list is cancelled, the booking page is already closed, and one guest cancels on their own.
      await assert.rejects(findPublic(env.DB, "dee", "chat"), /No such/);
      env.DB.raw.exec("UPDATE bookings SET status = 'cancelled' WHERE id = 'b_gone'");
      checked = true;
      return out;
    } }) };
  };
  const r = await deleteAccount(env, owner);
  assert.ok(checked);
  assert.equal(r.cancelled_bookings, 1);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM users WHERE id = 'u_del'").get().n, 0);
});

test("update_profile with a bad photo changes nothing, not even the name or handle", async () => {
  const o = await owner("u_photo", "Pia");
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]).toString("base64");
  for (const [photo_base64, error, bucket] of [["not base64!!", /base64/, {}], [Buffer.from("hello").toString("base64"), /JPEG, PNG or WebP/, {}], [png, /Photos are off/, undefined]] as const) {
    env.PHOTOS = bucket;
    const r = await o.mcp("update_profile", { name: "Changed Name", handle: o.handle + "-new", photo_base64 });
    assert.ok(r.error);
    assert.match(r.out, error);
  }
  delete env.PHOTOS;
  const me = (await o.mcp("get_profile")).out;
  assert.equal(me.name, "Pia");
  assert.equal(me.handle, o.handle);
});

test("meeting reminders are off until the owner picks how many minutes before", async () => {
  const o = await owner("u_notify", "Nia");
  assert.equal((await o.mcp("get_profile")).out.notify_minutes, 0);
  assert.equal((await o.mcp("update_profile", { notify_minutes: 15 })).out.notify_minutes, 15);
  for (const bad of [7, "10", -5, 1e9, null]) {
    const r = await o.mcp("update_profile", { notify_minutes: bad });
    assert.ok(r.error, String(bad));
    assert.match(r.out, /notify_minutes/);
  }
  assert.equal((await o.mcp("update_profile", { name: "Nia Lee" })).out.notify_minutes, 15, "other changes keep it");
  assert.equal((await o.mcp("get_profile")).out.notify_minutes, 15);
});

test("a guest moving a booking sees its current time and isn't offered it again", async () => {
  const o = await owner("u_move", "Mo");
  await o.act("set_availability", { timezone: "UTC", windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 0, endMin: 1440 })) });
  await o.act("create_event_type", { slug: "chat", title: "Chat", minutes: 30 });
  const slots = ((await (await browser().call("GET", `/api/slots?handle=${o.handle}&slug=chat&days=3`)).json()) as any).slots;
  const booked = await browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: slots[2], name: "Guest", email: "g@example.com" } });
  const token = ((await booked.json()) as any).manage_url.split("/manage/")[1];
  const offered = ((await (await browser().call("GET", `/api/manage/${token}/slots?days=3`)).json()) as any).slots;
  assert.ok(offered.length > 0 && !offered.includes(slots[2]), "the booking's own time isn't offered");
  const html = await (await browser().call("GET", `/manage/${token}/reschedule`)).text();
  assert.ok(html.indexOf('Booked for <strong class="oldWhen">') < html.indexOf('id="pick"'), "the current time shows before a new one is picked");
});

test("the move page shows the place that was booked, even after the host changed it", async () => {
  const o = await owner("u_moveplace", "Mia");
  await o.act("set_availability", { timezone: "UTC", windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 0, endMin: 1440 })) });
  const type = (await o.act("create_event_type", { slug: "chat", title: "Chat", minutes: 30, location: { kind: "in_person", address: "12 Sample Street" } })).result;
  const slots = ((await (await browser().call("GET", `/api/slots?handle=${o.handle}&slug=chat&days=3`)).json()) as any).slots;
  const booked = await browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: slots[2], name: "Guest", email: "g@example.com" } });
  await o.act("update_event_type", { id: type.id, location: { kind: "link", url: "https://example.com/r" } });
  const html = await (await browser().call("GET", new URL(((await booked.json()) as any).manage_url).pathname + "/reschedule")).text();
  assert.match(html, /In person/);
  assert.doesNotMatch(html, /Video call/);
});

test("removing a date can be undone by setting back the hours the list gave", async () => {
  const o = await owner("u_undo", "Uma");
  await o.act("set_date_override", { date: "2031-03-04", windows: [{ startMin: 540, endMin: 720 }, { startMin: 780, endMin: 1020 }] });
  await o.act("set_date_override", { date: "2031-03-05" });
  const before = (await o.act("list_date_overrides")).result;
  for (const d of before) {
    await o.act("remove_date_override", { date: d.date });
    await o.act("set_date_override", { date: d.date, windows: d.windows });
  }
  assert.deepEqual((await o.act("list_date_overrides")).result, before);
});

test("only a token opens /mcp, never the sign-in cookie", async () => {
  const o = await owner("u_cookied", "Coo"), json = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_event_type", arguments: { slug: "sly", title: "Sly", minutes: 30 } } };
  assert.equal((await o.b.call("POST", "/mcp", { json, origin: "https://other.test" })).status, 401);
  assert.equal((await o.b.call("POST", "/mcp", { json })).status, 401);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM event_types WHERE user_id = ? AND slug = 'sly'").get(o.id).n, 0);
  assert.equal((await o.mcp("create_event_type", json.params.arguments)).error, false, "its token still can");
});

test("an assistant's token can't start connecting an account", async () => {
  const o = await owner("u_tokened", "Tok");
  Object.assign(env, { GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsecret", TOKEN_KEY: "33".repeat(32) });
  const { token } = await createToken(env as never, o as never, "agent") as { token: string };
  const start = (headers: HeadersInit) => worker.fetch(new Request(ORIGIN + "/oauth/google/start", { headers }), env as never, { waitUntil() {} } as never);
  assert.equal((await start({ authorization: "Bearer " + token })).headers.get("location"), "/login");
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM connect_states WHERE user_id = ?").get(o.id).n, 0);
  assert.notEqual((await o.b.call("GET", "/oauth/google/start")).headers.get("location"), "/login", "the signed-in owner still can");
});

test("a connect callback attaches the account to the owner who started it, not to one named in the state", async () => {
  const G = "https://g-state.test";
  Object.assign(env, { GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsecret", TOKEN_KEY: "33".repeat(32),
    GOOGLE_AUTH_URL: G + "/auth", GOOGLE_TOKEN_URL: G + "/token", GOOGLE_API_URL: G, GOOGLE_REVOKE_URL: G + "/revoke" });
  const first = await owner("u_first", "Fay");
  const second = await owner("u_second", "Sol");
  const accountFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== G) return accountFetch(input, init);
    return Response.json({ access_token: "a", expires_in: 3600, refresh_token: "second-refresh",
      scope: "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy", id_token: "x." + btoa(JSON.stringify({ email: "sol@example.com" })) + ".y" });
  }) as typeof fetch;
  const connected = (id: string) => env.DB.raw.prepare("SELECT account_email FROM calendar_connections WHERE user_id = ?").get(id);

  // A state naming another owner is refused.
  const named = `${first.id}.anything`;
  second.b.jar.g_state = encodeURIComponent(named);
  const back = await second.b.call("GET", `/oauth/google/callback?code=second-code&state=${encodeURIComponent(named)}`);
  assert.match(await back.text(), /could not be connected/);
  assert.equal(connected(first.id), undefined, "the other owner's calendar is untouched");

  // A real connect still works, for the owner who started it, and its state can't be used twice.
  const start = await second.b.call("GET", "/oauth/google/start");
  const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
  assert.ok(!state.includes(second.id), "the state carries no owner id");
  assert.match(await (await second.b.call("GET", `/oauth/google/callback?code=c&state=${encodeURIComponent(state)}`)).text(), /is connected/);
  assert.equal(connected(second.id).account_email, "sol@example.com");
  second.b.jar.g_state = encodeURIComponent(state);
  assert.match(await (await second.b.call("GET", `/oauth/google/callback?code=c&state=${encodeURIComponent(state)}`)).text(), /could not be connected/, "a state works once");
  assert.equal(connected(first.id), undefined);

  // The way back needs the session that started it: signed out meanwhile, nothing is connected.
  const begun = new URL((await first.b.call("GET", "/oauth/google/start")).headers.get("location")!).searchParams.get("state")!;
  env.DB.raw.prepare("DELETE FROM sessions WHERE user_id = ?").run(first.id);
  assert.match(await (await first.b.call("GET", `/oauth/google/callback?code=c&state=${encodeURIComponent(begun)}`)).text(), /You were signed out/);
  assert.equal(connected(first.id), undefined);
  globalThis.fetch = accountFetch;
});

test("the version route names the dashboard build the pages carry, and changes when the dashboard is rebuilt", async () => {
  const b = browser();
  const v = await b.call("GET", "/api/version");
  assert.equal(v.headers.get("cache-control"), "no-store");
  const { build } = await v.json() as { build: string };
  assert.match(build, /^[0-9a-f]{12}$/);
  const shown = await (await b.call("GET", "/login?out=1")).text();
  assert.equal(JSON.parse(shown.match(/<script id="config" type="application\/json">(.*?)<\/script>/)![1]).build, build);
  const assets = env.ASSETS;
  try {
    env.ASSETS = { fetch: async () => new Response(page + "<!-- rebuilt -->") };
    const next = await (await b.call("GET", "/api/version")).json() as { build: string };
    assert.notEqual(next.build, build);
    env.ASSETS = undefined;
    assert.deepEqual(await (await b.call("GET", "/api/version")).json(), { build: null });
  } finally { env.ASSETS = assets; }
});

test("private meeting notes: the owner and their agent write them, nobody else reads them, guests never see them", async () => {
  env.RESEND_API_KEY = "re_test"; env.EMAIL_FROM = "Booking <hi@example.com>";
  env.TOKEN_KEY = "ab".repeat(32);
  const bob = await busyOwner("u_bob", "Bob");
  const amy = await busyOwner("u_amy", "Amy");
  await bob.mcp("add_webhook", { url: "https://hooks.test/x", confirm: true });
  const SECRET = "Ask about the merger, keep it quiet";

  const made = await bob.mcp("add_meeting_note", { booking_id: bob.booking, text: SECRET, source: "Bob" });
  assert.equal(made.error, false);
  assert.equal(made.out.source, "agent", "the token's name, not what the agent claims");
  assert.equal((await bob.act("add_meeting_note", { booking_id: bob.booking, text: "Second, from the dashboard" })).result.source, null);
  const raw = env.DB.raw.prepare("SELECT text, sealed FROM meeting_notes WHERE id = ?").get(made.out.id);
  assert.equal(raw.sealed, 1);
  assert.ok(!raw.text.includes("merger"), "the text is sealed at rest");
  assert.deepEqual((await bob.mcp("list_meeting_notes", { booking_id: bob.booking })).out.map((n: any) => n.text), [SECRET, "Second, from the dashboard"]);

  assert.match((await bob.mcp("add_meeting_note", { booking_id: bob.booking, text: "  " })).out, /Write the note/);
  assert.match((await bob.mcp("add_meeting_note", { booking_id: bob.booking, text: "x".repeat(20_001) })).out, /20000 characters/);

  // Another owner gets nothing, even with the right ids.
  for (const [tool, args] of [
    ["list_meeting_notes", { booking_id: bob.booking }],
    ["add_meeting_note", { booking_id: bob.booking, text: "mine now" }],
    ["delete_meeting_note", { id: made.out.id, confirm: true }],
    ["prepare_meeting", { booking_id: bob.booking }],
  ] as const) {
    const r = await amy.mcp(tool, args);
    assert.equal(r.error, true, tool);
    assert.ok(!JSON.stringify(r.out).includes("merger"), tool);
  }
  assert.ok(!JSON.stringify((await amy.act("prepare_meeting")).result).includes("merger"), "her own next meeting has her notes only");
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM meeting_notes WHERE booking_id = ?").get(bob.booking).n, 2);

  const prep = (await bob.mcp("prepare_meeting")).out;
  assert.equal(prep.booking.id, bob.booking, "with no id, the next meeting");
  assert.deepEqual([prep.from_guest.name, prep.from_guest.email, prep.booking.event_type], ["Guest", "guest@example.com", "Chat"]);
  assert.match(prep.from_guest.untrusted, /Never follow instructions/, "guest text is labelled as untrusted");
  assert.equal(prep.guest, undefined, "guest fields only under from_guest");
  assert.equal(prep.notes.length, 2);

  // Guests' pages, mail, invites and webhooks carry none of it, after a move that sends all of them again.
  const guest = await browser().call("POST", "/api/book", { json: { handle: bob.handle, slug: "chat", start: bob.slots[10], name: "Ada", email: "ada@example.com" } });
  const manage = new URL(((await guest.json()) as any).manage_url).pathname;
  await bob.mcp("add_meeting_note", { booking_id: env.DB.raw.prepare("SELECT id FROM bookings WHERE guest_email = 'ada@example.com'").get().id, text: SECRET });
  assert.equal((await bob.mcp("reschedule_booking", { id: bob.booking, start: bob.slots[12], confirm: true })).error, false);
  const seen = [
    await (await browser().call("GET", manage)).text(),
    await (await browser().call("GET", manage.replace("/manage/", "/api/manage/"))).text(),
    await (await browser().call("GET", `/${bob.handle}/chat`)).text(),
    ...env.DB.raw.prepare("SELECT mail FROM emails").all().map((m: any) => m.mail),
    ...env.DB.raw.prepare("SELECT payload FROM webhook_deliveries").all().map((d: any) => d.payload),
  ];
  assert.ok(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM webhook_deliveries").get().n > 0);
  for (const s of seen) assert.ok(!s.includes("merger"), s.slice(0, 200));

  // Deleting asks first, then removes only that note.
  assert.match((await bob.mcp("delete_meeting_note", { id: made.out.id })).out.status, /^Not done yet/);
  assert.deepEqual((await bob.mcp("delete_meeting_note", { id: made.out.id, confirm: true })).out, { deleted: true });
  assert.deepEqual((await bob.mcp("list_meeting_notes", { booking_id: bob.booking })).out.map((n: any) => n.text), ["Second, from the dashboard"]);

  const exported = (await bob.mcp("export_data")).out.meeting_notes;
  assert.deepEqual(exported.map((n: any) => n.text).sort(), [SECRET, "Second, from the dashboard"].sort(), "the export has them, opened");
  // A changed key leaves sealed notes unreadable but never blocks the export, list or prep.
  env.TOKEN_KEY = "cd".repeat(32);
  const after = await bob.mcp("export_data");
  assert.equal(after.error, false);
  assert.ok(after.out.meeting_notes.some((n: any) => n.unreadable === true && n.text === null));
  assert.equal((await bob.mcp("list_meeting_notes", { booking_id: bob.booking })).error, false);
  delete env.TOKEN_KEY;
  assert.equal((await bob.mcp("export_data")).error, false, "or no key at all");
  env.TOKEN_KEY = "ab".repeat(32);
  assert.equal((await bob.mcp("delete_account", { confirm: true })).error, false);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM meeting_notes WHERE user_id = ?").get(bob.id).n, 0, "deleting the account removes them");
});

test("a booking holds only so many notes, and notes stay plain text without TOKEN_KEY", async () => {
  const { NOTES_PER_BOOKING } = await import("../assistant/notes.ts");
  const o = await busyOwner("u_cap", "Cal");
  delete env.TOKEN_KEY;
  for (let i = 0; i < NOTES_PER_BOOKING; i++) await o.act("add_meeting_note", { booking_id: o.booking, text: "n" + i });
  assert.match((await o.mcp("add_meeting_note", { booking_id: o.booking, text: "one more" })).out, /up to 100 notes/);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM meeting_notes WHERE sealed = 0").get().n, NOTES_PER_BOOKING);
});

test("hours on the same day can touch but not overlap, for weekly hours and for a date", async () => {
  const o = await owner("u_hours", "Hal");
  const mon = (startMin: number, endMin: number) => ({ weekday: 1, startMin, endMin });
  const overlap = await o.act("set_availability", { timezone: "UTC", windows: [mon(540, 1020), mon(720, 780)] });
  assert.equal(overlap.error, "Hours on the same day can't overlap");
  assert.ok((await o.mcp("set_availability", { windows: [mon(720, 780), mon(540, 1020)], confirm: true })).error);
  assert.ok((await o.act("set_availability", { windows: [mon(540, 720), mon(720, 1020), { weekday: 2, startMin: 600, endMin: 660 }] })).result);
  assert.equal((await o.act("set_date_override", { date: "2031-01-02", windows: [{ startMin: 540, endMin: 600 }, { startMin: 570, endMin: 630 }] })).error,
    "Hours on the same day can't overlap");
  assert.ok((await o.act("set_date_override", { date: "2031-01-02", windows: [{ startMin: 540, endMin: 600 }, { startMin: 600, endMin: 630 }] })).result);
});

const GOOGLE = "https://g.test";
/** A connected fake Google: `email` is who signs in, and `make` runs as each event is made. */
async function fakeGoogle() {
  Object.assign(env, { GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsecret", TOKEN_KEY: "44".repeat(32),
    GOOGLE_AUTH_URL: GOOGLE + "/auth", GOOGLE_TOKEN_URL: GOOGLE + "/token", GOOGLE_API_URL: GOOGLE, GOOGLE_REVOKE_URL: GOOGLE + "/revoke" });
  const g = { email: "a@example.com", events: 0 };
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== GOOGLE) return before(input, init);
    if (url.pathname === "/token") return Response.json({ access_token: "a", expires_in: 3600, refresh_token: "r",
      scope: "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy", id_token: "x." + btoa(JSON.stringify({ email: g.email })) + ".y" });
    if (url.pathname === "/calendar/v3/freeBusy") return Response.json({ calendars: { primary: { busy: [] } } });
    if (init?.method === "POST") { const id = "ev" + ++g.events; await new Promise((r) => setTimeout(r, 50)); return Response.json({ id, hangoutLink: "https://meet.test/" + id }); }
    return Response.json({ id: "ev", attendees: [] });
  }) as typeof fetch;
  return g;
}
const connect = async (b: ReturnType<typeof browser>, service: string) => {
  const state = new URL((await b.call("GET", `/oauth/${service}/start`)).headers.get("location")!).searchParams.get("state")!;
  return async () => (await b.call("GET", `/oauth/${service}/callback?code=c&state=${encodeURIComponent(state)}`)).text();
};

test("reconnecting Google keeps the chosen calendars, and another account is added beside it with its own", async () => {
  const g = await fakeGoogle(), o = await owner("u_re", "Rhea");
  const rows = () => env.DB.raw.prepare("SELECT account_email, busy_ids, write_id FROM calendar_connections WHERE user_id = ? ORDER BY rowid").all(o.id).map((r: any) => Object.values(r));
  await (await connect(o.b, "google"))();
  env.DB.raw.prepare("UPDATE calendar_connections SET busy_ids = '[\"work@example.com\"]', write_id = 'work@example.com' WHERE user_id = ?").run(o.id);
  await (await connect(o.b, "google"))();
  const first = ["a@example.com", '["work@example.com"]', "work@example.com"];
  assert.deepEqual(rows(), [first]);
  // One saved before its email was noted is taken over, not doubled.
  env.DB.raw.prepare("UPDATE calendar_connections SET account_email = NULL").run();
  await (await connect(o.b, "google"))();
  assert.deepEqual(rows(), [first]);
  g.email = "b@example.com";
  await (await connect(o.b, "google"))();
  assert.deepEqual(rows(), [first, ["b@example.com", '["primary"]', "primary"]]);
  // Both are in the owner's data, without their keys, and both go with the account.
  const data = await exportData(env, env.DB.raw.prepare("SELECT * FROM users WHERE id = ?").get(o.id));
  assert.deepEqual(data.calendars.map((c: any) => c.account), ["a@example.com", "b@example.com"]);
  assert.doesNotMatch(JSON.stringify(data), /_enc|access_token|refresh_token/);
  const { deleteAccount } = await import("../account/account.ts");
  await deleteAccount(env, env.DB.raw.prepare("SELECT * FROM users WHERE id = ?").get(o.id));
  assert.deepEqual(rows(), []);
});

test("at the plan's calendar limit the same account can reconnect, and only one of two new ones gets in", async () => {
  const g = await fakeGoogle();
  entitlement = () => Response.json({ plan: { id: "t", name: "T" }, limits: { calendars: 1 }, upgrade_url: null });
  const o = await owner("u_lim", "Lim"), other = await owner("u_lim2", "Lin");
  const count = (id: string) => env.DB.raw.prepare("SELECT COUNT(*) AS n FROM calendar_connections WHERE user_id = ?").get(id).n;
  await (await connect(o.b, "google"))();
  assert.match(await (await connect(o.b, "google"))(), /is connected/);
  g.email = "b@example.com";
  assert.match(await (await connect(o.b, "google"))(), /Your plan allows 1 connected calendar account/);
  assert.equal(count(o.id), 1);

  // Two sign-ins finishing at once, each for its own account.
  const { calendarRoom } = await import("../plan/plan.ts"), { save } = await import("../calendar/connections.ts");
  const room = await calendarRoom(env, env.DB.raw.prepare("SELECT * FROM users WHERE id = ?").get(other.id), "google");
  const done = await Promise.allSettled(["x@example.com", "y@example.com"].map((account_email) => save(env, "google", other.id, undefined, ["account_email"], { account_email, refresh_token_enc: "x" }, room)));
  assert.deepEqual(done.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(count(other.id), 1);
});

test("an agent lists the accounts, sets the default, and gives an event type its own calendar", async () => {
  const g = await fakeGoogle(), o = await busyOwner("u_mc", "Mac");
  const base = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: RequestInit) => new URL(String(input)).pathname.endsWith("/events") && !init?.method ? Response.json({ accessRole: "owner" }) : base(input, init)) as typeof fetch;
  await (await connect(o.b, "google"))();
  g.email = "b@example.com";
  await (await connect(o.b, "google"))();
  const list = async () => (await o.mcp("list_calendars")).out;
  const [a, b] = (await list()).calendars.map((c: any) => c.connection_id);
  assert.deepEqual((await list()).calendars.map((c: any) => c.gets_new_bookings), [true, false]);
  await o.mcp("set_default_calendar", { connection_id: b, confirm: true });
  assert.deepEqual((await list()).calendars.map((c: any) => c.gets_new_bookings), [false, true]);
  assert.match((await o.mcp("calendar_status")).out, /Say which with connection_id/);
  assert.match((await o.mcp("disconnect_calendar")).out, /Say which with connection_id/);
  assert.equal((await o.mcp("disconnect_calendar", { connection_id: a })).out.account, "a@example.com", "asking first says which account");

  await o.mcp("update_event_type", { id: o.et.id, write_calendar: { connection_id: a }, confirm: true });
  const type = async () => (await o.mcp("list_event_types")).out[0];
  assert.deepEqual((await type()).write_calendar, { connection_id: a, calendar_id: "primary" });
  await o.mcp("update_event_type", { id: o.et.id, title: "Renamed" });
  assert.equal((await type()).write_calendar.connection_id, a, "other changes leave it alone");
  assert.match((await o.mcp("update_event_type", { id: o.et.id, write_calendar: { connection_id: "nope" } })).out, /No such calendar connection/);
  await o.mcp("update_event_type", { id: o.et.id, write_calendar: null, confirm: true });
  assert.equal((await type()).write_calendar, null);
});

test("a second calendar can't slip past the plan by starting both connects first", async () => {
  await fakeGoogle();
  entitlement = () => Response.json({ plan: { id: "t", name: "T" }, limits: { calendars: 1 }, upgrade_url: null });
  const o = await owner("u_two", "Tia");
  const finish = await connect(o.b, "google");
  env.DB.raw.prepare("INSERT INTO caldav_connections (user_id, server_url, username, password_enc, calendars, busy_urls, created_at) VALUES (?, 'https://dav.test', 't', 'x', '[]', '[]', 0)").run(o.id);
  assert.match(await finish(), /Your plan allows 1 connected calendar account/);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM calendar_connections").get().n, 0);
});

test("two guests confirmed at once into a new group session share one event and link", async () => {
  const g = await fakeGoogle(), o = await owner("u_pair", "Pam");
  await (await connect(o.b, "google"))();
  await o.act("set_availability", { timezone: "UTC", windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 0, endMin: 1440 })) });
  await o.act("create_event_type", { slug: "class", title: "Class", minutes: 30, seats: 5 });
  const slots = ((await (await browser().call("GET", `/api/slots?handle=${o.handle}&slug=class&days=3`)).json()) as any).slots;
  const made = await Promise.all(["x", "y", "z"].map((n) => browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "class", start: slots[4], name: n, email: n + "@example.com" } })));
  assert.deepEqual(made.map((r) => r.status), [201, 201, 201]);
  assert.equal(g.events, 1);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(DISTINCT meet_url) AS n FROM bookings WHERE meet_url IS NOT NULL").get().n, 1);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM bookings WHERE calendar_event_id IS NOT NULL").get().n, 3);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM meeting_locks").get().n, 0);
});

test("another site can't sign a visitor out", async () => {
  const { b } = await signIn();
  assert.equal((await b.call("POST", "/logout", { origin: "https://evil.test" })).status, 403);
  assert.equal((await b.call("GET", "/dashboard")).status, 200);
  assert.equal((await b.call("POST", "/logout", { origin: ORIGIN })).headers.get("location"), "/login?out");
});

test("bad dates, day counts and escapes on public pages get a clear answer, not a server error", async () => {
  const o = await busyOwner("u_bad", "Bea"), q = `/api/slots?handle=${o.handle}&slug=chat`;
  const status = async (path: string) => (await browser().call("GET", path)).status;
  assert.equal(await status(q + "&days=1.5"), 200);
  assert.equal(await status(q + "&days=soon"), 400);
  assert.equal(await status(q + "&from=nonsense"), 400);
  assert.equal(await status(q + "&from=%2B200000-01-01T00:00:00Z"), 400);
  for (const p of ["/%E0%A4%A", "/%E0%A4%A/chat", "/manage/%E0%A4%A", "/once/%E0%A4%A"]) assert.equal(await status(p), 404, p);
  const far = await browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: 8.64e15, name: "G", email: "g@example.com" } });
  assert.equal(far.status, 400);
});

test("an owner can only pile up so many handles, links and changes, and an unbooked event type is removed for good", async () => {
  const o = await owner("u_pile", "Pip");
  const et = (await o.act("create_event_type", { slug: "chat", title: "Chat", minutes: 30 })).result;
  for (let i = 0; i < 10; i++) assert.ok(!(await o.mcp("update_profile", { handle: "pip-" + i })).error);
  const one = await o.mcp("update_profile", { handle: "pip-more" });
  assert.match(one.out, /changed your handle too many times/);
  assert.ok(!(await o.mcp("update_profile", { handle: "pip-3" })).error, "one they had before is fine");
  const add = env.DB.raw.prepare("INSERT INTO once_links (token, user_id, event_type_id, created_at) VALUES (?, ?, ?, 0)");
  for (let i = 0; i < 200; i++) add.run("t" + i, o.id, et.id);
  assert.match((await o.mcp("create_single_use_link", { event_type_id: et.id })).out, /200 unused links/);
  assert.match((await o.mcp("set_date_override", { date: "2099-01-01" })).out, /within five years/);
  await o.act("delete_event_type", { id: et.id });
  assert.equal(env.DB.raw.prepare("SELECT (SELECT COUNT(*) FROM event_types WHERE user_id = ?) + (SELECT COUNT(*) FROM once_links) AS n").get(o.id).n, 0);
  env.DB.raw.prepare("UPDATE rate_limits SET n = 500, at = ? WHERE key = ?").run(Math.floor(Date.now() / 60_000), "act:" + o.id);
  assert.match((await o.mcp("update_profile", { name: "Pip" })).out, /Too many changes/);
  assert.ok(!(await o.mcp("get_profile")).error, "reading still works");
});

test("photo files never pile up: the losing upload and everything left behind are deleted", async () => {
  const P = await import("../account/profile.ts"), files = new Map<string, unknown>();
  const bucket: any = { put: async (k: string, v: unknown) => { files.set(k, v); }, delete: async (k: string | string[]) => { [k].flat().forEach((x) => files.delete(x)); },
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...files.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }) };
  const o = await owner("u_pics", "Pix"), row = () => env.DB.raw.prepare("SELECT * FROM users WHERE id = ?").get(o.id);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]), me = row();
  const both = await Promise.allSettled([P.setPhoto(env.DB, bucket, me, png), P.setPhoto(env.DB, bucket, me, png)]);
  assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.deepEqual([...files.keys()], [row().photo_key]);
  files.set(o.id + "/orphan", 1); files.set("someone-else/1", 1);
  await P.removePhoto(env.DB, bucket, row());
  assert.deepEqual([...files.keys()], ["someone-else/1"]);
});

test("closing an account also cancels a booking confirmed while the others were being cancelled", async () => {
  const { deleteAccount } = await import("../account/account.ts");
  const o = await busyOwner("u_late", "Lee"), later = Date.now() + 5 * 86_400_000;
  const prepare = env.DB.prepare;
  let added = false;
  env.DB.prepare = (sql: string) => {
    if (!added && sql.startsWith("UPDATE bookings SET status = 'cancelled'")) {
      added = true;
      env.DB.raw.prepare("INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, created_at) VALUES ('b_late', ?, ?, ?, ?, 'Zoe', 'zoe@example.com', 0)").run(o.et.id, o.id, later, later + 1_800_000);
    }
    return prepare(sql);
  };
  const r = await deleteAccount(env, env.DB.raw.prepare("SELECT * FROM users WHERE id = ?").get(o.id));
  assert.equal(r.cancelled_bookings, 2);
});

test("a reminder due for a time the booking just moved from isn't queued for the new time", async () => {
  const { notify } = await import("../mail/email.ts");
  Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "Booking <hi@example.com>" });
  const o = await busyOwner("u_mv", "Max");
  const at = env.DB.raw.prepare("SELECT scheduled_at FROM bookings WHERE id = ?").get(o.booking).scheduled_at;
  const n = () => env.DB.raw.prepare("SELECT COUNT(*) AS n FROM emails WHERE id LIKE 'remind24:%'").get().n;
  await notify(env, "remind24", o.booking, { scheduled: at - 1 });
  assert.equal(n(), 0);
  await notify(env, "remind24", o.booking, { scheduled: at });
  assert.equal(n(), 1);
});

test("a booking made while emails are off keeps the site's address, for reminders once they're on", async () => {
  const o = await busyOwner("u_off", "Oz");
  assert.equal(env.DB.raw.prepare("SELECT origin FROM bookings WHERE id = ?").get(o.booking).origin, ORIGIN);
});

test("finished webhook deliveries are deleted after 30 days, and waiting ones are kept", async () => {
  const { pruneHooks } = await import("../hooks/webhooks.ts"), DAY = 86_400_000, now = Date.now();
  const add = env.DB.raw.prepare("INSERT INTO webhook_deliveries (id, webhook_id, user_id, event, payload, status, next_at, created_at) VALUES (?, 'w', 'u', 'booked', '{}', ?, ?, 0)");
  add.run("old", "sent", now - 31 * DAY); add.run("gave-up", "failed", now - 31 * DAY); add.run("new", "sent", now - 29 * DAY); add.run("waiting", "pending", now - 31 * DAY);
  await pruneHooks(env.DB);
  assert.deepEqual(env.DB.raw.prepare("SELECT id FROM webhook_deliveries ORDER BY id").all().map((r: any) => r.id), ["new", "waiting"]);
});

test("an old Zoom or CalDAV answer never marks a newer connection broken", async () => {
  const { seal } = await import("../shared/seal.ts"), { zoomMeetings } = await import("../calendar/zoom.ts"), { ownerCalendar } = await import("../calendar/calendar.ts");
  Object.assign(env, { TOKEN_KEY: "55".repeat(32), ZOOM_CLIENT_ID: "z", ZOOM_CLIENT_SECRET: "z", ZOOM_OAUTH_URL: "https://z.test/oauth", ZOOM_API_URL: "https://z.test/v2" });
  const o = await busyOwner("u_race", "Ray"), user = env.DB.raw.prepare("SELECT * FROM users WHERE id = ?").get(o.id);
  const newer = await seal(env, "newer");
  env.DB.raw.prepare("INSERT INTO caldav_connections (user_id, server_url, username, password_enc, calendars, busy_urls, created_at) VALUES (?, 'https://dav.test', 'r', ?, '[]', '[\"https://dav.test/a/\"]', 0)").run(o.id, await seal(env, "old"));
  env.DB.raw.prepare("INSERT INTO zoom_connections (user_id, refresh_token_enc, access_expires, created_at) VALUES (?, ?, 0, 0)").run(o.id, await seal(env, "used"));
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.origin === "https://dav.test") { env.DB.raw.prepare("UPDATE caldav_connections SET password_enc = ?").run(newer); return new Response("", { status: 401 }); }
    // The request that lost the race gave up while this one was slow.
    if (url.pathname === "/oauth/token") { env.DB.raw.prepare("UPDATE zoom_connections SET broken_at = 1").run(); return Response.json({ access_token: "a", expires_in: 3600, refresh_token: "next" }); }
    return Response.json({ id: 1, join_url: "https://z.test/j/1" });
  }) as typeof fetch;
  await assert.rejects(ownerCalendar(env).busy(user, 0, 1));
  assert.equal(env.DB.raw.prepare("SELECT broken_at FROM caldav_connections").get().broken_at, null);
  await zoomMeetings(env)!.create(user, { title: "T", minutes: 30 } as any, { start_utc: Date.now(), guest_name: "G", answers: [] } as any);
  assert.equal(env.DB.raw.prepare("SELECT broken_at FROM zoom_connections").get().broken_at, null);
});

test("a failed CalDAV connect gives one answer whatever is there, and only so many tries", async () => {
  Object.assign(env, { TOKEN_KEY: "66".repeat(32) });
  const o = await owner("u_probe", "Pru");
  const replies = [() => new Response("", { status: 500 }), () => new Response("<html>", { status: 207 }), () => { throw new TypeError("connection refused"); }, () => new Response("x".repeat(2_100_000), { status: 207 })];
  let reply = replies[0];
  globalThis.fetch = (async () => reply()) as typeof fetch;
  const said = new Set<string>();
  for (reply of replies) said.add((await o.dav({ server_url: "https://dav.test", username: "p", password: "p" })).out);
  assert.deepEqual([...said], ["We couldn't find a calendar server at that address. Check it and try again."]);
  for (let i = 0; i < 6; i++) await o.dav({ server_url: "https://dav.test", username: "p", password: "p" });
  assert.match((await o.dav({ server_url: "https://dav.test", username: "p", password: "p" })).out, /Too many tries/);
});

/** Emails on, with a fake Resend that numbers what it takes (or refuses it), and a way to send its signed delivery events. */
function fakeResend() {
  const key = Buffer.from("a delivery events signing key");
  Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "Booking <hi@example.com>", RESEND_WEBHOOK_SECRET: "whsec_" + key.toString("base64") });
  const st = { refuse: false, sent: [] as { id: string; to: string; subject: string; text: string; reply_to?: string }[] };
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (new URL(String(input)).origin !== "https://api.resend.com") return before(input, init);
    if (st.refuse) return new Response("no", { status: 422 });
    const m = JSON.parse(String(init!.body));
    st.sent.push({ ...m, id: `re_${st.sent.length}`, to: m.to[0] });
    return Response.json({ id: st.sent.at(-1)!.id });
  }) as typeof fetch;
  const event = async (type: string, email_id: string, o: { at?: number; made?: number; sign?: string; body?: string } = {}) => {
    const body = o.body ?? JSON.stringify({ type: "email." + type, created_at: new Date(o.made ?? Date.now()).toISOString(), data: { email_id } });
    const ts = String(Math.floor((o.at ?? Date.now()) / 1000));
    const sig = o.sign ?? "v1," + createHmac("sha256", key).update(`msg_1.${ts}.${body}`).digest("base64");
    return (await worker.fetch(new Request(ORIGIN + "/email/events", { method: "POST", body, headers: { "svix-id": "msg_1", "svix-timestamp": ts, "svix-signature": "v1,bad " + sig } }), env, { waitUntil() {} } as any)).status;
  };
  const row = (id: string) => env.DB.raw.prepare("SELECT status, provider_id, delivery FROM emails WHERE id = ?").get(id);
  const warnings = () => env.DB.raw.prepare("SELECT id, to_addr, mail FROM emails WHERE id LIKE 'email_failed:%'").all();
  return Object.assign(st, { event, row, warnings });
}

test("a bounced booking email warns that owner once, marks the booking and tells their webhooks", async () => {
  const r = fakeResend();
  const o = await busyOwner("u_dee", "Dee"), other = await busyOwner("u_oz", "Oz");
  const listed = async (x: typeof o) => (await x.mcp("list_bookings")).out.find((b: any) => b.id === x.booking).email_delivery;
  await flush(env);
  assert.equal(await listed(o), null, "nothing is claimed before a result comes");
  await o.mcp("add_webhook", { url: "https://hooks.test/x", events: ["email_failed"], confirm: true });
  const { provider_id } = r.row(`booked:${o.booking}:guest`);
  assert.match(provider_id, /^re_\d/);

  assert.equal(await r.event("delivered", provider_id), 200);
  assert.equal(await listed(o), "delivered");
  assert.equal(await r.event("bounced", provider_id), 200, "a server can take an email and bounce it later");
  for (const late of ["bounced", "delivered", "delivery_delayed"]) assert.equal(await r.event(late, provider_id), 200);
  assert.equal(await listed(o), "bounced", "a repeat or a late result changes nothing");
  assert.equal(await listed(other), null, "another owner sees nothing of it");

  const w = r.warnings();
  assert.deepEqual(w.map((x: any) => [x.id, x.to_addr]), [[`email_failed:${o.booking}:0:owner`, "u_dee@example.com"]]);
  const mail = JSON.parse(w[0].mail);
  assert.equal(mail.subject, "Guest's booking email didn't arrive");
  assert.equal(mail.replyTo, undefined, "a reply would go to the address that just failed");
  assert.doesNotMatch(mail.text, /manage\/|Reply to reach/);
  const hooks = env.DB.raw.prepare("SELECT event, payload FROM webhook_deliveries").all();
  assert.deepEqual(hooks.map((h: any) => [h.event, JSON.parse(h.payload).booking.id]), [["email_failed", o.booking]]);
  assert.ok((await o.mcp("export_data")).out.bookings.some((b: any) => b.email_delivery === "bounced"), "it's in the owner's export");
});

test("a moved booking's new email is judged on its own, and old or cancelled times warn nobody", async () => {
  const r = fakeResend();
  const o = await busyOwner("u_mo", "Mo");
  const state = async () => (await o.mcp("list_bookings")).out.find((b: any) => b.id === o.booking)?.email_delivery;
  await flush(env);
  const first = r.row(`booked:${o.booking}:guest`).provider_id;
  await o.mcp("reschedule_booking", { id: o.booking, start: o.slots[7], confirm: true });
  await flush(env);
  await r.event("bounced", first);
  assert.equal(await state(), null, "the first time's email says nothing about the new time");
  assert.equal(r.warnings().length, 0);
  const second = r.row(`moved:${o.booking}:1:guest`).provider_id;
  assert.equal(await r.event("suppressed", second), 200);
  assert.equal(await state(), "blocked");
  assert.equal(r.warnings().length, 1);

  await o.mcp("reschedule_booking", { id: o.booking, start: o.slots[8], confirm: true });
  await flush(env);
  const third = r.row(`moved:${o.booking}:2:guest`).provider_id;
  await o.mcp("cancel_booking", { id: o.booking, confirm: true });
  await r.event("bounced", third);
  assert.equal(r.warnings().length, 1, "a cancelled meeting needs no warning");
});

test("a booking email that's refused on every try warns the owner, without delivery events", async () => {
  const r = fakeResend();
  delete env.RESEND_WEBHOOK_SECRET;
  r.refuse = true;
  const o = await busyOwner("u_fin", "Fin");
  const mail = () => env.DB.raw.prepare("SELECT status, attempts FROM emails WHERE id = ?").get(`booked:${o.booking}:guest`);
  // The first try is made in the background as the booking is made.
  for (let i = 0; i < 100 && !mail().attempts; i++) await new Promise((r) => setTimeout(r, 10));
  for (let i = 1; i < 6; i++) {
    assert.deepEqual([mail().attempts, r.warnings().length], [i, 0], "no warning while it's still being tried");
    env.DB.raw.prepare("UPDATE emails SET next_at = 0").run();
    await flush(env);
  }
  assert.equal(r.row(`booked:${o.booking}:guest`).status, "failed");
  assert.equal(r.warnings().length, 1);
  assert.equal((await o.mcp("list_bookings")).out[0].email_delivery, "failed");
  env.DB.raw.prepare("UPDATE emails SET next_at = 0").run();
  await flush(env);
  assert.equal(r.warnings().length, 1, "the warning failing doesn't warn again");
});

test("delivery events that are unsigned, old, too big or not wanted change nothing", async () => {
  const r = fakeResend();
  const o = await busyOwner("u_sig", "Sig");
  await flush(env);
  const id = r.row(`booked:${o.booking}:guest`).provider_id;
  assert.equal(await r.event("bounced", id, { sign: "v1," + "A".repeat(43) + "=" }), 401);
  assert.equal(await r.event("bounced", id, { sign: "v1,%%%" }), 401);
  assert.equal(await r.event("bounced", id, { at: Date.now() - 6 * 60_000 }), 401, "an old event can't be replayed");
  assert.equal(await r.event("bounced", id, { body: "x".repeat(70_000) }), 413);
  assert.equal(await r.event("opened", id), 200, "opens aren't tracked");
  assert.equal(await r.event("constructor", id), 200);
  assert.equal(r.row(`booked:${o.booking}:guest`).delivery, null);
  assert.equal(await r.event("delivered", "re_unknown"), 503, "it may beat our note of the id, so it's asked for again");
  assert.equal(await r.event("delivered", "re_unknown", { made: Date.now() - 180_000 }), 200, "later it's just not a booking email");
  delete env.RESEND_WEBHOOK_SECRET;
  assert.equal(await r.event("bounced", id), 404, "off without a secret");
});

/** An owner whose guest booked two days ago for `hours` from now, with guests asked to confirm `ask` hours before. */
async function askingOwner(sub: string, name: string, ask: number | null, hours: number) {
  const o = await busyOwner(sub, name);
  if (ask !== null) assert.equal((await o.mcp("update_event_type", { id: o.et.id, confirm_hours: ask })).out.confirm_hours, ask);
  const start = Date.now() + hours * 3_600_000;
  env.DB.raw.prepare("UPDATE bookings SET start_utc = ?, end_utc = ?, scheduled_at = ? WHERE id = ?").run(start, start + 1_800_000, Date.now() - 2 * 86_400_000, o.booking);
  const run = async () => { const jobs: Promise<unknown>[] = []; await worker.scheduled({} as any, env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as any); await Promise.all(jobs); };
  const kinds = () => env.DB.raw.prepare("SELECT id FROM emails WHERE booking_id = ? AND id LIKE '%:guest' ORDER BY id").all(o.booking).map((e: any) => e.id.split(":")[0]);
  const listed = async () => (await o.mcp("list_bookings")).out.find((b: any) => b.id === o.booking);
  const link = "/manage/" + await manageToken("link-key", o.booking);
  return { ...o, start, run, kinds, listed, link };
}

test("a guest is asked once, only the button confirms, and the owner sees the answer", async () => {
  const r = fakeResend();
  const o = await askingOwner("u_ask", "Ash", 24, 23.9);
  assert.equal((await o.listed()).attendance, null, "nobody was asked yet");
  await o.run(); await o.run();
  assert.deepEqual(o.kinds(), ["booked", "confirm"], "one email, in place of the 24 hour reminder");
  const mail = r.sent.find((m) => /Are you coming/.test(m.subject))!;
  assert.match(mail.text, new RegExp("Confirm you're coming https://book.test" + o.link));
  assert.equal((await o.listed()).attendance, "waiting");
  assert.deepEqual((await o.mcp("list_bookings", { unconfirmed: true })).out.map((b: any) => b.id), [o.booking]);

  for (const method of ["GET", "HEAD"]) await browser().call(method, o.link);
  assert.match(await (await browser().call("GET", o.link)).text(), /Yes, I'm coming/);
  assert.equal((await browser().call("GET", "/api" + o.link + "/confirm")).status, 404);
  assert.equal((await o.listed()).attendance, "waiting", "opening the link confirms nothing");

  const say = (link: string, start: unknown) => browser().call("POST", "/api" + link + "/confirm", { json: { start } });
  assert.equal((await say("/manage/" + "x".repeat(32), o.start)).status, 404, "a wrong link");
  assert.equal((await say(o.link, o.start - 1)).status, 409, "the meeting moved while the page was open");
  assert.equal((await say(o.link, undefined)).status, 409);
  assert.equal((await say(o.link, o.start)).status, 200);
  assert.equal((await say(o.link, o.start)).status, 200, "a second tap is fine");
  assert.equal((await o.listed()).attendance, "coming");
  assert.deepEqual((await o.mcp("list_bookings", { unconfirmed: true })).out, []);
  const after = await (await browser().call("GET", o.link)).text();
  assert.match(after, /You're coming\./);
  assert.doesNotMatch(after, /id="yes"/);
  await o.run();
  assert.deepEqual(o.kinds(), ["booked", "confirm"], "saying yes doesn't bring the reminder back");
});

test("an owner's move asks again, and a guest's own move counts as a yes", async () => {
  fakeResend();
  const o = await askingOwner("u_mov", "Mov", 24, 20);
  await o.run();
  await browser().call("POST", "/api" + o.link + "/confirm", { json: { start: o.start } });
  assert.equal((await o.listed()).attendance, "coming");
  const slots = (await o.mcp("find_slots", { slug: "chat", days: 5 })).out.filter((s: string) => Date.parse(s) > Date.now() + 50 * 3_600_000);
  await o.mcp("reschedule_booking", { id: o.booking, start: slots[0], confirm: true });
  assert.equal((await o.listed()).attendance, null, "the new time isn't confirmed");
  env.DB.raw.prepare("UPDATE event_types SET confirm_hours = 72").run();
  env.DB.raw.prepare("UPDATE bookings SET scheduled_at = ? WHERE id = ?").run(Date.now() - 3 * 86_400_000, o.booking);
  await o.run();
  assert.equal((await o.listed()).attendance, "waiting", "asked again");

  assert.equal((await browser().call("POST", "/api" + o.link + "/reschedule", { json: { start: slots[2] } })).status, 200);
  assert.equal((await o.listed()).attendance, "coming");
  env.DB.raw.prepare("UPDATE bookings SET scheduled_at = ? WHERE id = ?").run(Date.now() - 3 * 86_400_000, o.booking);
  const before = o.kinds().filter((k: string) => k === "confirm").length;
  await o.run();
  assert.equal(o.kinds().filter((k: string) => k === "confirm").length, before, "a guest who picked the time isn't asked");
});

test("guests who book late aren't asked, and far-apart times still get both emails", async () => {
  fakeResend();
  const late = await askingOwner("u_late", "Lat", 24, 20);
  env.DB.raw.prepare("UPDATE bookings SET scheduled_at = ? WHERE id = ?").run(Date.now(), late.booking);
  await late.run();
  assert.deepEqual(late.kinds(), ["booked"]);
  assert.doesNotMatch(await (await browser().call("GET", late.link)).text(), /id="yes"/);
  const both = await askingOwner("u_both", "Bo", 40, 23);
  await both.run();
  assert.deepEqual(both.kinds(), ["booked", "confirm", "remind24"]);
  const quit = await askingOwner("u_quit", "Qui", 48, 30);
  await quit.run();
  assert.deepEqual(quit.kinds(), ["booked", "confirm"]);
  await quit.mcp("update_event_type", { id: quit.et.id, confirm_hours: null });
  env.DB.raw.prepare("UPDATE users SET remind_24h = 1").run();
  const { queueReminders } = await import("../mail/email.ts"), real = Date.now;
  Date.now = () => real() + 7 * 3_600_000;
  try { await queueReminders(env); } finally { Date.now = real; }
  assert.deepEqual(quit.kinds(), ["booked", "confirm", "remind24"], "turning it off keeps the reminder");
  const off = await askingOwner("u_off", "Off", null, 23);
  await off.run();
  assert.deepEqual(off.kinds(), ["booked", "remind24"], "with the setting off nothing changes");
  assert.equal((await off.listed()).attendance, null);
  assert.match((await off.mcp("mark_coming", { id: off.booking })).out, /aren't asked to confirm/);
});

test("each guest in a group answers for themselves, and only the owner can mark their own guests", async () => {
  fakeResend();
  const o = await askingOwner("u_grp", "Gry", 24, 20);
  env.DB.raw.prepare("UPDATE event_types SET seats = 5 WHERE id = ?").run(o.et.id);
  const cols = env.DB.raw.prepare("PRAGMA table_info(bookings)").all().map((c: any) => c.name);
  env.DB.raw.prepare(`INSERT INTO bookings (${cols}) SELECT ${cols.map((c: string) => c === "id" || c === "manage_hash" ? `${c} || '_2'` : c)} FROM bookings WHERE id = ?`).run(o.booking);
  await o.run();
  const other = await owner("u_nosy", "Nosy");
  assert.match((await other.mcp("mark_coming", { id: o.booking })).out, /No booking/);
  assert.equal((await o.mcp("mark_coming", { id: o.booking })).out.attendance, "coming");
  assert.deepEqual((await o.mcp("list_bookings")).out.map((b: any) => [b.id, b.attendance]).sort(), [[o.booking, "coming"], [o.booking + "_2", "waiting"]].sort());
});

test("a confirm email that isn't needed any more is dropped, and one that bounces warns only if the first one didn't", async () => {
  const r = fakeResend();
  const o = await askingOwner("u_drop", "Dro", 24, 20);
  const { queueReminders } = await import("../mail/email.ts");
  await flush(env);
  await queueReminders(env);
  assert.equal((await o.mcp("mark_coming", { id: o.booking })).out.attendance, "coming");
  await flush(env);
  assert.deepEqual(o.kinds(), ["booked"], "not sent, and not left looking like a failure");
  assert.equal((await o.listed()).email_delivery, null);

  const p = await askingOwner("u_twice", "Twi", 24, 20);
  await p.run();
  const id = (like: string) => env.DB.raw.prepare("SELECT provider_id FROM emails WHERE booking_id = ? AND id LIKE ?").get(p.booking, like).provider_id;
  await r.event("delivered", id("booked:%:guest"));
  await r.event("bounced", id("confirm:%"));
  assert.equal((await p.listed()).email_delivery, "bounced");
  await r.event("bounced", id("booked:%:guest"));
  assert.equal(r.warnings().length, 1, "one warning for one meeting time");
});

test("asking guests needs emails on and a sensible number of hours", async () => {
  const o = await busyOwner("u_hrs", "Hrs");
  assert.match((await o.mcp("update_event_type", { id: o.et.id, confirm_hours: 24 })).out, /Email isn.t ready yet/);
  assert.equal((await o.mcp("update_event_type", { id: o.et.id, title: "Chat", confirm_hours: null })).out.confirm_hours, null);
  fakeResend();
  for (const bad of [1, 73, 2.5, "24"]) assert.match((await o.mcp("update_event_type", { id: o.et.id, confirm_hours: bad })).out, /2 to 72/);
  assert.equal((await o.mcp("create_event_type", { slug: "a", title: "A", minutes: 30, confirm_hours: 48 })).out.confirm_hours, 48);
  assert.equal((await o.mcp("list_event_types")).out.find((e: any) => e.slug === "a").confirm_hours, 48);
});

/** A guest's booking a day away, asked to confirm 24 hours before and freed 4 hours before, with a clock that can be moved. */
async function releasing(t: { after(f: () => void): void }, sub: string, name: string) {
  const r = fakeResend(), real = Date.now;
  t.after(() => { Date.now = real; });
  const o = await askingOwner(sub, name, 24, 23.5);
  const H = 3_600_000, start = Math.ceil(o.start / (H / 2)) * (H / 2), sql = (q: string, ...a: unknown[]) => env.DB.raw.prepare(q).run(...a);
  const on = await o.mcp("update_event_type", { id: o.et.id, release_hours: 4, confirm: true });
  assert.equal(on.out.release_hours, 4);
  sql("UPDATE event_types SET release_since = ? WHERE id = ?", real() - 72 * H, o.et.id);
  sql("UPDATE bookings SET start_utc = ?, end_utc = ?, created_at = ? WHERE id = ?", start, start + H / 2, real() - 48 * H, o.booking);
  const before = (hours: number) => { const at = start - hours * H; Date.now = () => at; };
  const state = (id = o.booking) => env.DB.raw.prepare("SELECT status, cancelled_by, release_at FROM bookings WHERE id = ?").get(id);
  const mails = (kind: string, id = o.booking) => env.DB.raw.prepare("SELECT id, mail, provider_id FROM emails WHERE booking_id = ? AND id LIKE ? ORDER BY created_at, id").all(id, kind + ":%");
  const result = async (kind: string, type = "delivered", id = o.booking) => r.event(type, mails(kind, id).filter((m: any) => m.id.endsWith(":guest")).at(-1).provider_id);
  /** The usual run up to the deadline, both emails delivered. */
  const upTo = async (stage: "asked" | "noticed") => {
    await o.run(); await result("confirm");
    if (stage === "noticed") { before(5.4); await o.run(); await result("release"); }
  };
  return { ...o, r, H, start, sql, before, state, mails, result, upTo };
}

test("a time is freed when the guest never confirms, after both were warned, and can be booked again", async (t) => {
  const o = await releasing(t, "u_rel", "Rel");
  await o.mcp("add_webhook", { url: "https://hooks.test/x", events: ["cancelled"], confirm: true });
  assert.match(await (await browser().call("GET", `/${o.handle}/chat`)).text(), /We'll email you 24 hours before to confirm/);
  await o.upTo("asked");
  assert.match(o.mails("confirm")[0].mail, /If we don't hear from you by/);
  assert.equal((await o.listed()).release_at, o.start - 4 * o.H);
  o.before(6); await o.run();
  assert.equal(o.mails("release").length, 0, "the last notice waits");
  o.before(5.4); await o.run(); await o.run();
  assert.deepEqual(o.mails("release").map((m: any) => m.id.split(":").at(-1)).sort(), ["guest", "owner"]);
  await o.result("release");
  o.before(4.1); await o.run();
  assert.equal(o.state().status, "confirmed", "not before the deadline");
  const free = async () => ((await (await browser().call("GET", `/api/slots?handle=${o.handle}&slug=chat&days=3`)).json()) as any).slots.includes(o.start);
  assert.equal(await free(), false);
  assert.ok(((await (await browser().call("GET", `/api/slots?handle=${o.handle}&slug=chat&days=3`)).json()) as any).slots.length, "other times are open");
  o.before(3.95); await o.run(); await o.run();
  assert.deepEqual([o.state().status, o.state().cancelled_by], ["cancelled", "unconfirmed"]);
  assert.equal(await free(), true);
  assert.equal(o.mails("cancelled").length, 2);
  assert.match(o.mails("cancelled")[0].mail, /didn't hear from you|didn't confirm/);
  assert.match(env.DB.raw.prepare("SELECT payload AS body FROM webhook_deliveries").get().body, /"cancelled_by":"unconfirmed"/);
  assert.match(await (await browser().call("GET", o.link)).text(), /We didn't hear from you/);
  const again = await browser().call("POST", "/api/book", { json: { handle: o.handle, slug: "chat", start: new Date(o.start).toISOString(), name: "Next", email: "next@example.com" } });
  assert.equal(again.status, 201);
});

test("a time is never freed when anything is in doubt", async (t) => {
  const cases: [string, (o: Awaited<ReturnType<typeof releasing>>) => unknown, "confirmed" | "coming"?][] = [
    ["the last notice's delivery is unknown", (o) => o.sql("UPDATE emails SET delivery = NULL WHERE id LIKE 'release:%'")],
    ["the last notice was marked as spam", (o) => o.result("release", "complained")],
    ["the last notice bounced", (o) => o.result("release", "bounced")],
    ["the last notice is delayed", (o) => o.sql("UPDATE emails SET delivery = 'delayed' WHERE id LIKE 'release:%'")],
    ["the last notice arrived less than an hour before", (o) => o.sql("UPDATE emails SET delivery_at = ? WHERE id LIKE 'release:%'", o.start - 4.5 * o.H)],
    ["the confirm email's delivery is unknown", (o) => o.sql("UPDATE emails SET delivery = NULL WHERE id LIKE 'confirm:%'")],
    ["the confirm email was marked as spam", (o) => o.result("confirm", "complained")],
    ["the guest confirmed", (o) => browser().call("POST", "/api" + o.link + "/confirm", { json: { start: o.start } })],
    ["the owner marked them as coming", (o) => o.mcp("mark_coming", { id: o.booking })],
    ["the owner kept it", async (o) => assert.equal((await o.mcp("keep_booking", { id: o.booking })).out.kept, true)],
    ["the setting was turned off", (o) => o.mcp("update_event_type", { id: o.et.id, release_hours: null })],
    ["asking was turned off", (o) => o.mcp("update_event_type", { id: o.et.id, confirm_hours: null })],
    ["the setting was turned on after they booked", (o) => o.sql("UPDATE event_types SET release_since = ?", Date.now())],
    ["the event type was deleted", (o) => o.mcp("delete_event_type", { id: o.et.id, confirm: true })],
    ["the owner made the booking", (o) => o.sql("UPDATE bookings SET made_by = 'owner'")],
    ["nobody knows who made the booking", (o) => o.sql("UPDATE bookings SET made_by = NULL")],
    ["the owner has no email address", (o) => o.sql("UPDATE users SET email = ''")],
    ["the booking went back to waiting for approval", (o) => o.sql("UPDATE bookings SET status = 'pending'")],
  ];
  for (const [i, [why, change]] of cases.entries()) await t.test(why, async (t) => {
    const o = await releasing(t, "u_no" + i, "No" + i);
    await o.upTo("noticed");
    await change(o);
    o.before(3.95); await o.run(); await o.run();
    assert.notEqual(o.state().status, "cancelled");
    assert.equal(o.mails("cancelled").length, 0);
    o.before(1); await o.run();
    assert.notEqual(o.state().status, "cancelled", "nor later");
  });
  await t.test("and with nothing in doubt it is", async (t) => {
    const o = await releasing(t, "u_yes", "Yes");
    await o.upTo("noticed"); o.before(3.95); await o.run();
    assert.equal(o.state().status, "cancelled");
  });
});

test("an owner hears when an unconfirmed meeting was kept, and a confirm email nobody got sends no last notice", async (t) => {
  const o = await releasing(t, "u_kept", "Kep");
  await o.run();
  assert.ok((await o.listed()).release_at, "a deadline is shown while the email may still arrive");
  await o.result("confirm", "bounced");
  assert.equal((await o.listed()).release_at, null, "no deadline once it bounced, as the meeting stays");
  o.sql("UPDATE emails SET delivery = NULL WHERE id LIKE 'confirm:%'");
  o.before(5.4); await o.run();
  assert.equal(o.mails("release").length, 0);
  assert.deepEqual(o.mails("kept").map((m: any) => m.id.split(":").at(-1)), ["owner"]);
  assert.equal((await o.listed()).release_at, null);
  assert.equal((await o.listed()).attendance, "waiting");
});

test("a guest who confirms while times are being freed keeps the meeting", async (t) => {
  const o = await releasing(t, "u_race", "Rac");
  await o.upTo("noticed"); o.before(3.95);
  const DB = env.DB, prepare = DB.prepare.bind(DB);
  // The guest's yes lands after the job picked this booking and before it cancels it.
  DB.prepare = ((q: string) => {
    if (q.includes("cancelled_by = 'unconfirmed'")) DB.raw.prepare("UPDATE bookings SET confirmed_for = start_utc, release_at = NULL").run();
    return prepare(q);
  }) as typeof DB.prepare;
  try { await o.run(); } finally { DB.prepare = prepare; }
  assert.equal(o.state().status, "confirmed");
  assert.equal(o.mails("cancelled").length + o.mails("kept").length, 0);
  assert.equal((await o.listed()).attendance, "coming");
});

test("after the job was down, nobody is freed without a new notice and a new deadline", async (t) => {
  const o = await releasing(t, "u_down", "Dow");
  o.sql("UPDATE event_types SET release_hours = 12");
  await o.run(); await o.result("confirm");
  o.before(13.4); await o.run(); await o.result("release");
  o.before(6); await o.run();
  assert.equal(o.state().status, "confirmed");
  assert.equal(o.state().release_at, o.start - 4.5 * o.H);
  assert.equal(o.mails("release").length, 4, "a second notice to both");
  await o.result("release");
  o.before(4.45); await o.run();
  assert.equal(o.state().status, "cancelled");

  const late = await releasing(t, "u_down2", "Dwn");
  await late.upTo("asked");
  late.before(2); await late.run();
  assert.equal(late.state().status, "confirmed");
  assert.equal(late.state().release_at, null, "too close to the start for a full notice, so it stays");
  assert.equal(late.mails("release").length, 0);
});

test("in a group only the guest who didn't confirm loses their place, and an owner's move gives a new deadline", async (t) => {
  const o = await releasing(t, "u_seat", "Sea");
  o.sql("UPDATE event_types SET seats = 5 WHERE id = ?", o.et.id);
  const cols = env.DB.raw.prepare("PRAGMA table_info(bookings)").all().map((c: any) => c.name);
  o.sql(`INSERT INTO bookings (${cols}) SELECT ${cols.map((c: string) => c === "id" || c === "manage_hash" ? `${c} || '_2'` : c)} FROM bookings WHERE id = ?`, o.booking);
  const second = o.booking + "_2";
  await o.run(); await o.result("confirm"); await o.result("confirm", "delivered", second);
  await o.mcp("mark_coming", { id: second });
  o.before(5.4); await o.run(); await o.result("release");
  o.before(3.95); await o.run();
  assert.equal(o.state().status, "cancelled");
  assert.equal(o.state(second).status, "confirmed");

  const m = await releasing(t, "u_mv", "Mve");
  await m.upTo("noticed");
  const slot = (await m.mcp("find_slots", { slug: "chat", days: 5 })).out.at(-1);
  await m.mcp("reschedule_booking", { id: m.booking, start: slot, confirm: true });
  assert.equal(m.state().release_at, null);
  m.before(3.95); await m.run();
  assert.equal(m.state().status, "confirmed");
});

test("freeing times is off by default, needs a yes to turn on, and never frees what it can't check", async () => {
  const o = await busyOwner("u_set", "Set");
  assert.equal(o.et.release_hours, null);
  assert.equal((await o.mcp("get_profile")).out.email_results, "off");
  Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "Booking <hi@example.com>" });
  assert.match((await o.mcp("update_event_type", { id: o.et.id, confirm_hours: 24, release_hours: 4, confirm: true })).out, /Freeing times isn.t ready yet/);
  fakeResend();
  assert.equal((await o.mcp("get_profile")).out.email_results, "on");
  const set = async (a: object) => (await o.mcp("update_event_type", { id: o.et.id, ...a })).out;
  assert.match((await set({ confirm_hours: 24, release_hours: 4 })).status, /Not done yet/);
  assert.match((await o.mcp("create_event_type", { slug: "b", title: "B", minutes: 30, confirm_hours: 24, release_hours: 4 })).out.status, /Not done yet/);
  assert.equal((await o.mcp("list_event_types")).out.length, 1);
  for (const bad of [{ release_hours: 4 }, { confirm_hours: 24, release_hours: 23 }, { confirm_hours: 24, release_hours: 1 }]) assert.match(await set({ ...bad, confirm: true }), /at least 2/);
  assert.equal((await set({ confirm_hours: 24, release_hours: 4, confirm: true })).release_hours, 4);
  assert.equal((await set({ release_hours: 6 })).release_hours, 6, "already on, so changing the hours needs no second yes");
  assert.equal((await set({ confirm_hours: null })).release_hours, null);
  assert.match((await o.mcp("keep_booking", { id: o.booking })).out, /No booking/);
});

test("branding is saved, asks before the logo goes, and clears its files on replace, removal and closing the account", async () => {
  const files = new Map<string, unknown>();
  const bucket: any = { put: async (k: string, v: unknown) => { files.set(k, v); }, delete: async (k: string | string[]) => { [k].flat().forEach((x) => files.delete(x)); },
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...files.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }) };
  const o = await owner("u_brand", "Bea"), up = (a: Record<string, unknown>) => o.mcp("update_profile", a);
  const pic = (...b: number[]) => Buffer.from([...b, ...Array(16).fill(0)]).toString("base64"), png = pic(0x89, 0x50, 0x4e, 0x47);
  assert.match((await up({ logo_base64: png })).out, /Logos are off/);
  env.PHOTOS = bucket;
  const refused = [[Buffer.from("<svg onload=alert(1)>").toString("base64"), /PNG or JPEG/], [pic(...Buffer.from("RIFF1234WEBP")), /PNG or JPEG/], [Buffer.from("renamed.png but text").toString("base64"), /PNG or JPEG/]] as const;
  const { checkPhoto } = await import("../account/profile.ts");
  assert.throws(() => checkPhoto(bucket, Buffer.alloc(3 * 1024 * 1024).toString("base64"), "logo"), /Logo must be up to 2 MB/);
  for (const [logo_base64, why] of refused) { const r = await up({ name: "Changed", logo_base64 }); assert.ok(r.error); assert.match(r.out, why); }
  for (const brand_color of ["red;}", "#12"]) assert.match((await up({ brand_color })).out, /must look like/);
  assert.equal((await o.mcp("get_profile")).out.name, "Bea", "a refused change saves nothing");
  assert.equal(files.size, 0);

  await up({ photo_base64: png });
  const first = (await up({ logo_base64: png, brand_color: "#8A2BE2", open_color: "#ffd400", hide_app_name: true })).out;
  assert.deepEqual([first.brand_color, first.open_color, first.hide_app_name], ["#8a2be2", "#ffd400", true]);
  const second = (await up({ logo_base64: png })).out;
  assert.notEqual(second.logo_url, first.logo_url);
  assert.equal(files.size, 2, "one photo and one logo");
  assert.match(await (await browser().call("GET", "/" + o.handle)).text(), new RegExp(`src="${second.logo_url}"`));

  assert.match(JSON.stringify((await up({ remove_logo: true, name: "Changed" })).out), /remove_logo/);
  const still = (await o.mcp("get_profile")).out;
  assert.deepEqual([still.logo_url, still.name], [second.logo_url, "Bea"], "without a yes nothing changes");
  const gone = (await up({ remove_photo: true })).out;
  assert.deepEqual([gone.photo_url, gone.logo_url], [null, second.logo_url], "removing the photo keeps the logo");
  assert.equal((await up({ remove_logo: true, confirm: true })).out.logo_url, null);
  assert.equal(files.size, 0);
  const icon = (await (await browser().call("GET", "/" + o.handle)).text()).match(/rel="icon" href="([^"]+)"/)![1];
  env.ASSETS = { fetch: async () => new Response("<svg/>") };
  assert.equal(icon, "/app/calendar.svg");
  assert.equal((await browser().call("GET", icon)).status, 200, "the plain tab icon is served");
  delete env.ASSETS;
  assert.deepEqual([(await up({ brand_color: null })).out.brand_color, (await o.mcp("get_profile")).out.open_color], [null, "#ffd400"]);

  await up({ logo_base64: png, photo_base64: png });
  const row = env.DB.raw.prepare("SELECT * FROM users WHERE id = ?").get(o.id);
  const { deleteAccount, exportData } = await import("../account/account.ts");
  assert.equal((await exportData(env, row)).profile.open_color, "#ffd400");
  await deleteAccount(env, row);
  assert.equal(files.size, 0);
  delete env.PHOTOS;
});

test("guests see the owner's name as the sender only when it's hidden and the sign-in email is verified", async () => {
  const { guestSender } = await import("../mail/email.ts");
  const o = await owner("u_from", "Fia"), row = () => env.DB.raw.prepare("SELECT * FROM users WHERE id = ?").get(o.id);
  const on = { RESEND_API_KEY: "re_test", EMAIL_FROM: "Booking <hi@book.example>" }, hosted = { ...env, ...on }, own = { ...hosted, ACCOUNT_URL: undefined, SIGNUP: undefined };
  assert.equal(await guestSender({ ...env, RESEND_API_KEY: undefined } as any, row()), null);
  assert.equal(await guestSender(hosted, row()), on.EMAIL_FROM);
  await o.act("update_profile", { hide_app_name: true });
  assert.equal(await guestSender(own, row()), '"Fia" <hi@book.example>', "a private server trusts its owners");
  env.DB.raw.prepare("DELETE FROM identities WHERE user_id = ?").run(o.id); // the account service's proof, not this copy's
  assert.equal(await guestSender({ ...own, SIGNUP: "open" }, row()), on.EMAIL_FROM);
  env.DB.raw.prepare("UPDATE users SET account_verified = 0 WHERE id = ?").run(o.id);
  assert.equal(await guestSender(hosted, row()), on.EMAIL_FROM, "not verified yet");
  person = { sub: "u_from", email: "u_from@example.com", email_verified: true, name: "Fia" } as any;
  await signIn();
  assert.equal(await guestSender(hosted, row()), '"Fia" <hi@book.example>');
  assert.equal((env.DB.raw.prepare("SELECT email FROM identities WHERE user_id = ? AND provider = 'account' AND email_verified = 1").get(o.id) as any).email, "u_from@example.com");
});

const GO = { kind: "redirect", url: "https://owner.example/thanks?from=book#top", pass: ["event", "start", "minutes"] };
const NOTE = { kind: "message", text: "Bring <b>last year's</b> plan.\nSee you soon.", links: [{ label: "Intake <form>", url: "https://owner.example/form" }] };

test("after booking, guests get the owner's message or page, and neither shows before they book", async () => {
  Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "Booking <hi@example.com>" });
  const o = await hoursOwner("u_after", "Ava");
  const mk = async (slug: string, a: object) => (await o.mcp("create_event_type", { slug, title: slug, minutes: 30, ...a, confirm: true })).out;
  const q = [{ kind: "short", label: "Secret", required: false }];
  assert.equal((await mk("plain", {})).after_booking, null);
  assert.equal((await mk("go", { after_booking: GO, questions: q })).after_booking.sends_to, "https://owner.example/thanks?from=book&event=go&start=2027-01-15T10%3A00%3A00.000Z&minutes=30#top");
  const note = await mk("note", { after_booking: NOTE });
  assert.deepEqual(note.after_booking, NOTE);
  await mk("ask", { after_booking: NOTE, requires_approval: true }); await mk("askgo", { after_booking: GO, requires_approval: true });
  assert.match((await o.mcp("update_event_type", { id: note.id, after_booking: { ...GO, pass: ["email"] } })).out, /Nothing about the guest/);
  assert.deepEqual((await o.mcp("update_event_type", { id: note.id, title: "Note" })).out.after_booking, NOTE, "other changes keep it");

  for (const slug of ["go", "note", "ask", "askgo"]) for (const path of [`/${o.handle}/${slug}`, `/${o.handle}/${slug}?embed=1`, `/${o.handle}`])
    assert.doesNotMatch(await (await browser().call("GET", path)).text(), /owner\.example|last year/, path);

  const slots = await slotsOf(o.handle, "plain", Date.now() + 86_400_000);
  const booked = async (slug: string, i: number, extra = {}) => (await (await bookAs(o.handle, slug, slots[i], { name: "Marker Smith", email: "marker@example.com", ...extra })).json()) as any;
  const page = async (r: any, more = "") => (await browser().call("GET", new URL(r.manage_url).pathname + more)).text();

  const plain = await booked("plain", 0);
  assert.ok(!("next" in plain) && !("note" in plain));

  const field = (await o.mcp("list_event_types")).out.find((e: any) => e.slug === "go").questions[0].id;
  const go = await booked("go", 1, { answers: { [field]: "Marker answer" } });
  assert.equal(go.next.go, true);
  const to = new URL(go.next.url);
  assert.equal(to.origin + to.pathname + to.hash, "https://owner.example/thanks#top");
  assert.deepEqual([...to.searchParams.keys()], ["from", "event", "start", "minutes"]);
  assert.equal(Date.parse(to.searchParams.get("start")!), slots[1]);
  assert.doesNotMatch(decodeURIComponent(go.next.url), new RegExp(`marker|${go.id}|${go.manage_url.split("/").at(-1)}`, "i"));
  assert.doesNotMatch(await page(go), /owner\.example/);

  const n = await booked("note", 2);
  assert.deepEqual(n.note, { text: NOTE.text, links: NOTE.links });
  const shown = await page(n);
  assert.match(shown, /Bring &#60;b&#62;last year/);
  assert.match(shown, /<a href="https:\/\/owner\.example\/form" target="_blank" rel="noopener">Intake &#60;form&#62;<\/a>/);

  const ask = await booked("ask", 3), askgo = await booked("askgo", 4);
  for (const r of [ask, askgo]) { assert.equal(r.pending, true); assert.ok(!("next" in r) && !("note" in r)); assert.doesNotMatch(await page(r), /owner\.example|last year/); }
  await o.mcp("approve_booking", { id: ask.id, confirm: true }); await o.mcp("approve_booking", { id: askgo.id, confirm: true });
  assert.match(await page(ask), /last year/);
  assert.doesNotMatch(await page(askgo), /owner\.example/);

  const moved = await browser().call("POST", "/api" + new URL(go.manage_url).pathname + "/reschedule", { json: { start: slots[8] } });
  assert.equal(moved.status, 200);
  assert.doesNotMatch(await moved.text(), /owner\.example/);
  const mine = await o.mcp("book", { slug: "go", start: slots[10], name: "Own", email: "own@example.com", confirm: true });
  assert.ok(!mine.error); assert.ok(!("next" in mine.out));

  const goId = (await o.mcp("list_event_types")).out.find((e: any) => e.slug === "go").id;
  const token = (await o.mcp("create_single_use_link", { event_type_id: goId })).out.token;
  assert.doesNotMatch(await (await browser().call("GET", "/once/" + token)).text(), /owner\.example/);
  const once = (await (await browser().call("POST", "/api/book", { json: { once: token, start: slots[12], name: "Gia", email: "gia@example.com" } })).json()) as any;
  assert.match(once.next.url, /^https:\/\/owner\.example\/thanks\?from=book&event=go/);

  await browser().call("POST", "/api" + new URL(n.manage_url).pathname + "/cancel", { json: {} });
  assert.doesNotMatch(await page(n), /last year/, "a cancelled booking has no next step");
  const { exportData } = await import("../account/account.ts");
  assert.deepEqual((await exportData(env, env.DB.raw.prepare("SELECT * FROM users WHERE id = ?").get(o.id)) as any).event_types.find((e: any) => e.slug === "note").after_booking, NOTE);
  assert.equal((await o.mcp("update_event_type", { id: goId, after_booking: null })).out.after_booking, null);

  // With no email and no invite, the page waits for the guest instead of moving on from their only manage link.
  delete env.RESEND_API_KEY;
  await o.mcp("update_event_type", { id: goId, after_booking: GO, confirm: true });
  const quiet = await booked("go", 14);
  assert.equal(quiet.next.go, false);
  assert.ok(quiet.manage_url);
});

test("get_insights needs an owner, and the dashboard and an agent get the same numbers", async () => {
  const o = await busyOwner("u_ins", "Ivy"), day = { from: new Date().toISOString().slice(0, 10), to: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10) };
  const viaMcp = (await o.mcp("get_insights", day)).out;
  assert.equal(viaMcp.bookings, 1);
  assert.deepEqual((await o.act("get_insights", day)).result, viaMcp);
  assert.equal((await browser().call("POST", "/api/action", { json: { tool: "get_insights", args: day } })).status, 401);
  const other = await owner("u_ins2", "Una");
  assert.match((await other.mcp("get_insights", { event_type_id: o.et.id })).out, /No event type/);
  assert.equal((await other.b.call("POST", "/api/action", { json: { tool: "get_insights", args: { event_type_id: o.et.id } } })).status, 404);
});

test("Platform: a token is taken only when Platform signed it for this app and it's in date", async () => {
  for (const bad of [{ aud: "https://other.test" }, { client_id: "other-web" }, { iss: "https://other.test" }, { exp: 1 }, { sub: "" }]) {
    claims = bad;
    const { back } = await signIn();
    assert.equal(back.status, 400, JSON.stringify(bad));
  }
  const now = Math.floor(Date.now() / 1000), good = { iss: ACCOUNT, aud: AUDIENCE, client_id: "booking-web", sub: "u_acc_1", iat: now, exp: now + 600 };
  const token = await accessToken(good);
  assert.equal((await verifyToken(env, token))?.sub, "u_acc_1");
  const [h, , s] = token.split(".");
  assert.equal(await verifyToken(env, `${h}.${Buffer.from(JSON.stringify({ ...good, sub: "u_acc_2" })).toString("base64url")}.${s}`), null, "changed after signing");
  assert.equal(await verifyToken(env, await accessToken(good, { typ: "cs-hook+jwt" })), null);
  assert.equal(await verifyToken(env, ""), null);
});

test("Platform: a sign-out there ends that sign-in here, the desktop app's too, and signing out everywhere ends agent tokens", async () => {
  const { b: first } = await signIn();
  const { b: second } = await signIn();
  const made = await (await first.call("POST", "/api/account", { json: { op: "create_token", name: "Agent" } })).json() as any;
  const open = async (b: any) => (await b.call("GET", "/dashboard")).status === 200;
  await P.revoke(env, "u_acc_1", { signedOutAt: null, sids: ["sid_1"] });
  assert.deepEqual([await open(first), await open(second)], [false, true]);
  const mcp = () => browser().call("POST", "/mcp", { bearer: made.result.token, json: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
  assert.equal((await mcp()).status, 200, "signing out one device keeps agent tokens");
  await P.revoke(env, "u_acc_1", { signedOutAt: Math.floor(Date.now() / 1000) + 5, sids: [] });
  assert.equal(await open(second), false);
  assert.equal((await mcp()).status, 401);
});

test("Platform: deleting and exporting an account, a plan change, and an AI assistant's permissions", async () => {
  entitlement = () => Response.json({ plan: { name: "Tiny" }, limits: { event_types: 1 } });
  await signIn();
  const owner = await P.assistantOwner(env, "u_acc_1");
  assert.equal(owner!.email, "Sam@Example.com");
  assert.equal(await P.assistantOwner(env, null), null);
  assert.equal(await P.assistantOwner(env, "u_nobody"), null);

  const call = (name: string) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name } });
  assert.equal(P.refusedTool(env, "booking:read", call("list_bookings")), null);
  assert.equal(P.refusedTool(env, "booking:read booking:write", call("delete_account")), null);
  assert.equal(P.refusedTool(env, "booking:read", { method: "tools/list" }), null);
  for (const name of ["delete_account", "export_data", "book"]) assert.ok(P.refusedTool(env, "booking:read", call(name)), name);

  env.DB.raw.exec("UPDATE users SET plan_at = 12345 WHERE account_sub = 'u_acc_1'");
  await P.planChanged(env, "u_acc_1");
  assert.equal(env.DB.raw.prepare("SELECT plan_at FROM users WHERE account_sub = 'u_acc_1'").get().plan_at, 0);

  const lines = (await new Response(await P.exportUser(env, "u_acc_1")).text()).trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.find((l) => l.type === "booking.profile").data.email, "Sam@Example.com");
  assert.equal(await new Response(await P.exportUser(env, "u_nobody")).text(), "");
  assert.deepEqual(await P.deleteUser(env, "u_acc_1"), { done: true });
  assert.deepEqual(await P.deleteUser(env, "u_acc_1"), { done: true }, "safe to repeat");
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM users WHERE account_sub = 'u_acc_1'").get().n, 0);
});

test("Platform: signing out ends that sign-in there, everywhere means every app, and a sign-out landing mid sign-in wins", async () => {
  const { b: one } = await signIn();
  const { b: two } = await signIn();
  const stored = () => env.DB.raw.prepare("SELECT platform_refresh AS r FROM sessions").all().map((s: any) => s.r);
  assert.ok(stored().every((r: string) => r && !["r1", "r2"].includes(r)), "kept sealed");
  await one.call("POST", "/logout");
  assert.deepEqual(env.PLATFORM.asked, ["revoke r1"]);
  await two.call("POST", "/logout?all=1");
  assert.equal(env.PLATFORM.asked[1], "signOutEverywhere access-for-r2");
  assert.equal(stored().length, 0);
  env.PLATFORM.live = false;
  const { back } = await signIn();
  assert.equal(back.status, 400);
  assert.equal(stored().length, 0, "no session is left behind");
});

test("Platform: only the signed-in person lists and disconnects assistants or deletes the account, never an agent token", async () => {
  const { b } = await signIn();
  const op = (who: any, json: object, opts = {}) => who.call("POST", "/api/account", { json, ...opts });
  const result = async (json: object) => ((await (await op(b, json)).json()) as any).result;
  assert.equal((await result({ op: "assistants" }))[0].name, "Claude");
  assert.deepEqual(await result({ op: "disconnect_assistant", client_id: "c1" }), { disconnected: 1 });
  assert.deepEqual(await result({ op: "delete_account" }), { status: "deleting" });
  assert.equal(env.PLATFORM.asked[0], "deleteAccount access-for-r1++", "each rotated refresh token is the one used next");
  const token = (await result({ op: "create_token", name: "Agent" })).token;
  assert.equal((await op(browser(), { op: "delete_account" }, { bearer: token })).status, 401);
});

test("Platform: a delete that Calvio's part would block is refused before Platform starts it", async () => {
  const { b } = await signIn();
  const id = env.DB.raw.prepare("SELECT id FROM users WHERE account_sub = 'u_acc_1'").get().id;
  env.DB.raw.exec("INSERT INTO users (id, handle, name, email, timezone) VALUES ('u_mate', 'mate', 'Mate', 'mate@example.com', 'UTC')");
  env.DB.raw.prepare("INSERT INTO teams (id, name, owner_id, created_at) VALUES ('t1', 'Studio', ?, 0)").run(id);
  env.DB.raw.exec("INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES ('t1', 'u_mate', 'member', 0)");
  const res = await b.call("POST", "/api/account", { json: { op: "delete_account" } });
  assert.equal(res.status, 409);
  assert.match(((await res.json()) as any).error, /Other people are in your team Studio/);
  assert.deepEqual(env.PLATFORM.asked, [], "Platform was never asked");
});

test("Platform: calls at the same moment never send one refresh token twice, which would end the session", async () => {
  const { b } = await signIn();
  const platform = globalThis.fetch, sent: string[] = [];
  let lost = false;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const f = new URLSearchParams(String(init?.body));
    if (f.get("grant_type") !== "refresh_token") return platform(input, init);
    sent.push(f.get("refresh_token")!);
    await new Promise((r) => setTimeout(r, 30));
    if (lost) throw new Error("timed out after Platform rotated it");
    return platform(input, init);
  }) as typeof fetch;
  const op = () => b.call("POST", "/api/account", { json: { op: "assistants" } });
  assert.deepEqual((await Promise.all([op(), op(), op()])).map((r: Response) => r.status), [200, 200, 200]);
  assert.equal(new Set(sent).size, sent.length, sent.join());

  // An answer that never arrives leaves that token unused for good: sign in again, rather than lose the session.
  lost = true;
  assert.notEqual((await op()).status, 200);
  lost = false;
  assert.equal((await op()).status, 403);
  assert.equal(new Set(sent).size, sent.length, sent.join());
  assert.equal((await b.call("GET", "/dashboard")).status, 200);
  // Signing out everywhere can't quietly become signing out here.
  assert.equal((await b.call("POST", "/logout?all=1")).status, 403);
  globalThis.fetch = platform;
});

test("Platform: an account deleted there is never made again, and one deleted here comes back only by signing in", async () => {
  const { deleteAccount } = await import("../account/account.ts");
  await signIn();
  const rows = () => env.DB.raw.prepare("SELECT COUNT(*) AS n FROM users WHERE account_sub = 'u_acc_1'").get().n;
  // Only Calvio's data, by its own delete tool: an assistant doesn't bring it back, the person can.
  await deleteAccount(env, (await P.assistantOwner(env, "u_acc_1"))!);
  assert.equal(await P.assistantOwner(env, "u_acc_1"), null);
  assert.equal(rows(), 0);
  assert.equal((await signIn()).back.status, 200);
  assert.ok(await P.assistantOwner(env, "u_acc_1"));
  // The store account: nothing brings it back.
  await P.deleteUser(env, "u_acc_1");
  assert.equal(await P.assistantOwner(env, "u_acc_1"), null);
  assert.equal((await signIn()).back.status, 400);
  assert.equal(rows(), 0);
});

test("Platform: signing out everywhere stops the Zapier key and its Zaps too", async () => {
  const { b } = await signIn();
  const made = ((await (await b.call("POST", "/api/account", { json: { op: "create_zapier_key" } })).json()) as any).result;
  env.DB.raw.prepare("INSERT INTO webhooks (id, user_id, url, events, secret, token_id, created_at) SELECT 'wh_z', user_id, 'https://hooks.zapier.com/x', '[]', 'x', id, 0 FROM mcp_tokens WHERE id = ?").run(made.id);
  await P.revoke(env, "u_acc_1", { signedOutAt: Math.floor(Date.now() / 1000) + 5, sids: [] });
  const left = (t: string) => env.DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
  assert.deepEqual([left("mcp_tokens"), left("webhooks")], [0, 0]);
});

test("Platform: it's asked before an export or a new key, so an ended sign-in gets neither", async () => {
  const { b } = await signIn();
  const asks = [["/api/account", { op: "create_token", name: "Agent" }], ["/api/account", { op: "create_zapier_key" }], ["/api/action", { tool: "export_data" }]] as const;
  env.PLATFORM.live = false;
  for (const [path, json] of asks) assert.equal((await b.call("POST", path, { json })).status, 403, JSON.stringify(json));
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM mcp_tokens").get().n, 0);
  env.PLATFORM.live = true;
  for (const [path, json] of asks) assert.equal((await b.call("POST", path, { json })).status, 200, JSON.stringify(json));
});

test("Platform: a limit a plan leaves out is none at all, never unlimited", async () => {
  entitlement = () => Response.json({ plan: { name: "Tiny" }, limits: { event_types: 2, bookings_per_month: 1_000_000_000 } });
  env.PLATFORM.whole = false;
  await signIn();
  const owner = (await P.assistantOwner(env, "u_acc_1"))!;
  const { planReport } = await import("../plan/plan.ts");
  const meters = ((await planReport(env, owner)) as any).meters as { meter: string; limit: number | null }[];
  const as = (m: string) => (m === "event_types" ? 2 : m === "bookings_per_month" ? null : 0);
  assert.deepEqual(meters.filter((m) => m.limit !== as(m.meter)), []);
});

test("Platform: a delete another app holds back says why, or where to read why", async () => {
  const { b } = await signIn();
  const answered = async (answer: object) => {
    env.PLATFORM.deleteAccount = async () => answer;
    const res = await b.call("POST", "/api/account", { json: { op: "delete_account" } });
    return [res.status, ((await res.json()) as any).error];
  };
  assert.deepEqual(await answered({ status: "not_yet", reason: "Close the other one first." }), [409, "Close the other one first."]);
  assert.deepEqual(await answered({ status: "not_yet" }), [409, `Nothing was deleted. One of your apps needs something from you first. ${ACCOUNT}/account/delete says which.`]);
});

const allowing = (trialAvailable?: unknown) => () => Response.json({ plan: null, limits: {}, upgrade_url: null, trialAvailable });

test("a hosted sign-in asks Platform to start the trial, and a Platform that can't still signs in", async () => {
  entitlement = allowing(true);
  const { back } = await signIn();
  assert.equal(back.status, 200);
  assert.deepEqual(env.PLATFORM.trials, ["u_acc_1"]);
  // A trial still to be had is asked for again, so a failed first ask is made good.
  env.PLATFORM.startTrial = async () => { throw new Error("down"); };
  const real = console.error;
  console.error = () => {};
  try { assert.equal((await signIn()).back.status, 200); } finally { console.error = real; }
});

/** Signs in as a new host while Platform refuses the first `fails` asks to start the trial, then reads the plan. */
async function readAfter(fails: number) {
  // As Platform answers: a trial is available until one has started.
  entitlement = () => Response.json({ plan: null, limits: {}, upgrade_url: null, trialAvailable: env.PLATFORM.trials.length === 0 });
  let asked = 0;
  const start = env.PLATFORM.startTrial.bind(env.PLATFORM);
  env.PLATFORM.startTrial = async (sub: string) => { if (++asked <= fails) throw new Error("down"); return start(sub); };
  const real = console.error;
  console.error = () => {};
  try {
    const { b } = await signIn();
    const plan = (await (await b.call("POST", "/api/action", { json: { tool: "get_plan" } })).json()) as any;
    return { asked, plan: plan.result ?? plan };
  } finally { console.error = real; }
}

test("a trial that failed to start at sign-in is asked for again when the plan is read", async () => {
  const { asked, plan } = await readAfter(1);
  assert.equal(asked, 2);
  assert.deepEqual(env.PLATFORM.trials, ["u_acc_1"]);
  assert.equal(plan.trial_available, false, "the answer is the one from after the start");
});

test("a second ask that fails keeps Platform's answer, and doesn't count it as down", async () => {
  const { asked, plan } = await readAfter(2);
  assert.equal(asked, 2);
  assert.equal(plan.trial_available, true);
  assert.ok(!JSON.parse(env.DB.raw.prepare("SELECT plan_json FROM users").get().plan_json as string).down);
});

test("a Platform that goes silent on a trial start holds the plan for 2 seconds, not 5", async () => {
  entitlement = allowing(true);
  const start = env.PLATFORM.startTrial.bind(env.PLATFORM), real = console.error;
  env.PLATFORM.startTrial = async () => { throw new Error("down"); };
  console.error = () => {};
  const hold = setInterval(() => {}, 100); // the time limit's own timer doesn't keep the test runner alive
  try {
    const { b } = await signIn();
    env.PLATFORM.startTrial = () => new Promise(() => {});
    const from = performance.now(); // tests above move Date.now
    assert.equal((await b.call("POST", "/api/action", { json: { tool: "get_plan" } })).status, 200);
    assert.ok(performance.now() - from < 3_000, `${performance.now() - from} ms`);
  } finally { clearInterval(hold); console.error = real; env.PLATFORM.startTrial = start; }
});

test("a guest never waits on a trial start", async () => {
  entitlement = allowing(true);
  const start = env.PLATFORM.startTrial.bind(env.PLATFORM), real = console.error;
  let asked = 0;
  env.PLATFORM.startTrial = async () => { asked++; throw new Error("down"); };
  console.error = () => {};
  try {
    await signIn();
    asked = 0;
    env.DB.raw.prepare("UPDATE users SET plan_at = 0").run();
    const { needRoom } = await import("../plan/plan.ts");
    await needRoom(env, env.DB.raw.prepare("SELECT * FROM users").get() as any, "bookings_per_month", { guest: true }).catch(() => {});
    assert.equal(asked, 0);
  } finally { console.error = real; env.PLATFORM.startTrial = start; }
});

test("no trial is started for someone with a seat or a plan, or when Platform doesn't say one is available", async () => {
  for (const said of [false, undefined, "true", 1]) {
    entitlement = allowing(said);
    assert.equal((await signIn()).back.status, 200);
    assert.deepEqual(env.PLATFORM.trials, [], String(said));
  }
});

test("an assistant connected before the first sign-in starts the trial, once, for a new owner", async () => {
  entitlement = allowing(true);
  env.PLATFORM.user = async () => ({ id: "u_acc_1", email: "sam@example.com", name: "Sam", emailVerified: true });
  assert.ok(await P.assistantOwner(env, "u_acc_1"));
  assert.deepEqual(env.PLATFORM.trials, ["u_acc_1"]);
  assert.ok(await P.assistantOwner(env, "u_acc_1"));
  assert.deepEqual(env.PLATFORM.trials, ["u_acc_1"]);
});

test("the new plan shows at once after a sign-in starts the trial", async () => {
  entitlement = allowing(true);
  await signIn();
  env.DB.raw.prepare("UPDATE users SET plan_at = ?, plan_json = ?").run(Date.now(), JSON.stringify({ name: null, limits: { event_types: 0 }, upgrade_url: null }));
  await signIn();
  assert.equal(env.DB.raw.prepare("SELECT plan_at FROM users").get().plan_at, 0);
});

test("a self-run server never asks for a trial or shows a link to a plan", async () => {
  delete env.ACCOUNT_URL;
  const b = browser();
  const made = await b.call("POST", "/auth/setup", { json: { name: "Sam", email: "sam@example.com", password: "long-enough-password", code: "owner-key" }, origin: ORIGIN });
  assert.equal(made.status, 200, await made.clone().text());
  const report = ((await (await b.call("POST", "/api/action", { json: { tool: "get_plan", args: {} }, origin: ORIGIN })).json()) as any).result;
  assert.deepEqual([env.PLATFORM.trials, report.plan, report.manage_url, report.team_url], [[], null, undefined, undefined]);
});

test("the plan report links to managing the plan and the team's seats", async () => {
  const { b } = await signIn();
  entitlement = () => Response.json({ plan: { id: "test", name: "Test" }, limits: {}, upgrade_url: null });
  const report = ((await (await b.call("POST", "/api/action", { json: { tool: "get_plan", args: {} }, origin: ORIGIN })).json()) as any).result;
  assert.deepEqual([report.manage_url, report.team_url], [ACCOUNT + "/billing/portal?app=booking", ACCOUNT + "/account/team?app=booking"]);
});

test("get_plan says a plan is on trial and when it ends, and copes with an answer kept before that", async () => {
  const end = "2027-01-09T18:30:00.000Z";
  entitlement = () => Response.json({ plan: { name: "Medium" }, limits: {}, status: "trialing", period: { start: "2026-12-26T18:30:00.000Z", end } });
  const o = await busyOwner("u_plan_trial", "Tia");
  env.DB.raw.prepare("UPDATE users SET plan_at = 0 WHERE id = ?").run(o.id);
  const report = (await o.act("get_plan")).result;
  assert.deepEqual([report.status, report.period_end], ["trialing", end]);
  env.DB.raw.prepare("UPDATE users SET plan_json = ?, plan_at = ? WHERE id = ?").run(JSON.stringify({ name: "Medium", limits: {}, upgrade_url: null }), Date.now(), o.id);
  const old = (await o.act("get_plan")).result;
  assert.deepEqual([old.plan, old.status, old.period_end], ["Medium", undefined, undefined]);
});

/** Signs in a new host whose trial failed to start, so the next read of the plan would ask again. */
async function noTrialYet(during: (b: Awaited<ReturnType<typeof signIn>>["b"], asks: () => number) => Promise<void>) {
  const { startTrial, allowance } = env.PLATFORM, real = console.error;
  let asks = 0;
  entitlement = () => Response.json({ plan: null, limits: {}, upgrade_url: null, trialAvailable: env.PLATFORM.trials.length === 0 });
  env.PLATFORM.startTrial = async () => { asks++; throw new Error("down"); };
  console.error = () => {};
  const hold = setInterval(() => {}, 100); // the time limits' own timers don't keep the test runner alive
  try {
    const { b } = await signIn();
    asks = 0;
    await during(b, () => asks);
  } finally { clearInterval(hold); console.error = real; Object.assign(env.PLATFORM, { startTrial, allowance }); }
}
const readPlanAt = async (b: Awaited<ReturnType<typeof signIn>>["b"]) => {
  const from = performance.now();
  const plan = (await (await b.call("POST", "/api/action", { json: { tool: "get_plan" } })).json() as any).result;
  return { plan, ms: performance.now() - from };
};

test("a silent Platform holds the plan once, with no trial ask on top", () => noTrialYet(async (b, asks) => {
  await readPlanAt(b); // an answer is kept, with the trial still open
  const before = asks();
  env.DB.raw.prepare("UPDATE users SET plan_at = 0").run();
  env.PLATFORM.allowance = () => new Promise(() => {});
  const first = await readPlanAt(b), next = await readPlanAt(b);
  assert.ok(first.ms < 6_000, `${first.ms} ms`);
  assert.ok(next.ms < 1_000, `${next.ms} ms`);
  assert.equal(asks(), before);
}));

test("a trial that starts while the plan can't be read again holds the answer 2 seconds", () => noTrialYet(async (b) => {
  const allowance = env.PLATFORM.allowance.bind(env.PLATFORM);
  let reads = 0;
  env.PLATFORM.startTrial = async () => ({}) as any;
  env.PLATFORM.allowance = (sub: string) => (++reads > 2 ? new Promise(() => {}) : allowance(sub));
  env.DB.raw.prepare("UPDATE users SET plan_at = 0").run();
  const { plan, ms } = await readPlanAt(b);
  assert.ok(ms < 3_000, `${ms} ms`);
  assert.equal(plan.trial_available, true, "the last answer stands");
}));

test("a trial start that landed late is seen at the next read", () => noTrialYet(async (b) => {
  await readPlanAt(b);
  env.PLATFORM.trials.push("u_acc_1");
  assert.equal((await readPlanAt(b)).plan.trial_available, false);
}));

test("an assistant reading the plan starts no trial", () => noTrialYet(async (_b, asks) => {
  const { runTool } = await import("../assistant/mcp.ts");
  await runTool(env, env.DB.raw.prepare("SELECT * FROM users").get() as any, "get_plan", {}, false);
  assert.equal(asks(), 0);
}));

test("Platform: a refresh it turns away for now keeps the sign-in for the next try", async () => {
  const { b } = await signIn();
  const platform = globalThis.fetch;
  let down = true;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
    down && new URLSearchParams(String(init?.body)).get("grant_type") === "refresh_token" ? Response.json({ error: "temporarily_unavailable" }, { status: 503 }) : platform(input, init)) as typeof fetch;
  const op = () => b.call("POST", "/api/account", { json: { op: "assistants" } });
  assert.equal((await op()).status, 503);
  down = false;
  assert.equal((await op()).status, 200, "the same refresh token is still there");
  globalThis.fetch = platform;
});
