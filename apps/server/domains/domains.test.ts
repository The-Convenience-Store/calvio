// An owner's own web address: proving it, going live, whose pages it shows, the links that use it, and losing it.
import { platformFake } from "../test/platform.fake.ts";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../index.ts";
import { exportData, deleteAccount } from "../account/account.ts";
import { checkDue } from "./domains.ts";
import { guestSite } from "../bookings/booking.ts";
import { flush } from "../mail/email.ts";
import { runTool } from "../assistant/mcp.ts";
import { DAY, refused, setup } from "../test/owner.fake.ts";

const realFetch = globalThis.fetch, realNow = Date.now, realError = console.error;
beforeEach(() => { globalThis.fetch = realFetch; Date.now = realNow; console.error = realError; });

const HOME = "https://book.test", CF = "https://cf.test", DNS = "https://dns.test";
const ON = { APP_URL: HOME, CF_ZONE_ID: "zone1", CF_API_TOKEN: "cf-token", CUSTOM_HOST_TARGET: "guests.book.test", CF_API_URL: CF, DNS_URL: DNS + "/q", RESEND_API_KEY: "re_x", EMAIL_FROM: "Bookings <b@book.test>" };

/** Two owners on a server with own addresses on, a pretend Cloudflare and DNS, and every email as it goes out. */
function town(over: Record<string, unknown> = {}) {
  let clock = realNow();
  Date.now = () => clock;
  const s = setup({ ...ON, ...over }), ava = s.owner("ava"), bo = s.owner("bo");
  const txt = new Map<string, string>(), hosts = new Map<string, { id: string; hostname: string; status: string; ssl: { status: string } }>(), calls: string[] = [], out: { to: string; subject: string; text: string }[] = [];
  let n = 0;
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input)), method = init.method ?? "GET";
    if (url.origin === DNS) { const v = txt.get(url.searchParams.get("name")!); return Response.json(v ? { Answer: [{ type: 16, data: `"${v}"` }] } : {}); }
    if (url.origin === "https://api.resend.com") { const m = JSON.parse(String(init.body)); out.push({ ...m, to: String([m.to].flat()[0]) }); return Response.json({ id: "m" + out.length }); }
    if (url.origin !== CF) return before(input, init);
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer cf-token");
    assert.ok(url.pathname.startsWith("/zones/zone1/custom_hostnames"));
    const id = url.pathname.split("/")[4];
    calls.push(`${method} ${id ?? ""}`.trim());
    if (method === "POST") {
      const b = JSON.parse(String(init.body));
      assert.deepEqual(b.ssl, { method: "http", type: "dv" });
      if ([...hosts.values()].some((h) => h.hostname === b.hostname)) return Response.json({ success: false }, { status: 409 });
      const h = { id: "ch_" + ++n, hostname: b.hostname, status: "pending", ssl: { status: "initializing" } };
      hosts.set(h.id, h);
      return Response.json({ success: true, result: h }, { status: 201 });
    }
    const h = hosts.get(id);
    if (!h) return Response.json({ success: false }, { status: 404 });
    if (method === "DELETE") hosts.delete(id);
    return Response.json({ success: true, result: h });
  }) as typeof fetch;
  let ip = 0;
  const ctx = { waitUntil() {} } as any;
  /** A request on any address, each from its own visitor so rate limits stay out of the way. */
  const at = (origin: string, path: string, init: RequestInit = {}) => worker.fetch(new Request(origin + path, { redirect: "manual", ...init, headers: { "cf-connecting-ip": `10.2.${++ip >> 8}.${ip & 255}`, ...(init.headers as object) } }), s.env, ctx);
  const post = (origin: string, path: string, body: object, headers: Record<string, string> = {}) => at(origin, path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const row = (u: any) => s.raw.prepare("SELECT * FROM custom_domains WHERE user_id = ?").get(u.id) as any;
  /** Cloudflare has seen the CNAME record and issued the certificate. */
  const ready = (u: any) => { const h = hosts.get(row(u).cf_id)!; h.status = "active"; h.ssl.status = "active"; };
  const again = async (ms = 61_000) => { clock += ms; await checkDue(s.env); };
  /** From typed to live. */
  const live = async (u: any, hostname: string) => {
    const made = await s.call(u, "set_custom_domain", { hostname, confirm: true });
    txt.set(made.records[1].name, made.records[1].value);
    await again(5 * 60_000);
    ready(u);
    await again(5 * 60_000);
    assert.equal(row(u).status, "live");
  };
  const slot = async (origin: string, u: any, slug: string, i = 0) => ((await (await at(origin, `/api/slots?handle=${u.handle}&slug=${slug}&from=${new Date(clock + 2 * DAY).toISOString()}&days=2`)).json()) as any).slots[i] as number;
  const book = async (origin: string, u: any, slug: string, more: object = {}) => { const r = await post(origin, "/api/book", { handle: u.handle, slug, start: await slot(HOME, u, slug, ++ip % 40), name: "Gia", email: "gia@example.com", ...more }); return { status: r.status, body: (await r.json()) as any }; };
  const sent = async (subject: RegExp, count: number) => { for (let i = 0; i < 200 && out.filter((m) => subject.test(m.subject)).length < count; i++) await new Promise((r) => setTimeout(r, 5)); return out.filter((m) => subject.test(m.subject)); };
  return { ...s, ava, bo, txt, hosts, calls, out, at, post, row, ready, again, live, book, sent, tick: (ms: number) => { clock += ms; } };
}

test("an address that can't be an owner's own is refused, and adding one asks first", async () => {
  const t = town();
  for (const [hostname, why] of [["Book.Ava.example", /small letters/], ["book.ava.example.", /dot at the end/], ["book.test", /name in front|belongs/], ["x.book.test", /belongs to this service/], ["guests.book.test", /belongs/],
    ["192.168.1.10", /isn't a web address/], ["co.uk", /name in front/], ["ava.example", /name in front/], ["https://book.ava.example", /only the address/], ["book.ava.example/x", /only the address/], ["book..ava.example", /isn't a web address/], ["", /Enter a web address/]] as const)
    await refused(t.call(t.ava, "set_custom_domain", { hostname, confirm: true }), why, 400);
  const asked = await t.call(t.ava, "set_custom_domain", { hostname: "book.ava.example" });
  assert.match(asked.status, /ask them to confirm/);
  assert.equal(t.row(t.ava), undefined);
  assert.deepEqual(t.calls, []);
  assert.deepEqual(await t.call(t.ava, "get_custom_domain"), { available: true, in_plan: true, domain: null });
});

test("a server without the Cloudflare settings has no own addresses, and answers on any address as before", async () => {
  const t = town({ CF_API_TOKEN: undefined });
  assert.deepEqual(await t.call(t.ava, "get_custom_domain"), { available: false });
  await refused(t.call(t.ava, "set_custom_domain", { hostname: "book.ava.example", confirm: true }), /isn't set up/, 400);
  assert.equal((await t.at("https://anything.example.org", "/ava")).status, 200);
});

test("on the hosted app only a plan that includes it can add an address", async () => {
  const t = town({ ACCOUNT_URL: "https://account.test", PLATFORM: platformFake("https://account.test") });
  const plan = (own: boolean) => t.raw.prepare("UPDATE users SET plan_json = ?, plan_at = ? WHERE id = 'ava'").run(JSON.stringify({ name: "Any", limits: {}, upgrade_url: null, own_address: own }), Date.now());
  plan(false);
  assert.equal((await t.call(t.ava, "get_custom_domain")).in_plan, false);
  await refused(t.call(t.ava, "set_custom_domain", { hostname: "book.ava.example", confirm: true }), /plan doesn't include/, 402);
  plan(true);
  assert.equal((await t.call(t.ava, "set_custom_domain", { hostname: "book.ava.example", confirm: true })).status, "waiting");
});

test("an address goes from typed to live once the TXT record, the CNAME record and the certificate are there", async () => {
  const t = town();
  const made = await t.call(t.ava, "set_custom_domain", { hostname: "book.ava.example", confirm: true });
  assert.equal(made.status, "waiting");
  assert.deepEqual(made.records.map((r: any) => [r.type, r.name]), [["CNAME", "book.ava.example"], ["TXT", "_booking-check.book.ava.example"]]);
  assert.equal(made.records[0].value, "guests.book.test");
  // Nothing is made at Cloudflare until the address is proven.
  await t.again(5 * 60_000);
  assert.deepEqual(t.calls, []);
  assert.match(t.row(t.ava).error, /TXT record/);
  assert.equal(await (await t.at("https://book.ava.example", "/")).text(), "Page not found");
  t.txt.set(made.records[1].name, "someone-elses-value");
  await t.again(5 * 60_000);
  assert.deepEqual(t.calls, []);
  t.txt.set(made.records[1].name, made.records[1].value);
  await t.again(5 * 60_000);
  assert.deepEqual(t.calls, ["POST", "GET ch_1"]);
  assert.equal(t.row(t.ava).status, "waiting");
  assert.match(t.row(t.ava).error, /CNAME/);
  t.hosts.get("ch_1")!.status = "active";
  await t.again(5 * 60_000);
  assert.match(t.row(t.ava).error, /certificate/);
  assert.equal((await t.at("https://book.ava.example", "/")).status, 404);
  t.ready(t.ava);
  // The owner can look now without waiting for the job, a minute apart at most.
  t.tick(61_000);
  const now = await t.call(t.ava, "set_custom_domain", { hostname: "book.ava.example" });
  assert.equal(now.status, "live");
  assert.equal(now.problem, undefined);
  assert.equal((await t.call(t.ava, "get_custom_domain")).domain.url, "https://book.ava.example");
  const page = await t.at("https://book.ava.example", "/");
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Ava Lee/);
  await refused(t.call(t.ava, "set_custom_domain", { hostname: "meet.ava.example", confirm: true }), /already have book\.ava\.example/);
  assert.equal((await exportData(t.env, t.ava) as any).custom_domain.hostname, "book.ava.example");
});

test("two owners can't hold the same address, and one left waiting for 7 days is let go", async () => {
  const t = town();
  // Waiting on it holds nothing, so nobody can block an address that isn't theirs.
  const b = await t.call(t.bo, "set_custom_domain", { hostname: "book.ava.example", confirm: true });
  const a = await t.call(t.ava, "set_custom_domain", { hostname: "book.ava.example", confirm: true });
  assert.notEqual(a.records[1].value, b.records[1].value);
  t.txt.set(a.records[1].name, a.records[1].value);
  await t.again(5 * 60_000);
  t.ready(t.ava);
  await t.again(5 * 60_000);
  assert.equal(t.row(t.ava).status, "live");
  assert.equal(t.row(t.bo).cf_id, null);
  assert.match(await (await t.at("https://book.ava.example", "/")).text(), /Ava Lee/);
  await refused(t.call(t.bo, "set_custom_domain", { hostname: "book.ava.example", confirm: true }), /already in use here/);
  const cara = t.owner("cara");
  await refused(t.call(cara, "set_custom_domain", { hostname: "book.ava.example", confirm: true }), /already in use here/);
  // Even with Ava's value copied into DNS, Bo's own value is what's looked for.
  await t.again(5 * 60_000);
  assert.equal(t.row(t.bo).cf_id, null);
  await t.again(7 * DAY);
  assert.equal(t.row(t.bo), undefined);
  assert.equal(t.row(t.ava).status, "live");
  assert.equal(t.hosts.size, 1);
});

test("an owner's address never shows, books or manages anything of another owner's", async () => {
  const t = town(), A = "https://book.ava.example";
  for (const u of [t.ava, t.bo]) await t.call(u, "create_event_type", { slug: u.handle + "-call", title: `Call with ${u.handle}`, minutes: 30 });
  await t.live(t.ava, "book.ava.example");
  const bos = await t.book(HOME, t.bo, "bo-call"), boToken = bos.body.manage_url.split("/").pop();
  assert.equal(bos.status, 201);
  const once = await t.call(t.bo, "create_single_use_link", { event_type_id: (await t.call(t.bo, "list_event_types"))[0].id });
  const gone = async (r: Response | Promise<Response>) => { const res = await r; assert.equal(res.status, 404, res.url); assert.doesNotMatch(await res.text(), /bo-call|Call with bo/); };
  // Pages
  for (const path of ["/bo", "/bo/bo-call", "/bo-call", "/manage/" + boToken, "/manage/" + boToken + "/reschedule", "/once/" + once.token, "/team/anyone", "/poll/anything"]) await gone(t.at(A, path));
  // What the pages call
  assert.equal((await t.at(A, `/api/slots?handle=bo&slug=bo-call&days=2`)).status, 404);
  assert.equal((await t.at(A, `/api/slots?once=${once.token}&days=2`)).status, 404);
  assert.equal((await t.at(A, `/api/manage/${boToken}/slots`)).status, 404);
  const start = Date.now() + 3 * DAY;
  for (const body of [{ handle: "bo", slug: "bo-call", start }, { once: once.token, start }, { handle: "team/x", slug: "bo-call", start }])
    assert.equal((await t.post(A, "/api/book", { name: "Gia", email: "gia@example.com", ...body })).status, 404, JSON.stringify(body));
  assert.equal((await t.post(A, `/api/manage/${boToken}/cancel`, {})).status, 404);
  assert.equal((await t.post(A, "/api/waitlist", { handle: "bo", slug: "bo-call", name: "Gia", email: "gia@example.com" })).status, 404);
  assert.equal(t.raw.prepare("SELECT status FROM bookings WHERE id = ?").get(bos.body.id)!.status, "confirmed");
  assert.equal(t.raw.prepare("SELECT COUNT(*) AS n FROM bookings WHERE user_id = 'bo'").get()!.n, 1);
  assert.equal(t.raw.prepare("SELECT used_at FROM once_links WHERE token = ?").get(once.token)!.used_at, null);
  // The same things are all there on this server's own address.
  assert.equal((await t.at(HOME, "/manage/" + boToken)).status, 200);
  assert.equal((await t.at(HOME, "/once/" + once.token)).status, 200);
});

test("a guest books, moves and cancels without leaving the owner's address, with the handle left out", async () => {
  const t = town(), A = "https://book.ava.example";
  await t.call(t.ava, "create_event_type", { slug: "intro", title: "Intro call", minutes: 30 });
  await t.live(t.ava, "book.ava.example");
  assert.match(await (await t.at(A, "/")).text(), /Intro call/);
  assert.match(await (await t.at(A, "/intro")).text(), /Intro call/);
  const moved = await t.at(A, "/ava/intro?month=2");
  assert.equal(moved.status, 303);
  assert.equal(moved.headers.get("location"), "/intro?month=2");
  assert.equal((await t.at(A, "/ava")).headers.get("location"), "/");
  // The page asks with the handle it was made with, which here is always Ava's.
  const b = await t.book(A, t.ava, "intro");
  assert.equal(b.status, 201, JSON.stringify(b.body));
  assert.match(b.body.manage_url, /^https:\/\/book\.ava\.example\/manage\//);
  const token = b.body.manage_url.split("/").pop();
  assert.match(await (await t.at(A, "/manage/" + token)).text(), /Intro call/);
  const { slots } = (await (await t.at(A, `/api/manage/${token}/slots?from=${new Date(Date.now() + 3 * DAY).toISOString()}&days=2`)).json()) as any;
  assert.equal((await t.post(A, `/api/manage/${token}/reschedule`, { start: slots[3] })).status, 200);
  assert.equal(t.raw.prepare("SELECT start_utc FROM bookings WHERE id = ?").get(b.body.id)!.start_utc, slots[3]);
  assert.equal((await t.post(A, `/api/manage/${token}/cancel`, {})).status, 200);
  assert.equal(t.raw.prepare("SELECT status FROM bookings WHERE id = ?").get(b.body.id)!.status, "cancelled");
  // Emails, and the calendar file in them, carry the owner's address. What the booking keeps is still this server's.
  const mails = await t.sent(/./, 3), guest = mails.filter((m) => m.to === "gia@example.com");
  assert.ok(guest.length >= 2);
  for (const m of guest) { assert.match(m.text, /https:\/\/book\.ava\.example\/(manage\/|ava)/); assert.doesNotMatch(m.text, /book\.test/); }
  assert.equal(t.raw.prepare("SELECT origin FROM bookings WHERE id = ?").get(b.body.id)!.origin, HOME);
  // The owner's own lists give links on their address too.
  const asAva = { ...t.env, origin: HOME, site: await guestSite(t.env, "ava", HOME) }, asBo = { ...t.env, origin: HOME, site: await guestSite(t.env, "bo", HOME) }, id = (await t.call(t.ava, "list_event_types"))[0].id;
  assert.match(((await runTool(asAva, t.ava, "create_single_use_link", { event_type_id: id }, false)) as any).url, /^https:\/\/book\.ava\.example\/once\//);
  assert.equal(asBo.site, HOME);
});

test("sign-in, the dashboard, MCP and callbacks aren't on an owner's address, and no cookie is ever set there", async () => {
  const t = town(), A = "https://book.ava.example";
  await t.live(t.ava, "book.ava.example");
  for (const path of ["/auth/callback", "/auth/magic", "/oauth/google/callback", "/join/abc", "/api/version", "/api/account", "/email/events", "/app/assets/index.js"]) {
    const res = await t.at(A, path);
    assert.equal(res.status, 404, path);
    assert.equal(await res.text(), "Page not found", path);
    assert.equal(res.headers.get("set-cookie"), null);
  }
  // One word after the address is an event type's link ending here, so these are just ones Ava doesn't have.
  for (const path of ["/login", "/logout", "/dashboard", "/app/", "/mcp", "/botcheck?at=book.ava.example"]) {
    const res = await t.at(A, path), text = await res.text();
    assert.equal(res.status, 404, path);
    assert.match(text, /find that page/);
    assert.doesNotMatch(text, /password|Sign in|turnstile/i);
    assert.equal(res.headers.get("set-cookie"), null);
    assert.equal(res.headers.get("location"), null);
  }
  for (const path of ["/mcp", "/api/action", "/auth/password", "/auth/setup", "/email/events", "/api/telemetry", "/ava"]) assert.equal(await (await t.post(A, path, {})).text(), "Page not found", path);
  assert.equal(await (await t.at(A, "/", { method: "PUT" })).text(), "Page not found");
  // An address nobody has here, or one still waiting, gets the same.
  await t.call(t.bo, "set_custom_domain", { hostname: "book.bo.example", confirm: true });
  for (const origin of ["https://book.bo.example", "https://unknown.example.org", "https://ava.book.test"]) assert.equal(await (await t.at(origin, "/ava")).text(), "Page not found");
  for (const path of ["/", "/privacy", "/terms", "/embed.js"]) { const res = await t.at(A, path); assert.equal(res.status, 200, path); assert.equal(res.headers.get("set-cookie"), null); }
  // Both tab icons: the plain calendar is for an owner who hides the app's name.
  t.env.ASSETS = { fetch: async () => new Response("<svg/>") };
  for (const icon of ["favicon", "calendar"]) assert.equal(await (await t.at(A, `/app/${icon}.svg`)).text(), "<svg/>", icon);
  // This server's own address is unchanged.
  assert.notEqual(await (await t.at(HOME, "/login")).text(), "Page not found");
  assert.equal((await t.at(HOME, "/ava")).status, 200);
});

test("rate limits and the bot check work on an owner's address as they do on this server's", async (clockTest) => {
  // The limits count by the clock's minute, so the clock stands still.
  const stopped = Date.now();
  clockTest.mock.method(Date, "now", () => stopped);
  const t = town({ TURNSTILE_SITE_KEY: "site-key", TURNSTILE_SECRET: "ts-secret" }), A = "https://book.ava.example";
  await t.call(t.ava, "create_event_type", { slug: "intro", title: "Intro call", minutes: 30 });
  await t.live(t.ava, "book.ava.example");
  const own = await t.at(A, "/intro"), page = await own.text(), csp = own.headers.get("content-security-policy")!;
  // The widget can't list every owner's address, so it runs in a frame from this server's.
  assert.doesNotMatch(page, /challenges\.cloudflare\.com/);
  assert.match(page, /https:\/\/book\.test"/);
  assert.match(page, /\/botcheck\?at=/);
  assert.match(csp, /frame-src https:\/\/book\.test;/);
  assert.doesNotMatch(csp, /challenges/);
  assert.match(await (await t.at(HOME, "/ava/intro")).text(), /challenges\.cloudflare\.com\/turnstile/);
  const frame = await t.at(HOME, "/botcheck?at=book.ava.example&i=1");
  assert.equal(frame.status, 200);
  assert.match(frame.headers.get("content-security-policy")!, /frame-ancestors https:\/\/book\.ava\.example$/);
  assert.match(await frame.text(), /"site-key"[\s\S]*"https:\/\/book\.ava\.example"/);
  for (const at of ["evil.example.org", "book.test", "", "book.ava.example\"><script>"]) assert.equal((await t.at(HOME, "/botcheck?at=" + encodeURIComponent(at))).status, 404);
  // No answer from the check, no booking.
  const tries: string[] = [], real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (!String(input).includes("/turnstile/v0/siteverify")) return real(input, init);
    const sentBody = init!.body as URLSearchParams;
    tries.push(sentBody.get("response")!);
    return Response.json({ success: sentBody.get("response") === "passed" });
  }) as typeof fetch;
  assert.equal((await t.book(A, t.ava, "intro")).status, 403);
  assert.equal((await t.book(A, t.ava, "intro", { turnstile: "passed" })).status, 201);
  assert.deepEqual(tries, ["", "passed"]);
  // Ten tries a minute from one visitor, here as anywhere.
  const from = { "cf-connecting-ip": "10.9.9.9" };
  let last = 0;
  for (let i = 0; i < 11; i++) last = (await t.post(A, "/api/book", { handle: "ava", slug: "intro", start: 1, name: "Gia", email: "gia@example.com", turnstile: "passed" }, from)).status;
  assert.equal(last, 429);
});

test("when the records go, new links return to this server's address, the owner hears once, and no old link on ours breaks", async () => {
  const t = town(), A = "https://book.ava.example";
  await t.call(t.ava, "create_event_type", { slug: "intro", title: "Intro call", minutes: 30 });
  await t.live(t.ava, "book.ava.example");
  const b = await t.book(A, t.ava, "intro"), token = b.body.manage_url.split("/").pop();
  await t.sent(/./, 2);
  // Looked at once a day while live.
  t.hosts.get("ch_1")!.status = "moved";
  const before = t.calls.length;
  await t.again(60 * 60_000);
  assert.equal(t.calls.length, before);
  await t.again(DAY);
  assert.equal(t.row(t.ava).status, "failed");
  assert.match(t.row(t.ava).error, /no longer points here/);
  assert.equal(await (await t.at(A, "/")).text(), "Page not found");
  await t.again(5 * 60_000);
  await t.again(5 * 60_000);
  await flush(t.env);
  const lost = await t.sent(/stopped working/, 1);
  assert.deepEqual(lost.map((m) => m.to), ["ava@example.com"]);
  assert.match(lost[0].text, /https:\/\/book\.test\/dashboard#settings/);
  // The link the guest already has opens on this server's address, and what's sent from now on uses it.
  assert.equal((await t.at(HOME, "/manage/" + token)).status, 200);
  t.out.length = 0;
  assert.equal((await t.post(HOME, `/api/manage/${token}/cancel`, {})).status, 200);
  const after = (await t.sent(/./, 2)).filter((m) => m.to === "gia@example.com");
  assert.ok(after.length);
  for (const m of after) assert.doesNotMatch(m.text, /book\.ava\.example/);
  // Putting the record back brings it back by itself.
  t.ready(t.ava);
  await t.again(5 * 60_000);
  assert.equal(t.row(t.ava).status, "live");
  assert.equal((await t.at(A, "/")).status, 200);
  // Gone for 7 days, it's removed, at Cloudflare too.
  t.hosts.get("ch_1")!.status = "moved";
  await t.again(DAY + 1);
  await t.again(7 * DAY + 1);
  assert.equal(t.row(t.ava), undefined);
  assert.equal(t.hosts.size, 0);
});

test("removing asks first, takes the address away at Cloudflare, and someone else can then prove it", async () => {
  const t = town(), A = "https://book.ava.example";
  await t.live(t.ava, "book.ava.example");
  const asked = await t.call(t.ava, "remove_custom_domain");
  assert.match(asked.status, /ask them to confirm/);
  assert.equal(asked.remove, "book.ava.example");
  assert.equal(t.row(t.ava).status, "live");
  assert.deepEqual(await t.call(t.ava, "remove_custom_domain", { confirm: true }), { removed: "book.ava.example" });
  assert.equal(t.hosts.size, 0);
  assert.equal(await (await t.at(A, "/")).text(), "Page not found");
  assert.equal((await t.at(HOME, "/ava")).status, 200);
  await refused(t.call(t.ava, "remove_custom_domain", { confirm: true }), /haven't added/, 404);
  // Ava's old TXT record is still there. Bo needs his own.
  await t.call(t.bo, "set_custom_domain", { hostname: "book.ava.example", confirm: true });
  await t.again(5 * 60_000);
  assert.equal(t.row(t.bo).cf_id, null);
  t.txt.set("_booking-check.book.ava.example", t.row(t.bo).check_token);
  await t.again(5 * 60_000);
  t.ready(t.bo);
  await t.again(5 * 60_000);
  assert.match(await (await t.at(A, "/")).text(), /Ava Lee/);
});

test("closing an account takes its address away first", async () => {
  const t = town();
  await t.live(t.ava, "book.ava.example");
  await deleteAccount(t.env, t.ava);
  assert.equal(t.hosts.size, 0);
  assert.equal(t.row(t.ava), undefined);
  assert.equal(await (await t.at("https://book.ava.example", "/")).text(), "Page not found");
});

const ENDING = /^Pick another ending for this link/, saved = (t: ReturnType<typeof town>, id: string) => t.raw.prepare("SELECT slug, title FROM event_types WHERE id = ?").get(id) as { slug: string; title: string };
/** One made before these endings were refused. */
const older = async (t: ReturnType<typeof town>, slug: string) => {
  const et = await t.call(t.ava, "create_event_type", { slug: "intro", title: "Intro call", minutes: 30 });
  t.raw.prepare("UPDATE event_types SET slug = ? WHERE id = ?").run(slug, et.id);
  return et.id as string;
};

test("a link ending that opens another page on an owner's address is refused, new or changed", async () => {
  const t = town(), A = "https://book.ava.example", id = await older(t, "privacy");
  await t.live(t.ava, "book.ava.example");
  // Why: the guest gets the privacy page, and the owner's front page for the handle.
  assert.doesNotMatch(await (await t.at(A, "/privacy")).text(), /Intro call/);
  assert.equal((await t.at(A, "/ava")).headers.get("location"), "/");
  const other = await t.call(t.ava, "create_event_type", { slug: "chat", title: "Chat", minutes: 30 });
  for (const slug of ["privacy", "terms", "ava"]) {
    await refused(t.call(t.ava, "create_event_type", { slug, title: "New", minutes: 30 }), ENDING, 400);
    await refused(t.call(t.ava, "update_event_type", { id: other.id, slug }), ENDING, 400);
  }
  assert.equal(saved(t, other.id).slug, "chat");
  // Someone else's handle is no page of this owner's.
  await t.call(t.ava, "create_event_type", { slug: "bo", title: "With Bo", minutes: 30 });
  assert.match(await (await t.at(A, "/bo")).text(), /With Bo/);
  assert.equal(saved(t, id).slug, "privacy");
});

test("an older event type with such an ending still saves its other changes, and can move to a good one", async () => {
  for (const slug of ["privacy", "terms", "ava"]) {
    const t = town(), id = await older(t, slug);
    await t.call(t.ava, "update_event_type", { id, slug, title: "New title" });
    assert.deepEqual({ ...saved(t, id) }, { slug, title: "New title" });
    await t.call(t.ava, "update_event_type", { id, slug: "intro" });
    await refused(t.call(t.ava, "update_event_type", { id, slug }), ENDING, 400);
  }
});

test("a handle that's already the ending of one of the owner's links is refused, and nobody else's counts", async () => {
  const t = town(), et = await t.call(t.ava, "create_event_type", { slug: "coaching", title: "Coaching", minutes: 30 });
  await refused(t.call(t.ava, "update_profile", { handle: "coaching", name: "Ava B" }), /^One of your booking links ends in that/, 400);
  assert.deepEqual({ ...t.raw.prepare("SELECT handle, name FROM users WHERE id = 'ava'").get() as object }, { handle: "ava", name: "Ava Lee" });
  // An owner whose link already ends in their handle can still save the rest.
  const id = await older(t, "ava");
  await t.call(t.ava, "update_profile", { handle: "ava", name: "Ava B" });
  assert.equal(saved(t, id).slug, "ava");
  // Another owner's link doesn't count, and neither does a deleted one.
  await t.call(t.bo, "create_event_type", { slug: "mentoring", title: "Mentoring", minutes: 30 });
  await t.call(t.ava, "update_profile", { handle: "mentoring" });
  await t.call(t.ava, "delete_event_type", { id: et.id, confirm: true });
  await t.call(t.ava, "update_profile", { handle: "coaching" });
});

test("an address Cloudflare wouldn't take down isn't forgotten here", async () => {
  const t = town();
  await t.live(t.ava, "book.ava.example");
  const cloudflare = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => (init?.method === "DELETE" ? Response.json({ success: false }, { status: 500 }) : cloudflare(input, init))) as typeof fetch;
  await assert.rejects(t.call(t.ava, "remove_custom_domain", { confirm: true }), /couldn't remove/);
  assert.equal(t.row(t.ava).hostname, "book.ava.example");
});
