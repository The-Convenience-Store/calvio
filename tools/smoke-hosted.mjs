// The hosted version, for real on this computer: its staging settings, the database made by the deploy's own command, and a
// stand-in for Platform on the other side of the bindings. Nothing goes online and no login is used.
// npm run smoke:hosted [-- /path/to/another/calvio]
import { execFile, execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { app, check, dir, env, freePort, logs, run, serve, wrangler } from "./local.mjs";

const [port, platformPort, accountPort] = [await freePort(), await freePort(), await freePort()];
const base = `http://127.0.0.1:${port}`, account = `http://127.0.0.1:${accountPort}`;
const sha = (s) => createHash("sha256").update(s).digest("base64url");

/* Platform's sign-in: a token for the code, only with the proof key that began it. */
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwks = JSON.stringify({ keys: [{ ...keys.publicKey.export({ format: "jwk" }), kid: "k1" }] });
const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const asked = new Map(); // code -> what /authorize was asked for
const accountServer = createServer(async (req, res) => {
  let body = "";
  for await (const d of req) body += d;
  const f = new URLSearchParams(body), q = asked.get(f.get("code"));
  if (req.url !== "/oauth/token" || !q || sha(f.get("code_verifier") ?? "") !== q.get("code_challenge") || f.get("redirect_uri") !== q.get("redirect_uri")) return res.writeHead(400).end("{}");
  const now = Math.floor(Date.now() / 1000);
  const text = `${part({ alg: "ES256", typ: "at+jwt", kid: "k1" })}.${part({ iss: account, aud: q.get("resource"), client_id: q.get("client_id"), sub: "u_host", sid: "s1", iat: now, exp: now + 600 })}`;
  const sig = sign("sha256", Buffer.from(text), { key: keys.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ access_token: `${text}.${sig}`, refresh_token: "r1" }));
}).listen(accountPort, "127.0.0.1");
accountServer.unref();

/* Platform's Worker. */
const name = readFileSync(join(app, "wrangler.toml"), "utf8").match(/^\[env\.staging\]\n(?:.*\n)*?name = "(.+)"/m)[1];
const platform = join(dir, "platform");
mkdirSync(platform);
writeFileSync(join(platform, "wrangler.toml"), `name = "platform-metering-staging"
main = "worker.js"
compatibility_date = "2026-11-01"
[[services]]
binding = "HOOKS"
service = "${name}"
entrypoint = "PlatformHooks"
[[services]]
binding = "MCP"
service = "${name}"
entrypoint = "McpHandler"
`);
writeFileSync(join(platform, "worker.js"), `import { WorkerEntrypoint } from "cloudflare:workers";
const limits = Object.fromEntries(["event_types", "bookings_per_month", "calendars", "workflows", "routing_forms"].map((m) => [m, 1e9]));
export class AppApi extends WorkerEntrypoint {
  allowance() { return { plan: "staging", limits }; }
  user(id) { return { id, email: id + "@example.com", name: "Asha Rao" }; }
  checkSession() { return { ok: true }; }
}
export default { async fetch(req, env) {
  const path = new URL(req.url).pathname;
  if (path === "/mcp") return env.MCP.fetch(req);
  if (path === "/up") return new Response("up");
  return Response.json((await env.HOOKS[path.slice(1)](...(await req.json()))) ?? null);
} };
`);

let cookies = {};
/** One request as a browser would send it: cookies kept, redirects not followed. */
async function go(path, body, headers = {}) {
  const form = body instanceof URLSearchParams;
  const r = await fetch(base + path, { method: body ? "POST" : "GET", redirect: "manual", signal: AbortSignal.timeout(20_000), body: body && (form ? body : JSON.stringify(body)),
    headers: { ...(form ? {} : { "content-type": "application/json" }), origin: base, cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; "), ...headers } });
  for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split("="); if (v) cookies[k] = v; else delete cookies[k]; }
  const text = await r.text();
  let json = {};
  try { json = JSON.parse(text); } catch { /* a page */ }
  return { ...json, status: r.status, text, to: r.headers.get("location") };
}
const act = (tool, args) => go("/api/action", { tool, args });
/** The host's screens aren't built here, so signed in means a host's call is answered. */
const signedIn = async () => (await act("list_event_types", {})).status === 200;
const hook = (method, ...args) => fetch(`http://127.0.0.1:${platformPort}/${method}`, { method: "POST", body: JSON.stringify(args) }).then((r) => r.json());
const assistant = (method, params, scope) => fetch(`http://127.0.0.1:${platformPort}/mcp`, { method: "POST", signal: AbortSignal.timeout(20_000), headers: { "content-type": "application/json", "cs-user-id": "u_host", "cs-scope": scope },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json());
/** Goes to Platform's sign-in and comes back with a code. */
async function signIn(desktop = "") {
  const q = new URL((await go("/login?provider=google" + desktop.replace("?", "&"))).to).searchParams, code = randomBytes(8).toString("hex");
  asked.set(code, q);
  return go(`/auth/callback?code=${code}&state=${q.get("state")}`);
}

await run("HOSTED", async () => {
  execFileSync(wrangler, ["d1", "migrations", "apply", "DB", "--local", "--env", "staging", "--persist-to", dir], { cwd: app, env, stdio: ["ignore", "ignore", "pipe"] });
  check("every migration applies to an empty database", true);
  // Platform first: the app connects to it only when it finds it running, and a sign-in before that fails.
  await serve(["--port", String(platformPort)], platform, `http://127.0.0.1:${platformPort}/up`);
  const vars = { ACCOUNT_URL: account, PLATFORM_JWKS: jwks, APP_URL: base, LINK_KEY: "smoke-link-key", TOKEN_KEY: "11".repeat(32) };
  const first = await serve(["--env", "staging", "--port", String(port), "--test-scheduled", ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`])], app, base + "/login?provider=google");
  check("it starts, and signing in goes to Platform", first.status === 303 && first.headers.get("location")?.startsWith(account + "/authorize?"), first.status);
  // The deploy workflow runs this against the live address, and says to take the app offline when it fails.
  const walled = await new Promise((done) => execFile("sh", [join(app, "tools/check-app.sh"), base, account], { env: { ...process.env, CHECK_TRIES: "1", CHECK_DELAY: "0" }, timeout: 30_000 },
    (error, out) => done({ ok: !error, out })));
  check("the deploy's own check of the app passes", walled.ok, walled.out);
  // And Platform needs a moment to find the app, over 10 seconds on a busy Mac. Until then it answers "not found", or logs a
  // lost connection: that isn't the app.
  const before = logs.length;
  for (const until = Date.now() + 45_000; Date.now() < until && !(await assistant("tools/list", {}, "").then(() => true, () => false));) await sleep(250);
  const waited = logs.splice(before).join("").split("\n");
  logs.push(waited.filter((l) => !/Network connection lost|jsonError|POST \/mcp 500/.test(l)).join("\n") + "\n");

  for (const [path, body] of [["setup", { code: "x", name: "A", email: "a@example.com", password: "smoke-only-password" }], ["password", { email: "a@example.com", password: "smoke-only-password" }],
    ["signup", { name: "A", email: "a@example.com", password: "smoke-only-password" }], ["magic-link", { email: "a@example.com" }], ["passkey-options", {}], ["google", new URLSearchParams()], ["cloudflare", new URLSearchParams()]]) {
    const r = await go("/auth/" + path, body);
    check(`its own sign-in is closed: ${path}`, r.status === 404 && !cookies.owner_session, r);
  }

  await signIn();
  check("signing in through Platform makes the account", await signedIn(), Object.keys(cookies));

  // The Mac app: a browser signs in, the person confirms, and the app swaps its code for a session in its own window.
  const proof = randomBytes(32).toString("base64url");
  cookies = {};
  const confirm = await signIn(`?desktop=45678.${sha(proof)}`);
  const back = await go("/auth/desktop/confirm", new URLSearchParams());
  const got = await go("/auth/desktop", { code: back.to && new URL(back.to).searchParams.get("code"), verifier: proof });
  check("the Mac app gets its sign-in back", confirm.status === 200 && back.to?.startsWith("http://127.0.0.1:45678/?code=") && Boolean(got.token), [confirm.status, back.status, got.status]);
  cookies = {};
  await go("/auth/resume", new URLSearchParams({ token: got.token }), { origin: "tauri://localhost" });
  check("and its window opens signed in", await signedIn(), Object.keys(cookies));

  await act("update_profile", { handle: "asha" });
  await act("create_event_type", { title: "Quick chat", slug: "chat", minutes: 30 });
  await act("set_availability", { confirm: true, windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 540, endMin: 1020 })) });
  const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10) + "T00:00:00Z";
  const open = (await go(`/api/slots?handle=asha&slug=chat&from=${day}&days=1`)).slots;
  const booked = await go("/api/book", { handle: "asha", slug: "chat", start: open?.[0], name: "Lina", email: "lina@example.com" });
  check("a guest books", booked.status === 201 && booked.manage_url?.startsWith(base), booked);

  check("an assistant lists bookings", !(await assistant("tools/call", { name: "list_bookings", arguments: {} }, "")).result?.isError);
  check("an assistant with no write permission changes nothing", (await assistant("tools/call", { name: "update_profile", arguments: { name: "X" } }, "")).result?.isError === true);
  for (const cron of ["* * * * *", "*/5 * * * *"]) check(`the timer runs: ${cron}`, (await fetch(`${base}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(cron)}`)).status === 200);

  const from = Date.now(), stranger = await hook("deleteUser", "u_stranger");
  check("deleting someone it never met is done at once", stranger.done === true && Date.now() - from < 2000, [stranger, Date.now() - from]);
  await hook("revoke", "u_host", { signedOutAt: null, sids: ["s1"] });
  check("signing out at Platform signs out here", !(await signedIn()));
  check("deleting the host closes their page", (await hook("deleteUser", "u_host")).done === true && (await go("/asha/chat")).status === 404);
  // Wrangler's own tracing complains when its database is busy; that isn't the app.
  const bad = logs.join("").split("\n").filter((l) => /uncaught|failed|error/i.test(l) && !l.includes("OTLP"));
  check("nothing failed out of sight", !bad.length, bad);
});
