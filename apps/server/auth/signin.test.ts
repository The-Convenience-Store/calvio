import { changed } from "../test/d1.fake.ts";
import { removeMethod } from "./sign-in-methods.ts";
import { test, beforeEach, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import worker from "../index.ts";
import { isLocal } from "./signin.ts";
import { report, TELEMETRY_URL } from "../telemetry/telemetry.ts";

// Self-hosted sign-in, each method tried the way an attacker would: wrong browser, replayed codes, forged tokens.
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
let base = ORIGIN; // where browser() sends requests
const page = `<html><title>%TITLE%</title><script id="config" type="application/json">%CONFIG%</script></html>`;
const enc = new TextEncoder();
const b64u = (b: Uint8Array | ArrayBuffer) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("base64url");
const cat = (...parts: (Uint8Array | number[])[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { out.set(p, i); i += p.length; } return out; };
const sha = async (b: Uint8Array | string) => new Uint8Array(await crypto.subtle.digest("SHA-256", typeof b === "string" ? enc.encode(b) : b));

let env: any;
let mails: { to: string; text: string }[];
let google: Record<string, unknown>;
let github: { user: Record<string, unknown>; emails: Record<string, unknown>[] };
let tokenForms: URLSearchParams[];
let idToken: () => Promise<string>;
let jwks: JsonWebKey[];

beforeEach(() => {
  base = ORIGIN;
  env = {
    DB: testDb(), APP_NAME: "Calvio", OWNER_TOKEN: "setup-code-123", OWNER_HANDLE: "sam", LINK_KEY: "link-key",
    ASSETS: { fetch: async () => new Response(page) },
  };
  mails = [];
  tokenForms = [];
  google = { sub: "g1", email: "sam@example.com", hd: "example.com", email_verified: true, name: "Sam" };
  github = { user: { id: 77, login: "octo", name: "Octo" }, emails: [{ email: "octo@example.com", primary: true, verified: true }] };
  jwks = [];
  idToken = async () => "";
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://api.resend.com/emails") { const m = JSON.parse(String(init!.body)); mails.push({ to: m.to[0], text: m.text }); return Response.json({ id: "e" }); }
    if (url === "https://oauth2.googleapis.com/token" || url === "https://github.com/login/oauth/access_token" || url === "https://idp.test/token") {
      const f = new URLSearchParams(String(init!.body));
      tokenForms.push(f);
      return f.get("code") === "good" ? Response.json({ access_token: "at", id_token: await idToken() }) : Response.json({ error: "bad_verification_code" });
    }
    if (url === "https://www.googleapis.com/oauth2/v3/userinfo") return Response.json(google);
    if (url === "https://api.github.com/user") return Response.json(github.user);
    if (url === "https://api.github.com/user/emails") return Response.json(github.emails);
    if (url === "https://idp.test/.well-known/openid-configuration")
      return Response.json({ issuer: "https://idp.test", authorization_endpoint: "https://idp.test/authorize", token_endpoint: "https://idp.test/token", jwks_uri: "https://idp.test/jwks" });
    if (url === "https://idp.test/jwks" || url === "https://made-up-7q.cloudflareaccess.com/cdn-cgi/access/certs") return Response.json({ keys: jwks });
    throw new Error("unexpected fetch " + url);
  }) as typeof fetch;
});

function browser() {
  const jar: Record<string, string> = {};
  return {
    jar,
    async call(method: string, path: string, opts: { form?: Record<string, string>; json?: unknown; bearer?: string; origin?: string | null; headers?: Record<string, string> } = {}) {
      const headers: Record<string, string> = { ...opts.headers };
      // The page's own calls come from this site, as a browser sends them.
      const origin = opts.origin === undefined ? (method === "POST" ? base : undefined) : opts.origin;
      if (origin) headers.origin = origin;
      const cookie = Object.entries(jar).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join("; ");
      if (cookie) headers.cookie = cookie;
      if (opts.bearer) headers.authorization = "Bearer " + opts.bearer;
      if (opts.json !== undefined) headers["content-type"] = "application/json";
      const body = opts.form ? new URLSearchParams(opts.form) : opts.json !== undefined ? JSON.stringify(opts.json) : undefined;
      const jobs: Promise<unknown>[] = [];
      const res = await worker.fetch(new Request(base + path, { method, headers, body, redirect: "manual" }), env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as any);
      await Promise.all(jobs);
      for (const c of res.headers.getSetCookie()) { const [kv] = c.split(";"); const i = kv.indexOf("="); jar[kv.slice(0, i)] = kv.slice(i + 1); }
      return res;
    },
  };
}

const config = async (res: Response) => JSON.parse((await res.text()).match(/application\/json">(.*)<\/script>/)![1]);
const me = async (b: ReturnType<typeof browser>) => ((await (await b.call("POST", "/api/action", { json: { tool: "get_profile" } })).json()) as any).result;
const account = async (b: ReturnType<typeof browser>, op: string, args: Record<string, unknown> = {}) => b.call("POST", "/api/account", { json: { op, ...args } });
const count = (sql: string) => (env.DB.raw.prepare(sql).get() as any).n as number;

/** The operator sets the server up; gives back their browser. */
async function setUp(email = "sam@example.com") {
  const b = browser();
  const r = await b.call("POST", "/auth/setup", { json: { code: "setup-code-123", email, password: "correct horse battery" } });
  assert.equal(r.status, 200, await r.clone().text());
  return b;
}

/** A provider's whole round trip in one browser. `query` "link" adds it to the signed-in owner instead. */
async function oauth(name: string, b = browser(), code = "good", desktop = "", query = "") {
  // The desktop app's sign-in starts with a click on the sign-in page, a POST from this site.
  const start = desktop ? await b.call("POST", `/auth/${name}/start`, { form: { desktop } }) : await b.call("GET", `/auth/${name}/start${query ? "?" + query : ""}`);
  assert.equal(start.status, 303, await start.clone().text());
  const to = new URL(start.headers.get("location")!);
  const back = await b.call("GET", `/auth/${name}/callback?code=${code}&state=${to.searchParams.get("state")}`);
  return { b, to, back };
}

test("setup: the code is needed, works once, keeps the old owner's data, and nothing else signs in before it", async () => {
  env.DB.raw.exec(`INSERT INTO users (id, handle, name, email, timezone) VALUES ('u_old', 'sam', 'Sam', '', 'Asia/Kolkata')`);
  env.GOOGLE_CLIENT_ID = "gid"; env.GOOGLE_CLIENT_SECRET = "gsecret"; env.ALLOWED_EMAILS = "@example.com";
  const cfg = await config(await browser().call("GET", "/login"));
  assert.equal(cfg.signin.setup, true);
  assert.deepEqual(cfg.signin.methods, { google: true, github: false, password: true, passkey: true, magic: false, company: null, cloudflare: false });

  // Before setup a stranger on the allow list still can't get in, by any method.
  assert.equal((await oauth("google").catch(() => null)), null);
  assert.equal((await browser().call("POST", "/auth/password", { json: { email: "sam@example.com", password: "x" } })).status, 409);
  assert.equal((await browser().call("POST", "/auth/signup", { json: { email: "eve@example.com", password: "long enough pw" } })).status, 400);

  const wrong = await browser().call("POST", "/auth/setup", { json: { code: "setup-code-12", email: "sam@example.com", password: "correct horse battery" } });
  assert.equal(wrong.status, 400);
  assert.equal((await browser().call("POST", "/auth/setup", { json: { code: "setup-code-123", email: "sam@example.com", password: "x" }, origin: "https://evil.test" })).status, 403);
  const b = await setUp();
  const profile = await me(b);
  assert.deepEqual([profile.handle, profile.timezone, profile.email], ["sam", "Asia/Kolkata", "sam@example.com"]);
  assert.equal(count("SELECT COUNT(*) AS n FROM users"), 1);
  assert.equal((await browser().call("POST", "/auth/setup", { json: { code: "setup-code-123", email: "x@example.com", password: "correct horse battery" } })).status, 409, "only once");
  assert.equal((await config(await browser().call("GET", "/login"))).signin.setup, false);
});

test("setup tries are limited per address, so the code can't be guessed", async () => {
  for (let i = 0; i < 5; i++) await browser().call("POST", "/auth/setup", { json: { code: "guess" + i, email: "a@example.com", password: "long enough pw" } });
  const r = await browser().call("POST", "/auth/setup", { json: { code: "setup-code-123", email: "a@example.com", password: "long enough pw" } });
  assert.equal(r.status, 429);
});

test("password: signs in with the right one only, answers a wrong email the same, and stops after too many tries", async () => {
  await setUp();
  assert.equal((await browser().call("POST", "/auth/password", { json: { email: "sam@example.com", password: "wrong password" } })).status, 400);
  const nobody = await browser().call("POST", "/auth/password", { json: { email: "nobody@example.com", password: "wrong password" } });
  assert.equal(nobody.status, 400);
  assert.equal(((await nobody.json()) as any).error, "That email and password don't match.");
  const b = browser();
  const ok = await b.call("POST", "/auth/password", { json: { email: " Sam@Example.com ", password: "correct horse battery" } });
  assert.equal(((await ok.json()) as any).to, "/dashboard");
  assert.match(ok.headers.get("set-cookie")!, /owner_session=.*SameSite=Strict/);
  assert.equal((await me(b)).handle, "sam");
  // A form on another site, or one that isn't JSON, can't sign a visitor in.
  assert.equal((await browser().call("POST", "/auth/password", { json: { email: "sam@example.com", password: "correct horse battery" }, origin: "https://evil.test" })).status, 403);
  assert.equal((await browser().call("POST", "/auth/password", { form: { email: "sam@example.com", password: "correct horse battery" } })).status, 415);
  const stored = env.DB.raw.prepare("SELECT hash FROM passwords").get().hash as string;
  assert.match(stored, /^pbkdf2-sha256\$100000\$[\w-]{22}\$[\w-]{43}$/);

  for (let i = 0; i < 10; i++) await browser().call("POST", "/auth/password", { json: { email: "sam@example.com", password: "guess " + i } });
  const locked = await browser().call("POST", "/auth/password", { json: { email: "sam@example.com", password: "correct horse battery" } });
  assert.equal(locked.status, 429, "ten wrong tries per email from one address in 15 minutes");
  // A stranger's wrong guesses don't lock the owner out from somewhere else.
  const elsewhere = await browser().call("POST", "/auth/password", { json: { email: "sam@example.com", password: "correct horse battery" }, headers: { "cf-connecting-ip": "198.51.100.1" } });
  assert.equal(elsewhere.status, 200);
});

test("sign-up without email: only listed addresses, never a whole domain, never one already taken, and it stays unproven", async () => {
  await setUp();
  env.ALLOWED_EMAILS = "ana@example.com, @corp.test";
  const signUp = (email: string) => browser().call("POST", "/auth/signup", { json: { email, password: "ana's long password", name: "Ana" } });
  const refusal = async (email: string) => { const r = await signUp(email); assert.equal(r.status, 400, email); return ((await r.json()) as any).error; };
  const unlisted = await refusal("eve@example.com");
  assert.equal(await refusal("bob@corp.test"), unlisted, "a domain entry needs a proven email");
  env.ALLOWED_EMAILS += ", sam@example.com";
  assert.equal(await refusal("sam@example.com"), unlisted, "taken answers like not listed, so the list can't be read off the form");
  const ok = await signUp("ana@example.com");
  assert.equal(((await ok.json()) as any).to, "/dashboard");
  assert.equal(env.DB.raw.prepare("SELECT email_verified AS v FROM identities WHERE subject = 'ana@example.com'").get().v, 0);
  assert.equal((await signUp("ana@example.com")).status, 400);
});

test("an unproven password account never takes over or blocks the same email proven through Google", async () => {
  await setUp();
  env.GOOGLE_CLIENT_ID = "gid"; env.GOOGLE_CLIENT_SECRET = "gsecret"; env.ALLOWED_EMAILS = "bob@example.com";
  // Someone signs up as Bob without proving it.
  const squatter = browser();
  await squatter.call("POST", "/auth/signup", { json: { email: "bob@example.com", password: "i am not bob at all" } });
  const squatterId = env.DB.raw.prepare("SELECT user_id FROM identities WHERE subject = 'bob@example.com'").get().user_id;

  google = { sub: "g-bob", email: "bob@example.com", hd: "example.com", email_verified: true, name: "Bob" };
  const { b } = await oauth("google");
  const bobId = env.DB.raw.prepare("SELECT user_id FROM identities WHERE provider = 'google'").get().user_id;
  assert.notEqual(bobId, squatterId, "a separate account, not merged into the squatter's");
  // Bob sets a password for his proven email; the squatter's claim on it goes.
  const set = await account(b, "set_password", { password: "bob's real password" });
  assert.deepEqual(((await set.json()) as any).result, { set: true, email: "bob@example.com" });
  assert.equal((await browser().call("POST", "/auth/password", { json: { email: "bob@example.com", password: "i am not bob at all" } })).status, 400);
  const back = browser();
  await back.call("POST", "/auth/password", { json: { email: "bob@example.com", password: "bob's real password" } });
  assert.equal((await me(back)).handle, (await me(b)).handle);
  // Changing it needs the current one.
  assert.equal((await account(b, "set_password", { password: "another long one", current: "wrong" })).status, 400);
  assert.equal((await account(b, "set_password", { password: "another long one", current: "bob's real password" })).status, 200);
});

test("Google: needs this browser's state and a verified email, joins the account with that proven email, and finishes in the desktop app", async () => {
  const owner = await setUp();
  env.GOOGLE_CLIENT_ID = "gid"; env.GOOGLE_CLIENT_SECRET = "gsecret";
  // The setup email isn't proven, so the owner adds Google in Settings; that proves it too.
  assert.equal((await browser().call("GET", "/auth/google/start?link")).headers.get("location"), "/login", "adding needs a session");
  const { to, back } = await oauth("google", owner, "good", "", "link");
  assert.match(await back.text(), /dashboard#settings/);
  assert.equal(count("SELECT COUNT(*) AS n FROM identities WHERE provider = 'password' AND email_verified = 1"), 1);
  const { b } = await oauth("google");
  assert.equal(to.origin + to.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(to.searchParams.get("scope"), "openid email profile");
  assert.equal(to.searchParams.get("redirect_uri"), ORIGIN + "/auth/google/callback");
  assert.equal(to.searchParams.get("code_challenge_method"), "S256");
  assert.equal(createHash("sha256").update(tokenForms[0].get("code_verifier")!).digest("base64url"), to.searchParams.get("code_challenge"));
  assert.equal(back.status, 200);
  assert.equal((await me(b)).handle, "sam");
  assert.equal(count("SELECT COUNT(*) AS n FROM users"), 1);

  // The state from another browser, or used twice, doesn't work.
  const first = await browser().call("GET", "/auth/google/start");
  const state = new URL(first.headers.get("location")!).searchParams.get("state");
  assert.equal((await browser().call("GET", `/auth/google/callback?code=good&state=${state}`)).status, 400);
  const replay = await oauth("google");
  assert.equal((await replay.b.call("GET", `/auth/google/callback?code=good&state=${replay.to.searchParams.get("state")}`)).status, 400);

  google = { sub: "g2", email: "sam@example.com", hd: "example.com", email_verified: false, name: "Not Sam" };
  const unverified = await oauth("google");
  assert.equal(unverified.back.status, 400);
  assert.match(await unverified.back.text(), /isn't verified/);
  google = { sub: "g3", email: "stranger@example.com", hd: "example.com", email_verified: true };
  assert.match(await (await oauth("google")).back.text(), /doesn't make new ones/, "not allowed: no account made");
  assert.equal(count("SELECT COUNT(*) AS n FROM users"), 1);

  google = { sub: "g1", email: "sam@example.com", hd: "example.com", email_verified: true };
  const verifier = "v".repeat(43);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const desk = await oauth("google", browser(), "good", `51234.${challenge}`);
  const loop = new URL(desk.back.headers.get("location")!);
  assert.equal(loop.origin, "http://127.0.0.1:51234");
  assert.equal(desk.b.jar.owner_session, undefined);
  const { token } = await (await browser().call("POST", "/auth/desktop", { json: { code: loop.searchParams.get("code"), verifier }, origin: null })).json() as any;
  assert.match(token, /^[\w-]{43}$/);
});

test("GitHub: signs in with the primary email only when GitHub verified it", async () => {
  await setUp();
  env.GITHUB_CLIENT_ID = "ghid"; env.GITHUB_CLIENT_SECRET = "ghsecret"; env.ALLOWED_EMAILS = "octo@example.com";
  github.emails = [{ email: "other@example.com", primary: false, verified: true }, { email: "octo@example.com", primary: true, verified: false }];
  assert.match(await (await oauth("github")).back.text(), /isn't verified/);
  github.emails[1].verified = true;
  const { b, to } = await oauth("github");
  assert.equal(to.origin + to.pathname, "https://github.com/login/oauth/authorize");
  const p = await me(b);
  assert.equal(p.email, "octo@example.com");
  assert.equal(env.DB.raw.prepare("SELECT subject FROM identities WHERE provider = 'github'").get().subject, "77");
  assert.equal((await oauth("github", browser(), "bad")).back.status, 400);
});

/** Signs claims with a fresh key the fake provider publishes. */
async function signer(alg: "RS256" | "ES256" = "RS256") {
  const params = alg === "RS256" ? { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" } : { name: "ECDSA", namedCurve: "P-256" };
  const pair = (await crypto.subtle.generateKey(params, true, ["sign", "verify"])) as CryptoKeyPair;
  jwks.push({ ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k" + jwks.length } as JsonWebKey);
  const kid = "k" + (jwks.length - 1);
  return async (claims: Record<string, unknown>, header: Record<string, unknown> = {}) => {
    const h = b64u(enc.encode(JSON.stringify({ alg, kid, typ: "JWT", ...header }))), p = b64u(enc.encode(JSON.stringify(claims)));
    const sig = await crypto.subtle.sign(alg === "RS256" ? "RSASSA-PKCS1-v1_5" : { name: "ECDSA", hash: "SHA-256" }, pair.privateKey, enc.encode(h + "." + p));
    return `${h}.${p}.${b64u(sig)}`;
  };
}

test("company login: hidden unless configured, and its ID token's signature, issuer, audience, expiry and nonce all count", async () => {
  await setUp();
  assert.equal((await config(await browser().call("GET", "/login"))).signin.methods.company, null);
  Object.assign(env, { OIDC_ISSUER: "https://idp.test", OIDC_CLIENT_ID: "calvio", OIDC_CLIENT_SECRET: "s", OIDC_NAME: "Acme SSO", ALLOWED_EMAILS: "@acme.test" });
  assert.equal((await config(await browser().call("GET", "/login"))).signin.methods.company, "Acme SSO");
  const sign = await signer();
  // Published from the start: the keys are read again for an unknown key at most once a minute.
  const es = await signer("ES256");
  const now = Math.floor(Date.now() / 1000);
  let claims: Record<string, unknown> = {};
  let nonce = "";
  const good = () => ({ iss: "https://idp.test", aud: "calvio", sub: "e1", email: "eng@acme.test", email_verified: true, exp: now + 300, nonce });
  const attempt = async (make: () => Record<string, unknown>, s = sign) => {
    const b = browser();
    const start = await b.call("GET", "/auth/oidc/start");
    const to = new URL(start.headers.get("location")!);
    nonce = to.searchParams.get("nonce")!;
    claims = make();
    idToken = () => s(claims);
    return b.call("GET", `/auth/oidc/callback?code=good&state=${to.searchParams.get("state")}`);
  };
  for (const bad of [
    () => ({ ...good(), iss: "https://evil.test" }),
    () => ({ ...good(), aud: "someone-else" }),
    () => ({ ...good(), exp: now - 600 }),
    () => ({ ...good(), nbf: now + 600 }),
    () => ({ ...good(), nonce: "replayed" }),
    () => ({ ...good(), email_verified: false }),
    () => ({ ...good(), aud: ["calvio", "other"], azp: "other" }),
  ]) assert.equal((await attempt(bad)).status, 400, JSON.stringify(bad()));
  const forger = await signer();
  jwks.pop(); // a key the provider never published
  assert.equal((await attempt(good, forger)).status, 400, "signed by an unknown key");
  const noneAlg = await attempt(good, async (c) => `${b64u(enc.encode(JSON.stringify({ alg: "none" })))}.${b64u(enc.encode(JSON.stringify(c)))}.`);
  assert.equal(noneAlg.status, 400, "alg none");
  assert.equal(count("SELECT COUNT(*) AS n FROM users"), 1);

  const ok = await attempt(good);
  assert.equal(ok.status, 200);
  assert.equal(env.DB.raw.prepare("SELECT email FROM users WHERE email = 'eng@acme.test'").get()?.email, "eng@acme.test");
  assert.equal((await attempt(() => ({ ...good(), sub: "e2", email: "ops@acme.test" }), es)).status, 200, "ES256 keys work too");
  assert.equal(env.DB.raw.prepare("SELECT subject FROM identities WHERE email = 'eng@acme.test'").get().subject, "https://idp.test|e1", "scoped to the issuer");

  // Microsoft Entra ID and ADFS leave email_verified out: refused unless the operator trusts the provider's emails.
  const noClaim = () => { const { email_verified: _, ...c } = { ...good(), sub: "e3", email: "ms@acme.test" }; return c; };
  assert.equal((await attempt(noClaim)).status, 400);
  env.OIDC_TRUST_EMAIL = "1";
  assert.equal((await attempt(noClaim)).status, 200);
  assert.equal((await attempt(() => ({ ...good(), sub: "e4", email: "x@acme.test", email_verified: false }))).status, 400, "a false claim still counts");
});

test("forged Access tokens can't make every request fetch the keys again, and a broken signature is a sign-in error, not a crash", async () => {
  await setUp();
  Object.assign(env, { CF_ACCESS_TEAM_DOMAIN: "made-up-8q.cloudflareaccess.com", CF_ACCESS_AUD: "aud-tag" });
  let fetches = 0;
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: RequestInit) =>
    String(input) === "https://made-up-8q.cloudflareaccess.com/cdn-cgi/access/certs" ? (fetches++, Response.json({ keys: jwks })) : real(input, init)) as typeof fetch;
  await signer();
  const forged = (kid: string, sig = "abc") => `${b64u(enc.encode(JSON.stringify({ alg: "RS256", kid })))}.e30.${sig}`;
  for (let i = 0; i < 5; i++) assert.equal((await browser().call("GET", "/auth/cloudflare", { headers: { "Cf-Access-Jwt-Assertion": forged("r" + i) } })).status, 400);
  assert.equal(fetches, 1);
  assert.equal((await browser().call("GET", "/auth/cloudflare", { headers: { "Cf-Access-Jwt-Assertion": forged("k0", "!!!*") } })).status, 400);
});

test("a way in this server no longer offers doesn't count as the one to keep", async () => {
  const owner = await setUp();
  const on = { google: { GOOGLE_CLIENT_ID: "i", GOOGLE_CLIENT_SECRET: "s" }, github: { GITHUB_CLIENT_ID: "i", GITHUB_CLIENT_SECRET: "s" },
    oidc: { OIDC_ISSUER: "https://idp.test", OIDC_CLIENT_ID: "i", OIDC_CLIENT_SECRET: "s" }, cloudflare: { CF_ACCESS_TEAM_DOMAIN: "t.cloudflareaccess.com", CF_ACCESS_AUD: "a" } };
  const id = "password:sam@example.com", remove = async () => (await account(owner, "remove_method", { id })).status;
  for (const [kind, settings] of Object.entries(on)) {
    env.DB.prepare("INSERT INTO identities (provider, subject, user_id, email, email_verified, created_at) SELECT ?, 'x', user_id, email, 1, 0 FROM identities WHERE provider = 'password'").bind(kind).run();
    assert.equal(await remove(), 409, kind + " is not set up here");
    assert.equal(count("SELECT COUNT(*) AS n FROM passwords"), 1);
    Object.assign(env, settings);
    const password = await env.DB.prepare("SELECT * FROM identities WHERE provider = 'password'").first(), hash = await env.DB.prepare("SELECT * FROM passwords").first();
    assert.equal(await remove(), 200, kind + " is set up here");
    await env.DB.prepare("INSERT INTO identities (provider, subject, user_id, email, email_verified, created_at) VALUES ('password', ?, ?, ?, 1, 0)").bind(password.subject, password.user_id, password.email).run();
    await env.DB.prepare("INSERT INTO passwords (user_id, hash, updated_at) VALUES (?, ?, ?)").bind(hash.user_id, hash.hash, hash.updated_at).run();
    for (const name of Object.keys(settings)) delete env[name];
    await env.DB.prepare("DELETE FROM identities WHERE provider = ?").bind(kind).run();
  }
});

test("two removals at the same moment leave one way in", async () => {
  const owner = await setUp();
  env.GOOGLE_CLIENT_ID = "gid"; env.GOOGLE_CLIENT_SECRET = "gsecret";
  await oauth("google", owner, "good", "", "link");
  // Straight to the function: two requests through the Worker don't reliably overlap here.
  const user = await env.DB.prepare("SELECT * FROM users").first();
  const got = await Promise.all(["password:sam@example.com", "google:g1"].map((id) => removeMethod(env, user, id).then(() => 200, (e) => e.status)));
  assert.deepEqual(got.sort(), [200, 409]);
  assert.equal(count("SELECT COUNT(*) AS n FROM identities"), 1);
  assert.equal(count("SELECT COUNT(*) AS n FROM unlinked_identities"), count("SELECT COUNT(*) AS n FROM identities WHERE provider = 'password'"), "only a removed way in is kept out");
  assert.equal(count("SELECT COUNT(*) AS n FROM passwords"), count("SELECT COUNT(*) AS n FROM identities WHERE provider = 'password'"));
});

test("removing Google in Settings keeps that Google account out until it's added again", async () => {
  const owner = await setUp();
  env.GOOGLE_CLIENT_ID = "gid"; env.GOOGLE_CLIENT_SECRET = "gsecret";
  await oauth("google", owner, "good", "", "link");
  assert.equal((await account(owner, "remove_method", { id: "google:g1" })).status, 200);
  const back = (await oauth("google")).back;
  assert.equal(back.status, 400);
  assert.match(await back.text(), /removed/);
  assert.equal(count("SELECT COUNT(*) AS n FROM identities WHERE provider = 'google'"), 0);
  await oauth("google", owner, "good", "", "link");
  assert.equal((await me((await oauth("google")).b)).handle, "sam", "added again, it signs in");
});

test("the setup email isn't trusted until proven, so a provider account with that address never gets the operator's account", async () => {
  await setUp("sam@exampel.example");
  env.GITHUB_CLIENT_ID = "ghid"; env.GITHUB_CLIENT_SECRET = "ghsecret";
  github = { user: { id: 999, login: "stranger" }, emails: [{ email: "SAM@exampel.example", primary: true, verified: true }] };
  assert.equal((await oauth("github")).back.status, 400);
  // Even when the address is allowed, it's refused rather than given the operator's account or a second one beside it.
  env.ALLOWED_EMAILS = "sam@exampel.example";
  const { b, back } = await oauth("github");
  assert.equal(back.status, 400);
  assert.match(await back.text(), /made with this email and a password\. Sign in with the password, then add this sign-in under Settings, Sign-in methods, in a browser/, "no email here, so it points to adding the sign-in, not a confirm link");
  assert.equal((await b.call("POST", "/api/action", { json: { tool: "get_profile" } })).status, 401);
  assert.equal(count("SELECT COUNT(*) AS n FROM users"), 1);
});

test("a sign-up proven by its link takes the email from an unproven password account", async () => {
  await setUp();
  env.ALLOWED_EMAILS = "alice@example.com";
  await browser().call("POST", "/auth/signup", { json: { email: "alice@example.com", password: "eve's password 1" } });
  Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "Calvio <hi@example.com>" });
  const a = browser();
  await a.call("POST", "/auth/signup", { json: { email: "alice@example.com", password: "alice password 1" } });
  await a.call("POST", "/auth/magic", { form: { t: new URL(mails[0].text.match(/https:\S+/)![0]).searchParams.get("t")! } });
  const signIn = (password: string) => browser().call("POST", "/auth/password", { json: { email: "alice@example.com", password } });
  assert.equal((await signIn("eve's password 1")).status, 400);
  assert.equal((await signIn("alice password 1")).status, 200);
});

test("a new password or a removed method signs out every other session", async () => {
  const owner = await setUp();
  const other = browser();
  await other.call("POST", "/auth/password", { json: { email: "sam@example.com", password: "correct horse battery" } });
  const profile = (b: ReturnType<typeof browser>) => b.call("POST", "/api/action", { json: { tool: "get_profile" } });
  assert.equal((await profile(other)).status, 200);
  assert.equal((await account(owner, "set_password", { current: "correct horse battery", password: "a brand new password" })).status, 200);
  assert.equal((await profile(other)).status, 401);
  assert.equal((await profile(owner)).status, 200, "the session that made the change stays");
});

test("an owner with only a passkey doesn't reopen setup", async () => {
  const owner = await setUp();
  env.DB.raw.exec(`INSERT INTO passkeys (id, user_id, public_key, name, created_at) SELECT 'k1', id, 'x', 'Key', 0 FROM users`);
  assert.equal((await account(owner, "remove_method", { id: "password:sam@example.com" })).status, 200);
  assert.equal(count("SELECT COUNT(*) AS n FROM identities"), 0);
  assert.equal((await config(await browser().call("GET", "/login"))).signin.setup, false);
  assert.equal((await browser().call("POST", "/auth/setup", { json: { code: "setup-code-123", email: "x@example.com", password: "correct horse battery" } })).status, 409);
});

test("Cloudflare Access: a signed assertion for this app signs in; the email header alone, or a token for another app, doesn't", async () => {
  await setUp();
  Object.assign(env, { CF_ACCESS_TEAM_DOMAIN: "made-up-7q.cloudflareaccess.com", CF_ACCESS_AUD: "aud-tag" });
  const sign = await signer();
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: "https://made-up-7q.cloudflareaccess.com", aud: ["aud-tag"], sub: "cf-1", email: "kim@anywhere.test", exp: now + 300, type: "app" };
  const header = (c: Record<string, unknown>) => sign(c).then((jwt) => ({ "Cf-Access-Jwt-Assertion": jwt }));

  const plain = await browser().call("GET", "/auth/cloudflare", { headers: { "Cf-Access-Authenticated-User-Email": "sam@example.com" } });
  assert.equal(plain.status, 400);
  assert.equal((await browser().call("GET", "/auth/cloudflare", { headers: await header({ ...claims, aud: ["other-app"] }) })).status, 400);
  assert.equal((await browser().call("GET", "/auth/cloudflare", { headers: await header({ ...claims, exp: now - 3600 }) })).status, 400);

  // /login sends someone Access let through straight in, unless they just signed out.
  const h = await header(claims);
  const b = browser();
  assert.equal((await b.call("GET", "/login", { headers: h })).headers.get("location"), "/auth/cloudflare");
  assert.equal((await b.call("GET", "/login?out", { headers: h })).status, 200);
  assert.equal((await b.call("GET", "/auth/cloudflare", { headers: h })).status, 400, "Access doesn't skip the allow list");
  env.ALLOWED_EMAILS = "kim@anywhere.test";
  assert.equal((await b.call("GET", "/auth/cloudflare", { headers: h })).status, 200);
  assert.equal((await me(b)).email, "kim@anywhere.test");
});

test("magic link: answers the same for anyone, sends only where it can sign in, works once, only in the browser that asked", async (ctx) => {
  pinClock(ctx);
  const owner = await setUp();
  Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "Calvio <hi@example.com>", ALLOWED_EMAILS: "new@example.com" });
  const linkIn = (i: number) => new URL(mails[i].text.match(/https:\S+/)![0]);
  const ask = (b: ReturnType<typeof browser>, email: string) => b.call("POST", "/auth/magic-link", { json: { email } });
  assert.deepEqual(await (await ask(browser(), "sam@example.com")).json(), { sent: true });
  assert.equal(mails.length, 0, "no link to the setup email before it's confirmed");
  // The owner confirms it from Settings, in this browser.
  await account(owner, "confirm_email");
  await owner.call("POST", "/auth/magic", { form: { t: linkIn(0).searchParams.get("t")! } });
  assert.equal(count("SELECT COUNT(*) AS n FROM identities WHERE provider = 'password' AND email_verified = 1"), 1);

  const stranger = await ask(browser(), "stranger@example.com");
  assert.deepEqual(await stranger.json(), { sent: true });
  assert.equal(mails.length, 1, "no mail for an address that can't sign in");

  const b = browser();
  await ask(b, "sam@example.com");
  assert.equal(mails.length, 2);
  const link = linkIn(1);
  assert.equal(link.pathname, "/auth/magic");
  const t = link.searchParams.get("t")!;
  // A mail scanner opening the link doesn't use it up. The page keeps the Origin header, which the POST needs.
  const opened = await browser().call("GET", link.pathname + link.search);
  assert.match(await opened.text(), /method="post"[\s\S]*/);
  assert.equal(opened.headers.get("referrer-policy"), "same-origin");
  assert.equal((await b.call("POST", "/auth/magic", { form: { t }, origin: "https://evil.test" })).status, 403);
  assert.equal((await b.call("POST", "/auth/magic", { form: { t }, origin: "null" })).status, 403);
  // Another browser, or a scanner that presses the button, is turned away without spending the link.
  const other = browser();
  assert.match(await (await other.call("POST", "/auth/magic", { form: { t } })).text(), /same browser/);
  assert.equal(other.jar.owner_session, undefined);
  assert.equal((await b.call("POST", "/auth/magic", { form: { t } })).status, 200);
  assert.equal((await me(b)).handle, "sam");
  assert.match(await (await b.call("POST", "/auth/magic", { form: { t } })).text(), /expired or was already used/);

  // Sign-up with email on: the account is made, proven, only once the link is opened.
  const n = browser();
  assert.deepEqual(await (await n.call("POST", "/auth/signup", { json: { email: "new@example.com", password: "new person's password", name: "New" } })).json(), { sent: true });
  assert.equal(count("SELECT COUNT(*) AS n FROM users"), 1);
  await n.call("POST", "/auth/magic", { form: { t: linkIn(2).searchParams.get("t")! } });
  assert.equal((await me(n)).email, "new@example.com");
  assert.equal(count("SELECT COUNT(*) AS n FROM identities WHERE subject = 'new@example.com' AND email_verified = 1"), 2);
  assert.equal((await browser().call("POST", "/auth/password", { json: { email: "new@example.com", password: "new person's password" } })).status, 200);

  for (let i = 0; i < 3; i++) await ask(browser(), "sam@example.com");
  assert.equal((await ask(browser(), "sam@example.com")).status, 429, "three links per email in 15 minutes");
});

test("magic link: the answer doesn't wait on the email, so its timing doesn't show who has an account", async () => {
  await setUp();
  Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "Calvio <hi@example.com>", ALLOWED_EMAILS: "new@example.com" });
  const real = globalThis.fetch;
  let release!: () => void;
  const slow = new Promise<void>((r) => (release = r));
  globalThis.fetch = (async (input: any, init?: RequestInit) => (String(input).includes("resend") ? slow.then(() => real(input, init)) : real(input, init))) as typeof fetch;
  // The mail is held back; the answer comes anyway.
  const jobs: Promise<unknown>[] = [];
  const res = await worker.fetch(new Request(ORIGIN + "/auth/magic-link", { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ email: "new@example.com" }) }), env,
    { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as any);
  assert.deepEqual(await res.json(), { sent: true });
  assert.equal(mails.length, 0);
  release();
  await Promise.all(jobs);
  assert.equal(mails.length, 1, "then it goes");
});

test("sign-up with email on checks its limit before hashing the password", async () => {
  await setUp();
  Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "Calvio <hi@example.com>" });
  const hashes = { n: 0 };
  const derive = crypto.subtle.deriveBits.bind(crypto.subtle);
  crypto.subtle.deriveBits = ((...a: Parameters<typeof derive>) => { hashes.n++; return derive(...a); }) as typeof derive;
  try {
    for (let i = 0; i < 12; i++) await browser().call("POST", "/auth/signup", { json: { email: `p${i}@example.com`, password: "long enough pw" } });
  } finally { crypto.subtle.deriveBits = derive; }
  assert.equal(hashes.n, 10, "ten sign-ups per address; the rest stop before the hash");
});

/* A software passkey: just enough CBOR and ECDSA to act as an authenticator. */
function cbor(v: unknown): Uint8Array {
  const head = (major: number, n: number) => (n < 24 ? [(major << 5) | n] : n < 256 ? [(major << 5) | 24, n] : [(major << 5) | 25, n >> 8, n & 255]);
  if (typeof v === "number") return new Uint8Array(v >= 0 ? head(0, v) : head(1, -1 - v));
  if (v instanceof Uint8Array) return cat(head(2, v.length), v);
  if (typeof v === "string") { const b = enc.encode(v); return cat(head(3, b.length), b); }
  const m = v as Map<unknown, unknown>;
  return cat(head(5, m.size), ...[...m].flatMap(([k, x]) => [cbor(k), cbor(x)]));
}
function der(raw: Uint8Array) {
  const int = (b: Uint8Array) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; b = b.slice(i); if (b[0] & 0x80) b = cat([0], b); return cat([2, b.length], b); };
  const r = int(raw.slice(0, 32)), s = int(raw.slice(32));
  return cat([0x30, r.length + s.length], r, s);
}
async function authenticator(origin = ORIGIN) {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const id = crypto.getRandomValues(new Uint8Array(16));
  let counter = 0;
  const rp = await sha("book.test");
  const n32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  return {
    async create(opts: any) {
      const cose = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, new Uint8Array(Buffer.from(jwk.x!, "base64url"))], [-3, new Uint8Array(Buffer.from(jwk.y!, "base64url"))]]));
      const authData = cat(rp, [0x45], n32(counter), new Uint8Array(16), [0, id.length], id, cose);
      const clientData = enc.encode(JSON.stringify({ type: "webauthn.create", challenge: opts.challenge, origin, crossOrigin: false }));
      return { id: b64u(id), rawId: b64u(id), type: "public-key", clientExtensionResults: {}, response: {
        clientDataJSON: b64u(clientData), attestationObject: b64u(cbor(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]))), transports: ["internal"] } };
    },
    async get(opts: any, flags = 0x05) {
      counter++;
      const authData = cat(rp, [flags], n32(counter));
      const clientData = enc.encode(JSON.stringify({ type: "webauthn.get", challenge: opts.challenge, origin, crossOrigin: false }));
      const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, cat(authData, await sha(clientData))));
      return { id: b64u(id), rawId: b64u(id), type: "public-key", clientExtensionResults: {}, response: {
        clientDataJSON: b64u(clientData), authenticatorData: b64u(authData), signature: b64u(der(sig)) } };
    },
  };
}

test("passkeys: added only by a signed-in owner, then sign in once per challenge, from this site only, never replayed", async () => {
  const owner = await setUp();
  const key = await authenticator();
  assert.equal((await browser().call("POST", "/api/account", { json: { op: "passkey_options" } })).status, 401);
  const regOpts = ((await (await account(owner, "passkey_options")).json()) as any).result;
  assert.equal(regOpts.rp.id, "book.test");
  const reg = await key.create(regOpts);
  const added = await account(owner, "add_passkey", { response: reg, name: "Laptop" });
  assert.equal(added.status, 200, await added.clone().text());
  assert.equal((await account(owner, "add_passkey", { response: reg })).status, 400, "a registration challenge works once");

  const signIn = async (make: (o: any) => Promise<unknown>, desktop?: string) => {
    const b = browser();
    const o = await (await b.call("POST", "/auth/passkey-options", { json: { desktop } })).json();
    return { b, o, res: await b.call("POST", "/auth/passkey", { json: { response: await make(o) } }) };
  };
  const { b, res } = await signIn((o) => key.get(o));
  assert.equal(((await res.json()) as any).to, "/dashboard");
  assert.equal((await me(b)).handle, "sam");

  // Replaying the same signed answer, or one made for another site, or without user verification, fails.
  let saved: unknown;
  await signIn(async (o) => (saved = await key.get(o)));
  assert.equal((await browser().call("POST", "/auth/passkey", { json: { response: saved } })).status, 400, "challenge used up");
  const phish = await authenticator("https://evil.test");
  assert.equal((await signIn((o) => phish.get(o))).res.status, 400);
  assert.equal((await signIn((o) => key.get(o, 0x01))).res.status, 400, "user verification required");

  const verifier = "v".repeat(43);
  const desk = await signIn((o) => key.get(o), `51234.${createHash("sha256").update(verifier).digest("base64url")}`);
  assert.match(((await desk.res.json()) as any).to, /^http:\/\/127\.0\.0\.1:51234\/\?code=/);

  // Settings lists the ways in, and won't remove the last one.
  const list = ((await (await account(owner, "sign_in_methods")).json()) as any).result.methods;
  assert.deepEqual(list.map((m: any) => m.kind), ["password", "passkey"]);
  assert.equal((await account(owner, "remove_method", { id: list[1].id })).status, 200);
  assert.equal((await account(owner, "remove_method", { id: list[0].id })).status, 409);
  assert.equal(count("SELECT COUNT(*) AS n FROM passwords"), 1);
});

test("deleting an account removes its sign-in methods too", async () => {
  const owner = await setUp();
  const key = await authenticator();
  await account(owner, "add_passkey", { response: await key.create(((await (await account(owner, "passkey_options")).json()) as any).result) });
  const r = await owner.call("POST", "/api/action", { json: { tool: "delete_account", args: { confirm: true } } });
  assert.equal(r.status, 200, await r.clone().text());
  for (const t of ["identities", "passwords", "passkeys", "users", "auth_states"]) assert.equal(count(`SELECT COUNT(*) AS n FROM ${t}`), 0, t);
});

/* The operator's own first sign-ins, copied sessions, and floods. */

const stale = () => env.DB.raw.exec(`UPDATE sessions SET expires_at = expires_at - ${11 * 60_000}`);

test("the operator's Google, GitHub or link sign-in before confirming is refused with guidance, never a second account that strands the first", async () => {
  const owner = await setUp("sam@example.com");
  Object.assign(env, { GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsecret", GITHUB_CLIENT_ID: "ghid", GITHUB_CLIENT_SECRET: "ghsecret", ALLOWED_EMAILS: "@example.com" });
  github = { user: { id: 77, login: "octo" }, emails: [{ email: "sam@example.com", primary: true, verified: true }] };
  for (const p of ["google", "github"]) {
    const { back } = await oauth(p);
    assert.equal(back.status, 400);
    assert.match(await back.text(), /Sign in with the password, then add this sign-in/);
  }
  Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "Calvio <hi@example.com>" });
  const b = browser();
  await b.call("POST", "/auth/magic-link", { json: { email: "sam@example.com" } });
  assert.match(await (await b.call("POST", "/auth/magic", { form: { t: new URL(mails[0].text.match(/https:\S+/)![0]).searchParams.get("t")! } })).text(), /confirm the email or add this sign-in/);
  assert.equal(count("SELECT COUNT(*) AS n FROM users"), 1);
  // Another owner can't take the address either, and the setup password is never stripped.
  env.ALLOWED_EMAILS = "@example.com, bob@other.test";
  google = { sub: "g-bob", email: "bob@other.test", email_verified: true, name: "Bob" };
  const bob = (await oauth("google")).b;
  google = { sub: "g-sam", email: "sam@example.com", hd: "example.com", email_verified: true, name: "Sam" };
  assert.equal((await oauth("google", bob, "good", "", "link")).back.status, 400);
  assert.equal(count("SELECT COUNT(*) AS n FROM identities WHERE setup = 1"), 1);
  // The documented way works: add Google from the operator's own account, then Google signs in there.
  await oauth("google", owner, "good", "", "link");
  assert.equal(count("SELECT COUNT(*) AS n FROM identities WHERE provider = 'password' AND email_verified = 1"), 1);
  assert.equal((await me((await oauth("google")).b)).handle, "sam");
});

test("a copied session that isn't fresh can't add or remove ways in, and a pending link dies with its session", async () => {
  const owner = await setUp();
  env.GOOGLE_CLIENT_ID = "gid"; env.GOOGLE_CLIENT_SECRET = "gsecret";
  await oauth("google", owner, "good", "", "link");
  // A thief starts adding their Google; the owner then signs out everywhere.
  const thief = browser();
  thief.jar.owner_session = owner.jar.owner_session;
  const start = await thief.call("GET", "/auth/google/start?link");
  await owner.call("POST", "/logout?all");
  google = { sub: "g-thief", email: "thief@evil.test", email_verified: true };
  const back = await thief.call("GET", `/auth/google/callback?code=good&state=${new URL(start.headers.get("location")!).searchParams.get("state")}`);
  assert.equal(back.status, 400);
  assert.equal(count("SELECT COUNT(*) AS n FROM identities WHERE subject = 'g-thief'"), 0);

  // A session from more than a few minutes ago: no passkey, no removing, no first password, no linking.
  const old = browser();
  await old.call("POST", "/auth/password", { json: { email: "sam@example.com", password: "correct horse battery" } });
  stale();
  for (const op of ["passkey_options", "add_passkey", "remove_method", "create_token"]) assert.equal((await account(old, op, { id: "google:g1" })).status, 403, op);
  assert.equal(count("SELECT COUNT(*) AS n FROM mcp_tokens"), 0, "a token would outlive the sessions a password change ends");
  assert.equal((await old.call("GET", "/auth/google/start?link")).status, 403);
  assert.equal(count("SELECT COUNT(*) AS n FROM identities"), 2);
  // Changing the password still works with the current one.
  assert.equal((await account(old, "set_password", { current: "correct horse battery", password: "a brand new password" })).status, 200);
  assert.equal((await account(old, "remove_method", { id: "password:sam@example.com" })).status, 403);
});

test("a first password needs a fresh sign-in", async () => {
  await setUp();
  env.GITHUB_CLIENT_ID = "ghid"; env.GITHUB_CLIENT_SECRET = "ghsecret"; env.ALLOWED_EMAILS = "octo@example.com";
  const { b } = await oauth("github");
  stale();
  assert.equal((await account(b, "set_password", { password: "thief's password!" })).status, 403);
});

test("a failed provider sign-in from the desktop app keeps its desktop request", async () => {
  await setUp();
  env.GITHUB_CLIENT_ID = "ghid"; env.GITHUB_CLIENT_SECRET = "ghsecret";
  github = { user: { id: 5, login: "x" }, emails: [{ email: "x@example.com", primary: true, verified: false }] };
  const desktop = `51234.${createHash("sha256").update("v".repeat(43)).digest("base64url")}`;
  const { back } = await oauth("github", browser(), "good", desktop);
  assert.equal((await config(back)).signin.desktop, desktop);
});

test("magic link: strangers can't use up an owner's links, all sign-in mail has a ceiling, and a removed email link stays off", async () => {
  const owner = await setUp();
  Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "Calvio <hi@example.com>", ALLOWED_EMAILS: "@example.com" });
  const ask = (email: string, ip: string) => browser().call("POST", "/auth/magic-link", { json: { email }, headers: { "cf-connecting-ip": ip } });
  assert.equal((await account(owner, "confirm_email")).status, 200);
  env.DB.raw.exec("UPDATE identities SET email_verified = 1");
  for (let i = 0; i < 6; i++) await ask("sam@example.com", "6.6.6.6");
  assert.equal((await ask("sam@example.com", "1.2.3.4")).status, 200);

  // Many made-up addresses from many places stop at the ceiling, with the same answer, and the owner's link still goes out.
  for (let i = 0; i < 70; i++) assert.equal((await ask(`x${i}@example.com`, `10.0.${i}.1`)).status, 200);
  assert.equal(mails.filter((m) => m.to.startsWith("x")).length, 60);
  const before = mails.length;
  assert.equal((await ask("sam@example.com", "1.2.3.5")).status, 200);
  assert.equal(mails.length, before + 1);
  env.DB.raw.exec("DELETE FROM rate_limits");

  // Floods on other owners' emails, past any shared ceiling, never stop one owner's link.
  for (let i = 0; i < 11; i++)
    env.DB.raw.exec(`INSERT INTO identities (provider, subject, user_id, email, email_verified, created_at) SELECT 'email', 'o${i}@example.com', id, 'o${i}@example.com', 1, 0 FROM users WHERE handle = 'sam'`);
  for (let i = 0; i < 11; i++) for (let j = 0; j < 20; j++) await ask(`o${i}@example.com`, `10.${i}.${j}.2`);
  const flooded = mails.length;
  assert.equal((await ask("sam@example.com", "1.2.3.6")).status, 200);
  assert.equal(mails.length, flooded + 1);
  env.DB.raw.exec("DELETE FROM rate_limits; DELETE FROM identities WHERE subject LIKE 'o%@example.com'");

  // Email link removed in Settings: no link is sent, and an old one doesn't open.
  mails = [];
  const b = browser();
  await b.call("POST", "/auth/magic-link", { json: { email: "sam@example.com" } });
  const t = new URL(mails[0].text.match(/https:\S+/)![0]).searchParams.get("t")!;
  await owner.call("POST", "/auth/magic", { form: { t: new URL(mails.at(-1)!.text.match(/https:\S+/)![0]).searchParams.get("t")! } });
  env.DB.raw.exec("INSERT INTO identities (provider, subject, user_id, email, email_verified, created_at) SELECT 'email', 'sam@example.com', id, 'sam@example.com', 1, 0 FROM users WHERE handle = 'sam' ON CONFLICT DO NOTHING");
  assert.equal((await account(owner, "remove_method", { id: "email:sam@example.com" })).status, 200);
  assert.match(await (await b.call("POST", "/auth/magic", { form: { t } })).text(), /turned off/);
  mails = [];
  await browser().call("POST", "/auth/magic-link", { json: { email: "sam@example.com" } });
  assert.equal(mails.length, 0);
});

test("a trusted company email without email_verified makes an account but never joins an existing one", async () => {
  await setUp();
  Object.assign(env, { GITHUB_CLIENT_ID: "ghid", GITHUB_CLIENT_SECRET: "ghsecret", ALLOWED_EMAILS: "octo@example.com, @acme2.test" });
  await oauth("github");
  const sign = await signer();
  const real = globalThis.fetch;
  let claims: Record<string, unknown> = {};
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://idp2.test/.well-known/openid-configuration")
      return Response.json({ issuer: "https://idp2.test", authorization_endpoint: "https://idp2.test/authorize", token_endpoint: "https://idp2.test/token", jwks_uri: "https://idp2.test/jwks" });
    if (url === "https://idp2.test/jwks") return Response.json({ keys: jwks });
    if (url === "https://idp2.test/token") return Response.json({ access_token: "at", id_token: await sign(claims) });
    return real(input, init);
  }) as typeof fetch;
  Object.assign(env, { OIDC_ISSUER: "https://idp2.test", OIDC_CLIENT_ID: "calvio", OIDC_CLIENT_SECRET: "s", OIDC_TRUST_EMAIL: "1" });
  const attempt = async (c: Record<string, unknown>) => {
    const b = browser();
    const to = new URL((await b.call("GET", "/auth/oidc/start")).headers.get("location")!);
    claims = { iss: "https://idp2.test", aud: "calvio", exp: Math.floor(Date.now() / 1000) + 300, nonce: to.searchParams.get("nonce"), ...c };
    return b.call("GET", `/auth/oidc/callback?code=good&state=${to.searchParams.get("state")}`);
  };
  const r = await attempt({ sub: "mallory", email: "octo@example.com" });
  assert.equal(r.status, 400);
  assert.equal(count("SELECT COUNT(*) AS n FROM identities WHERE provider = 'oidc'"), 0);
  assert.equal((await attempt({ sub: "e9", email: "new@acme2.test" })).status, 200);
  assert.equal(count("SELECT COUNT(*) AS n FROM identities WHERE provider = 'oidc' AND email_verified = 0"), 1, "kept unproven");
  assert.equal((await attempt({ sub: "e10", email: "other@acme2.test", xms_edov: false })).status, 400, "Entra says the domain isn't proven");
  globalThis.fetch = real;
});

test("Cloudflare Access: the desktop code takes a click on this site, and a removed Access sign-in can be added back", async () => {
  await setUp();
  Object.assign(env, { CF_ACCESS_TEAM_DOMAIN: "made-up-9q.cloudflareaccess.com", CF_ACCESS_AUD: "aud-tag", ALLOWED_EMAILS: "kim@anywhere.test" });
  const sign = await signer();
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
    String(input) === "https://made-up-9q.cloudflareaccess.com/cdn-cgi/access/certs" ? Response.json({ keys: jwks }) : real(input, init)) as typeof fetch;
  const h = { "Cf-Access-Jwt-Assertion": await sign({ iss: "https://made-up-9q.cloudflareaccess.com", aud: ["aud-tag"], sub: "cf-9", email: "kim@anywhere.test", exp: Math.floor(Date.now() / 1000) + 300 }) };
  const desktop = `54321.${createHash("sha256").update("v".repeat(43)).digest("base64url")}`;
  const b = browser();
  const got = await b.call("GET", "/auth/cloudflare?desktop=" + desktop, { headers: h });
  assert.equal(got.status, 200);
  assert.equal(got.headers.get("location"), null);
  assert.match(await got.text(), /method="post"/);
  assert.equal((await b.call("POST", "/auth/cloudflare", { form: { desktop }, headers: h, origin: "https://evil.test" })).status, 403);
  assert.match((await b.call("POST", "/auth/cloudflare", { form: { desktop }, headers: h })).headers.get("location")!, /^http:\/\/127\.0\.0\.1:54321\/\?code=/);

  // Signed in through Access, a password set, Access removed: it can be added back from Settings.
  assert.equal((await b.call("GET", "/auth/cloudflare", { headers: h })).status, 200);
  await env.DB.raw.exec("UPDATE identities SET email_verified = 1");
  assert.equal((await account(b, "set_password", { password: "kim's password 12" })).status, 200);
  const id = "cloudflare:https://made-up-9q.cloudflareaccess.com|cf-9";
  assert.equal((await account(b, "remove_method", { id })).status, 200);
  assert.equal((await b.call("GET", "/auth/cloudflare", { headers: h })).status, 400);
  assert.equal((await b.call("GET", "/auth/cloudflare?link", { headers: h })).status, 200);
  assert.equal((await me((await (async () => { const c = browser(); await c.call("GET", "/auth/cloudflare", { headers: h }); return c; })()))).email, "kim@anywhere.test");
  globalThis.fetch = real;
});

test("GitHub and company login: a desktop sign-in takes a click on this site, so another site can't start one", async () => {
  await setUp();
  Object.assign(env, { GITHUB_CLIENT_ID: "ghid", GITHUB_CLIENT_SECRET: "ghsecret", OIDC_ISSUER: "https://idp.test", OIDC_CLIENT_ID: "calvio", OIDC_CLIENT_SECRET: "s" });
  const desktop = `12345.${createHash("sha256").update("v".repeat(43)).digest("base64url")}`;
  for (const name of ["google", "github", "oidc"]) {
    if (name === "google") Object.assign(env, { GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsecret" });
    const b = browser();
    const got = await b.call("GET", `/auth/${name}/start?desktop=${desktop}`);
    assert.equal(got.status, 200, name);
    assert.equal(got.headers.get("location"), null, name);
    assert.match(await got.text(), new RegExp(`action="/auth/${name}/start"`));
    assert.equal(count("SELECT COUNT(*) AS n FROM auth_states WHERE kind = 'oauth'"), 0, "no flow started");
    assert.equal((await b.call("POST", `/auth/${name}/start`, { form: { desktop }, origin: "https://evil.test" })).status, 403, name);
    assert.equal((await b.call("POST", `/auth/${name}/start`, { form: { desktop } })).status, 303, name);
    env.DB.raw.exec("DELETE FROM auth_states");
  }
});

// Both carry a token in their address.
const unlisted = /<meta name="robots" content="noindex">/;

test("the page a sign-in link opens stays out of search engines", async () => {
  await setUp();
  Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "Calvio <hi@example.com>" });
  assert.match(await (await browser().call("GET", "/auth/magic?t=made-up")).text(), unlisted);
});

test("the page that starts a desktop sign-in stays out of search engines", async () => {
  await setUp();
  Object.assign(env, { GITHUB_CLIENT_ID: "ghid", GITHUB_CLIENT_SECRET: "ghsecret" });
  const desktop = `12345.${createHash("sha256").update("v".repeat(43)).digest("base64url")}`;
  assert.match(await (await browser().call("GET", `/auth/github/start?desktop=${desktop}`)).text(), unlisted);
});

// Sign-in limits count by the quarter hour, so a run that crosses one would start the count again.
const pinClock = (t: TestContext) => t.mock.timers.enable({ apis: ["Date"], now: Date.now() - Date.now() % 900_000 + 1000 });

test("password: guesses from many addresses don't lock the owner out of a browser they signed in from before", async (t) => {
  pinClock(t);
  await setUp();
  const owner = browser();
  const right = { email: "sam@example.com", password: "correct horse battery" };
  assert.equal((await owner.call("POST", "/auth/password", { json: right })).status, 200);
  assert.ok(owner.jar.known_device);
  for (let n = 0; n < 10; n++) for (let i = 0; i < 10; i++)
    await browser().call("POST", "/auth/password", { json: { email: "sam@example.com", password: "guess" + i }, headers: { "cf-connecting-ip": `2001:db8:${n}::1` } });
  assert.equal((await browser().call("POST", "/auth/password", { json: right, headers: { "cf-connecting-ip": "203.0.113.9" } })).status, 429, "a new browser still meets the ceiling");
  assert.equal((await owner.call("POST", "/auth/password", { json: right, headers: { "cf-connecting-ip": "203.0.113.9" } })).status, 200);
  // The cookie is for its own email only.
  const other = browser();
  other.jar.known_device = owner.jar.known_device;
  assert.equal((await other.call("POST", "/auth/password", { json: { email: "eve@example.com", password: "x" }, headers: { "cf-connecting-ip": "203.0.113.10" } })).status, 400);
});

test("password: a known-device cookie stops skipping the ceiling once the password changes", async (t) => {
  pinClock(t);
  await setUp();
  const thief = browser();
  const old = { email: "sam@example.com", password: "correct horse battery" };
  assert.equal((await thief.call("POST", "/auth/password", { json: old })).status, 200);
  const owner = browser();
  await owner.call("POST", "/auth/password", { json: old });
  t.mock.timers.tick(1000); // the cookie holds the time of the password it was given for
  assert.equal((await account(owner, "set_password", { current: old.password, password: "a brand new password" })).status, 200);
  let limited = 0;
  for (let n = 0; n < 12; n++) for (let i = 0; i < 10; i++) {
    const b = browser(); b.jar.known_device = thief.jar.known_device;
    if ((await b.call("POST", "/auth/password", { json: { email: "sam@example.com", password: "guess" + i }, headers: { "cf-connecting-ip": `2001:db8:${n}::1` } })).status === 429) limited++;
  }
  assert.ok(limited > 0, "the old cookie meets the per-email ceiling");
});

test("magic link: with APP_URL set, the emailed link points there whatever Host the request names", async () => {
  await setUp();
  Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "Calvio <hi@example.com>", APP_URL: "https://book.test/" });
  env.DB.raw.exec("UPDATE identities SET email_verified = 1");
  const jobs: Promise<unknown>[] = [];
  const res = await worker.fetch(new Request("http://evil.example/auth/magic-link", {
    method: "POST", headers: { origin: "http://evil.example", "content-type": "application/json" }, body: JSON.stringify({ email: "sam@example.com" }),
  }), env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as any);
  await Promise.all(jobs);
  assert.equal(res.status, 200);
  assert.match(mails[0].text, /https:\/\/book\.test\/auth\/magic\?t=/);
  assert.doesNotMatch(mails[0].text, /evil/);
});

test("Google: an address at a domain Google doesn't host never joins an account or matches a domain entry", async () => {
  await setUp();
  Object.assign(env, { GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsecret", GITHUB_CLIENT_ID: "ghid", GITHUB_CLIENT_SECRET: "ghsecret", ALLOWED_EMAILS: "@acme.test, ana@acme.test" });
  github = { user: { id: 9, login: "alice" }, emails: [{ email: "alice@acme.test", primary: true, verified: true }] };
  await oauth("github");
  google = { sub: "g-alice", email: "alice@acme.test", email_verified: true };
  assert.match(await (await oauth("google")).back.text(), /already uses this email/, "no hd: doesn't join the GitHub account");
  google = { sub: "g-bo", email: "bo@acme.test", email_verified: true };
  assert.match(await (await oauth("google")).back.text(), /doesn't make new ones/, "no hd: no domain entry");
  google = { sub: "g-ana", email: "ana@acme.test", email_verified: true };
  assert.equal((await oauth("google")).back.status, 200, "listed one by one still works");
  google = { sub: "g-bo", email: "bo@acme.test", hd: "acme.test", email_verified: true };
  assert.equal((await oauth("google")).back.status, 200, "Workspace-hosted: proven");
  google = { sub: "g-gm", email: "made.up.x7q@gmail.com", email_verified: true };
  env.ALLOWED_EMAILS = "@gmail.com";
  assert.equal((await oauth("google")).back.status, 200, "gmail is Google's own");
});

test("a provider's new email isn't taken from another account that already proved it", async () => {
  await setUp();
  Object.assign(env, { GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsecret", GITHUB_CLIENT_ID: "ghid", GITHUB_CLIENT_SECRET: "ghsecret", ALLOWED_EMAILS: "a@x.test, y@x.test" });
  github = { user: { id: 1, login: "a" }, emails: [{ email: "a@x.test", primary: true, verified: true }] };
  await oauth("github");
  google = { sub: "g-y", email: "y@x.test", hd: "x.test", email_verified: true };
  await oauth("google");
  github.emails = [{ email: "y@x.test", primary: true, verified: true }];
  assert.equal((await oauth("github")).back.status, 200);
  assert.equal(env.DB.raw.prepare("SELECT email FROM identities WHERE provider = 'github'").get().email, "a@x.test");
  assert.equal(count("SELECT COUNT(DISTINCT user_id) AS n FROM identities WHERE email = 'y@x.test' AND email_verified = 1"), 1);
});

test("local or public: only APP_URL decides", () => {
  assert.equal(isLocal({ APP_URL: "http://localhost:8787" } as any), true);
  for (const u of ["http://127.0.0.1:8787", "http://[::1]:8787", "http://calvio.localhost"]) assert.equal(isLocal({ APP_URL: u } as any), true, u);
  assert.equal(isLocal({ APP_URL: "https://book.example" } as any), false);
  assert.equal(isLocal({ APP_URL: "not a url" } as any), false);
  assert.equal(isLocal({} as any), false, "no APP_URL: public");
});

test("without APP_URL, a forged loopback Host and CF-Connecting-IP neither skip the setup code nor open sign-up", async () => {
  const forged = (path: string, body: unknown) => worker.fetch(new Request("http://localhost:8787" + path, { method: "POST",
    headers: { host: "localhost:8787", origin: "http://localhost:8787", "content-type": "application/json", "cf-connecting-ip": "127.0.0.1" },
    body: JSON.stringify(body) }), env, { waitUntil() {} } as any);
  assert.equal((await forged("/auth/setup", { email: "eve@elsewhere.test", password: "long enough pw" })).status, 400);
  assert.equal(count("SELECT COUNT(*) AS n FROM identities"), 0);
  await setUp();
  assert.equal((await forged("/auth/signup", { email: "eve@elsewhere.test", password: "long enough pw" })).status, 400);
});

test("a local server with SIGNUP=allowlist still asks for the setup code", async () => {
  base = "http://localhost:8787";
  Object.assign(env, { APP_URL: "http://localhost:8787", SIGNUP: "allowlist" });
  assert.equal((await config(await browser().call("GET", "/login"))).signin.local, false);
  assert.equal((await browser().call("POST", "/auth/setup", { json: { email: "eve@elsewhere.test", password: "long enough pw" } })).status, 400);
  await setUp();
});

test("a deployed server given a localhost APP_URL stays public: setup needs its code and sign-up stays closed", async () => {
  env.APP_URL = "http://localhost:8787";
  assert.equal((await config(await browser().call("GET", "/login"))).signin.local, false);
  assert.equal((await browser().call("POST", "/auth/setup", { json: { email: "eve@elsewhere.test", password: "long enough pw" } })).status, 400);
  await setUp();
  assert.equal((await browser().call("POST", "/auth/signup", { json: { email: "eve@elsewhere.test", password: "long enough pw" } })).status, 400);
});

test("SIGNUP is read ignoring case and spaces, so Allowlist keeps a local server closed", async () => {
  base = "http://localhost:8787";
  Object.assign(env, { APP_URL: "http://localhost:8787", SIGNUP: " Allowlist " });
  assert.equal((await browser().call("POST", "/auth/setup", { json: { email: "eve@elsewhere.test", password: "long enough pw" } })).status, 400);
  await setUp();
  assert.equal((await browser().call("POST", "/auth/signup", { json: { email: "eve@elsewhere.test", password: "long enough pw" } })).status, 400);
});

test("a local server: setup needs no code, and anyone may sign up by any method unless SIGNUP=allowlist", async () => {
  base = "http://localhost:8787";
  env.APP_URL = "http://localhost:8787";
  env.GOOGLE_CLIENT_ID = "gid"; env.GOOGLE_CLIENT_SECRET = "gsecret";
  assert.equal((await config(await browser().call("GET", "/login"))).signin.local, true);
  const r = await browser().call("POST", "/auth/setup", { json: { email: "sam@example.com", password: "correct horse battery" } });
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal((await browser().call("POST", "/auth/signup", { json: { email: "ana@elsewhere.test", password: "long enough pw" } })).status, 200);
  google = { sub: "g9", email: "made.up.zed7q@gmail.com", email_verified: true, name: "Zed" };
  assert.equal((await me((await oauth("google")).b)).email, "made.up.zed7q@gmail.com");
  env.SIGNUP = "allowlist";
  assert.equal((await browser().call("POST", "/auth/signup", { json: { email: "bo@elsewhere.test", password: "long enough pw" } })).status, 400);
  google = { sub: "g10", email: "made.up.yan7q@gmail.com", email_verified: true, name: "Yan" };
  assert.match(await (await oauth("google")).back.text(), /doesn&#39;t make new ones|doesn't make new ones/);
});

test("a public server: setup needs its code and only ALLOWED_EMAILS sign up, unless SIGNUP=open", async () => {
  assert.equal((await config(await browser().call("GET", "/login"))).signin.local, false);
  assert.equal((await browser().call("POST", "/auth/setup", { json: { email: "sam@example.com", password: "correct horse battery" } })).status, 400);
  await setUp();
  assert.equal((await browser().call("POST", "/auth/signup", { json: { email: "ana@elsewhere.test", password: "long enough pw" } })).status, 400);
  env.SIGNUP = "open";
  assert.equal((await browser().call("POST", "/auth/signup", { json: { email: "ana@elsewhere.test", password: "long enough pw" } })).status, 200);
});

/** Catches install reports on their way out. */
function reports() {
  const sent: any[] = [];
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input) === "https://reports.test/api/telemetry") { sent.push(JSON.parse(String(init!.body))); return Response.json({ ok: true }); }
    return inner(input, init);
  }) as typeof fetch;
  return sent;
}

test("install reports: off without a URL, with INSTALL_REPORTS=off or DO_NOT_TRACK=1, and on the hosted version", async () => {
  const sent = reports();
  assert.equal(TELEMETRY_URL, "", "no default receiver until the project has a domain");
  assert.equal(await report(env), false);
  env.TELEMETRY_URL = "https://reports.test/api/telemetry";
  for (const [k, v] of [["INSTALL_REPORTS", "off"], ["DO_NOT_TRACK", "1"], ["ACCOUNT_URL", "https://account.test"]]) {
    assert.equal(await report({ ...env, [k]: v }), false, k);
  }
  assert.equal(sent.length, 0);
  assert.equal(count("SELECT COUNT(*) AS n FROM install"), 0);
});

test("install reports: common ways of saying off all count, and a server that doesn't report keeps no yes", async () => {
  const sent = reports();
  env.TELEMETRY_URL = "https://reports.test/api/telemetry";
  for (const [k, v] of [["INSTALL_REPORTS", "OFF"], ["INSTALL_REPORTS", "false"], ["INSTALL_REPORTS", "0"], ["DO_NOT_TRACK", "true"], ["DO_NOT_TRACK", "yes"], ["DO_NOT_TRACK", "no"], ["DO_NOT_TRACK", "off"]])
    assert.equal(await report({ ...env, [k]: v }), false, `${k}=${v}`);
  assert.equal(await report({ ...env, DO_NOT_TRACK: "0" }), true, "DO_NOT_TRACK=0 is a no to not tracking");
  assert.equal(sent.length, 1);
  env.INSTALL_REPORTS = "off"; env.ALLOWED_EMAILS = "ana@example.com";
  await setUp();
  await browser().call("POST", "/auth/signup", { json: { email: "ana@example.com", password: "long enough pw", updates: true } });
  assert.equal(count("SELECT COUNT(*) AS n FROM update_emails"), 0);
});

test("install reports: a withdrawal still reaches the receiver after reports are turned off", async () => {
  const sent = reports();
  env.TELEMETRY_URL = "https://reports.test/api/telemetry"; env.ALLOWED_EMAILS = "ana@example.com";
  await setUp();
  const ana = browser();
  await ana.call("POST", "/auth/signup", { json: { email: "ana@example.com", password: "long enough pw", updates: true } });
  const day0 = Date.now();
  assert.equal(await report(env, day0), true);
  env.DO_NOT_TRACK = "1";
  await account(ana, "set_updates", { on: false });
  assert.equal(count("SELECT COUNT(*) AS n FROM update_emails WHERE withdrawn_at IS NOT NULL"), 1);
  await report(env, day0 + 86_400_000);
  assert.deepEqual(sent[1], { install: sent[0].install, withdrawn: ["ana@example.com"] }, "withdrawals only, nothing else");
  assert.equal(count("SELECT COUNT(*) AS n FROM update_emails"), 0);
  await report(env, day0 + 2 * 86_400_000);
  assert.equal(sent.length, 2, "nothing more once it's through");
});

test("install reports: once a day, anonymous, with only the emails whose owners ticked the box, and withdrawals sent once", async () => {
  const sent = reports();
  env.TELEMETRY_URL = "https://reports.test/api/telemetry";
  env.GITHUB_CLIENT_ID = "ghid"; env.GITHUB_CLIENT_SECRET = "ghsecret"; env.ALLOWED_EMAILS = "ana@example.com, bo@example.com";
  assert.equal((await config(await browser().call("GET", "/login"))).signin.updates, true);
  const sam = await setUp();
  const ana = browser();
  assert.equal((await ana.call("POST", "/auth/signup", { json: { email: "ana@example.com", password: "long enough pw", updates: true } })).status, 200);
  await browser().call("POST", "/auth/signup", { json: { email: "bo@example.com", password: "long enough pw" } });

  const day0 = Date.now();
  assert.equal(await report(env, day0), true);
  assert.equal(await report(env, day0 + 3_600_000), false, "once a day");
  const [first] = sent;
  assert.match(first.install, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual({ ...first, install: "" }, { install: "", version: "1.0.0", mode: "public", owners: 3, methods: ["github", "password", "passkey"], emails: ["ana@example.com"], withdrawn: [] });
  assert.ok(!JSON.stringify(first).includes("sam"), "no other emails, names or handles");

  // Taken back in Settings: the next report asks the receiver to delete it, then it's gone here too.
  assert.equal((await (await account(ana, "sign_in_methods")).json() as any).result.updates, true);
  await account(ana, "set_updates", { on: false });
  assert.equal((await (await account(ana, "sign_in_methods")).json() as any).result.updates, false);
  await account(sam, "set_updates", { on: true });
  assert.equal(await report(env, Date.now() + 86_400_000), true);
  assert.deepEqual([sent[1].install, sent[1].emails, sent[1].withdrawn], [first.install, ["sam@example.com"], ["ana@example.com"]]);
  assert.equal(count("SELECT COUNT(*) AS n FROM update_emails WHERE withdrawn_at IS NOT NULL"), 0);
});

test("install reports: a deleted account's yes becomes a withdrawal", async () => {
  env.ALLOWED_EMAILS = "ana@example.com"; env.TELEMETRY_URL = "https://reports.test/api/telemetry";
  await setUp();
  const ana = browser();
  await ana.call("POST", "/auth/signup", { json: { email: "ana@example.com", password: "long enough pw", updates: true } });
  const r = await ana.call("POST", "/api/action", { json: { tool: "delete_account", args: { confirm: true } } });
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(count("SELECT COUNT(*) AS n FROM update_emails WHERE email = 'ana@example.com' AND withdrawn_at IS NOT NULL"), 1);
});

test("the report receiver: off unless TELEMETRY_RECEIVE=on, checks what it's sent, keeps no address, and deletes withdrawn emails", async () => {
  const send = (body: unknown, ip = "198.51.100.7") => worker.fetch(new Request(ORIGIN + "/api/telemetry", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify(body) }), env, { waitUntil() {} } as any);
  const good = { install: "a".repeat(43), version: "1.0.0", mode: "local", owners: 2, methods: ["password", "passkey"], emails: ["Ana@Example.com"], withdrawn: [] };
  assert.equal((await send(good)).status, 404);
  env.TELEMETRY_RECEIVE = "on";
  assert.equal((await send(good)).status, 200);
  for (const bad of [{ ...good, install: "x" }, { ...good, mode: "elsewhere" }, { ...good, owners: -1 }, { ...good, methods: ["sms"] }, { ...good, emails: ["not an email"] }, null])
    assert.equal((await send(bad)).status, 400, JSON.stringify(bad));
  assert.equal((await send({ ...good, emails: ["x@example.com".padEnd(20_000, "x")] })).status, 413);
  const row = env.DB.raw.prepare("SELECT * FROM telemetry_installs").get() as any;
  assert.deepEqual([row.mode, row.owners, JSON.parse(row.methods)], ["local", 2, ["password", "passkey"]]);
  assert.ok(!JSON.stringify(row).includes("198.51.100.7"));
  assert.deepEqual(env.DB.raw.prepare("SELECT email FROM telemetry_emails").all().map((r: any) => r.email), ["ana@example.com"]);
  assert.equal((await send({ install: good.install, withdrawn: ["ana@example.com"] })).status, 200, "withdrawals only");
  assert.equal(count("SELECT COUNT(*) AS n FROM telemetry_emails"), 0);
  assert.equal((await send({ ...good, owners: 1, emails: ["a@example.com", "b@example.com"] })).status, 400);
  assert.equal(count("SELECT COUNT(*) AS n FROM rate_limits WHERE key LIKE '%198.51.100%'"), 0, "the limit doesn't key on the address");
});

test("the report receiver: limits per install, so servers sharing Cloudflare's address don't block each other", async (ctx) => {
  pinClock(ctx);
  env.TELEMETRY_RECEIVE = "on";
  const send = (body: unknown) => worker.fetch(new Request(ORIGIN + "/api/telemetry", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "2a06:98c0:3600::103" }, body: JSON.stringify(body) }), env, { waitUntil() {} } as any);
  const good = (install: string, emails: string[] = []) => ({ install, version: "1.0.0", mode: "public", owners: 200, methods: ["password"], emails, withdrawn: [] });
  // A stranger's junk from the same address, then 40 other servers: all of theirs go through.
  for (let i = 0; i < 40; i++) await send({ install: "x" });
  for (let i = 0; i < 40; i++) assert.equal((await send(good(`server${String(i).padStart(12, "0")}`))).status, 200, `server ${i}`);
  // One install is limited on its own.
  let last = 200;
  for (let i = 0; i < 10 && last !== 429; i++) last = (await send(good("s".repeat(43)))).status;
  assert.equal(last, 429);
  // Made-up ids share one ceiling, and one install keeps at most 100 emails.
  env.DB.raw.exec("DELETE FROM rate_limits");
  for (let r = 0; r < 3; r++) await send(good("m".repeat(43), Array.from({ length: 100 }, (_, i) => `v${r}x${i}@example.org`)));
  assert.equal(count(`SELECT COUNT(*) AS n FROM telemetry_emails WHERE install_id = '${"m".repeat(43)}'`), 100);
  env.DB.raw.exec("DELETE FROM rate_limits");
  last = 200;
  for (let i = 0; i < 210 && last !== 429; i++) last = (await send(good(`fresh${String(i).padStart(12, "0")}`))).status;
  assert.equal(last, 429);
  assert.equal((await send({ ...good("server000000000000"), version: undefined, withdrawn: ["a@example.com"] })).status, 200, "a known server's withdrawal still goes through");
});

test("install reports: more than 100 yeses or withdrawals still go, in batches the receiver takes", async () => {
  const sent = reports();
  env.TELEMETRY_URL = "https://reports.test/api/telemetry";
  await setUp();
  const now = Date.now();
  for (let i = 0; i < 130; i++) env.DB.raw.prepare("INSERT INTO update_emails (user_id, email, consented_at, withdrawn_at) VALUES (?, ?, ?, ?)").run(`u${i}`, `p${i}@example.com`, now, i < 120 ? null : now);
  for (let i = 0; i < 105; i++) env.DB.raw.prepare("INSERT INTO update_emails (user_id, email, consented_at, withdrawn_at) VALUES (?, ?, ?, ?)").run(`w${i}`, `w${i}@example.com`, now, now);
  assert.equal(await report(env, now), true);
  assert.ok(sent[0].emails.length <= 100 && sent[0].withdrawn.length === 100);
  assert.equal(count("SELECT COUNT(*) AS n FROM update_emails WHERE withdrawn_at IS NOT NULL"), 15, "only sent withdrawals are cleared");
  assert.equal(await report(env, now + 86_400_000), true);
  assert.equal(count("SELECT COUNT(*) AS n FROM update_emails WHERE withdrawn_at IS NOT NULL"), 0);
});

test("the report receiver: a withdrawal from an unknown install writes nothing, and one sender can't fill the new-install ceiling", async () => {
  env.TELEMETRY_RECEIVE = "on";
  const send = (body: unknown, ip = "203.0.113.9") => worker.fetch(new Request(ORIGIN + "/api/telemetry", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify(body) }), env, { waitUntil() {} } as any);
  for (let i = 0; i < 50; i++) assert.equal((await send({ install: `ghost${String(i).padStart(12, "0")}`, withdrawn: [] })).status, 200);
  assert.equal(count("SELECT COUNT(*) AS n FROM rate_limits"), 0);
  const good = (install: string) => ({ install, version: "1.0.0", mode: "public", owners: 1, methods: ["password"], emails: [], withdrawn: [] });
  let last = 200;
  for (let i = 0; i < 60 && last !== 429; i++) last = (await send(good(`junk${String(i).padStart(12, "0")}`))).status;
  assert.equal(last, 429, "one sender is cut off");
  assert.equal((await send(good("real".padEnd(43, "r")), "198.51.100.20")).status, 200, "a new server elsewhere still registers");
});

test("a provider account that signs in to another account here can't be added to this one", async () => {
  const owner = await setUp();
  env.GOOGLE_CLIENT_ID = "gid"; env.GOOGLE_CLIENT_SECRET = "gsecret";
  // Under another address, so only the account itself says it's taken.
  env.DB.raw.exec("INSERT INTO users (id, handle, name, email, timezone) VALUES ('u2', 'mate', 'Mate', 'mate@elsewhere.test', 'UTC')");
  env.DB.raw.exec("INSERT INTO identities (provider, subject, user_id, email, email_verified, created_at) VALUES ('google', 'g1', 'u2', 'mate@elsewhere.test', 1, 0)");
  const { back } = await oauth("google", owner, "good", "", "link");
  assert.equal(back.status, 400);
  assert.match(await back.text(), /already signs in to another account/);
  assert.equal(env.DB.raw.prepare("SELECT user_id FROM identities WHERE provider = 'google'").get().user_id, "u2");
});

test("a link that confirms an email does nothing once another account has proven that email", async () => {
  const owner = await setUp();
  Object.assign(env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "Calvio <hi@example.com>" });
  assert.equal((await account(owner, "confirm_email")).status, 200);
  env.DB.raw.exec("INSERT INTO users (id, handle, name, email, timezone) VALUES ('u2', 'mate', 'Mate', 'sam@example.com', 'UTC')");
  env.DB.raw.exec("INSERT INTO identities (provider, subject, user_id, email, email_verified, created_at) VALUES ('google', 'g9', 'u2', 'sam@example.com', 1, 0)");
  const res = await owner.call("POST", "/auth/magic", { form: { t: new URL(mails[0]!.text.match(/https:\S+/)![0]).searchParams.get("t")! } });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /Another account already uses that email/);
  assert.equal(count("SELECT COUNT(*) AS n FROM identities WHERE provider = 'password' AND email_verified = 1"), 0);
});
