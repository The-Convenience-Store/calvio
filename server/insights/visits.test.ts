// Visits to booking pages: what's counted, what the owner is shown, and that a count that fails never stops a booking.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../index.ts";
import { deleteAccount, exportData } from "../account/account.ts";
import { sessionCookie } from "../auth/auth.ts";
import { hashToken } from "../bookings/booking.ts";
import { runTool } from "../assistant/mcp.ts";
import { DAY, setup } from "../test/owner.fake.ts";
import { pruneVisits } from "./visits.ts";

async function host(more: Record<string, unknown> = {}, env: Record<string, unknown> = {}) {
  const s = setup(env), ava = s.owner("ava");
  const run = (tool: string, args: Record<string, unknown> = {}) => runTool(s.env, ava, tool, args) as Promise<any>;
  await run("create_event_type", { slug: "coach", title: "Coaching", minutes: 30, ...more });
  const jobs: Promise<unknown>[] = [];
  /** A request, and everything it left to do after its answer. */
  const send = async (path: string, init?: RequestInit) => {
    const res = await worker.fetch(new Request("https://book.test" + path, init), s.env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as any);
    await Promise.all(jobs.splice(0));
    return res;
  };
  const post = (path: string, body: object, ip = "203.0.113.1", headers: Record<string, string> = {}) =>
    send(path, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip, ...headers }, body: JSON.stringify(body) });
  const visit = (more: object = {}, ip?: string, headers?: Record<string, string>) => post("/api/visit", { handle: "ava", slug: "coach", step: "visit", ...more }, ip, headers);
  const picked = (more: object = {}, ip?: string) => visit({ step: "picked", ...more }, ip);
  const times = async () => ((await (await send(`/api/slots?handle=ava&slug=coach&from=${new Date(Date.now() + DAY).toISOString()}&days=20`)).json()) as { slots: number[] }).slots;
  const seen = async () => (await run("get_insights")).visits;
  /** Rows written so far, as SQLite counts them. */
  const changes = () => (s.raw.prepare("SELECT total_changes() AS n").get() as { n: number }).n;
  const rows = () => s.raw.prepare("SELECT kind, source, visits, no_time, picked, booked FROM visits ORDER BY kind, source").all().map((r) => ({ ...r })) as any[];
  return { ...s, ava, run, send, post, visit, picked, times, seen, rows, changes };
}

test("a visit, a picked time and a booking are counted by where the guest came from", async () => {
  const s = await host(), [start] = await s.times();
  const from = { site: "News.Example.com" };
  assert.equal((await s.visit(from)).status, 204);
  await s.picked(from);
  const booked = await s.post("/api/book", { handle: "ava", slug: "coach", start, name: "Gia", email: "gia@example.com", seen: from });
  assert.equal(booked.status, 201);
  assert.deepEqual(s.rows(), [{ kind: "site", source: "news.example.com", visits: 1, no_time: 0, picked: 1, booked: 1 }]);
  const got = await s.run("get_insights");
  assert.deepEqual(got.visits, { total: 1, picked_time: 1, booked: 1, no_free_time: 0, sources: [{ kind: "site", name: "news.example.com", visits: 1, picked_time: 1, booked: 1 }], stopped_days: [] });
  assert.deepEqual(got.event_types[0].visits, { total: 1, picked_time: 1, booked: 1, no_free_time: 0 });
});

test("a quick reload isn't counted again, and picked needs a visit from the same address", async () => {
  const s = await host();
  await s.picked({}, "203.0.113.9");
  assert.deepEqual(s.rows(), []);
  await s.visit();
  await s.visit();
  await s.picked();
  await s.picked();
  assert.deepEqual(s.rows(), [{ kind: "direct", source: "", visits: 1, no_time: 0, picked: 1, booked: 0 }]);
});

test("a tag is named only from 5 visits, and each step is capped at the one before", async () => {
  const s = await host();
  for (let n = 0; n < 4; n++) await s.visit({ tag: "For Sam" }, `203.0.113.${n}`);
  for (let n = 0; n < 5; n++) await s.visit({ tag: "autumn" }, `198.51.100.${n}`);
  s.raw.prepare("UPDATE visits SET booked = 9 WHERE source = 'autumn'").run();
  assert.deepEqual((await s.seen()).sources, [{ kind: "tag", name: "autumn", visits: 5, picked_time: 0, booked: 0 }, { kind: "other", name: null, visits: 4, picked_time: 0, booked: 0 }]);
  const out = JSON.stringify((await exportData(s.env, s.ava)).visits);
  assert.match(out, /autumn/);
  assert.doesNotMatch(out, /sam/);
});

test("10 tags and sites a day for one link, then they go to Other; an address with @ is not kept", async () => {
  const s = await host();
  await Promise.all(Array.from({ length: 12 }, (_, n) => s.visit({ tag: "t" + n }, `203.0.113.${n}`)));
  await s.visit({ tag: "sam@example.com" }, "198.51.100.1");
  const rows = s.rows();
  assert.equal(rows.filter((r) => r.kind === "tag").length, 10);
  assert.deepEqual(rows.filter((r) => r.kind !== "tag").map((r) => [r.kind, r.visits]), [["direct", 1], ["other", 2]]);
  assert.doesNotMatch(JSON.stringify(rows), /@/);
});

test("no free time in the next 7 days is flagged, and a time in the past says nothing", async () => {
  const s = await host(), now = Date.now();
  const cases = [["none", 1], [now + 8 * DAY, 1], [now + 6 * DAY, 0], [now - DAY, 0], ["junk", 0], [undefined, 0]] as const;
  for (const [n, [first]] of cases.entries()) await s.visit({ first }, `203.0.113.${n}`);
  assert.equal(s.rows()[0].no_time, cases.reduce((t, c) => t + c[1], 0));
  assert.equal((await s.seen()).no_free_time, 2);
});

test("with 7 days or more of minimum notice there's no number", async () => {
  const s = await host({ min_notice: 10080 });
  await s.visit({ first: "none" });
  assert.equal(s.rows()[0].no_time, 0);
  const got = await s.run("get_insights");
  assert.equal(got.visits.no_free_time, null);
  assert.equal(got.event_types[0].visits.no_free_time, null);
});

test("a name seen as a site and as a tag shows once; a tag under 5 still goes to Other", async () => {
  const s = await host();
  await s.visit({ site: "linkedin.com" }, "203.0.113.200");
  await s.visit({ site: "news.example.com" }, "203.0.113.201");
  await s.visit({ tag: "news.example.com" }, "203.0.113.202");
  for (let n = 0; n < 5; n++) await s.visit({ tag: "linkedin.com" }, `198.51.100.${n}`);
  assert.deepEqual((await s.seen()).sources.map((x: any) => [x.kind, x.name, x.visits]), [["site", "linkedin.com", 6], ["site", "news.example.com", 1], ["other", null, 1]]);
});

test("a message for a link that isn't there logs nothing", async (t) => {
  const s = await host(), errors = t.mock.method(console, "error", () => {});
  assert.equal((await s.visit({ slug: "nope" })).status, 204);
  assert.equal((await s.visit({ handle: "nobody" })).status, 204);
  assert.equal((await s.visit({ handle: "team/nope" })).status, 204);
  assert.equal(errors.mock.callCount(), 0);
});

test("a deleted type with visits and no bookings isn't listed", async () => {
  const s = await host();
  await s.visit();
  const id = (await s.run("list_event_types"))[0].id as string;
  s.raw.prepare("UPDATE event_types SET active = 0 WHERE id = ?").run(id);
  assert.deepEqual((await s.run("get_insights")).event_types, []);
});

test("a long site name keeps its end, where the real domain is", async () => {
  const s = await host();
  await s.visit({ site: "accounts.google.com.sign-in.check.attacker.example" });
  assert.equal(s.rows()[0].source, "ounts.google.com.sign-in.check.attacker.example".slice(-40));
});

test("reloads at the same moment write once", async () => {
  const s = await host(), real = s.env.DB.prepare;
  // Every read answers late, so all twenty have looked before any of them writes.
  const late = (st: any): any => ({ ...st, bind: (...a: unknown[]) => late(st.bind(...a)), first: async () => { await new Promise((r) => setTimeout(r, 5)); return st.first(); } });
  s.env.DB.prepare = (sql: string) => late(real(sql));
  await s.times(); // the day's salt is made before counting starts
  const before = s.changes();
  await Promise.all(Array.from({ length: 20 }, () => s.visit()));
  assert.equal(s.changes() - before, 3, "one reload row, one place taken and one total");
});

test("the account export asks the database no more often for 60 event types than for one", async () => {
  const s = await host(), today = Math.floor(Date.now() / DAY);
  const real = s.env.DB.prepare;
  let asked = 0;
  s.env.DB.prepare = (sql: string) => (asked++, real(sql));
  const count = async () => { asked = 0; const got = await exportData(s.env, s.ava); return { asked, got }; };
  const one = await count();
  for (let n = 0; n < 59; n++) s.insert("event_types", { id: "et_" + n, user_id: "ava", slug: "s" + n, title: "T" + n, minutes: 30, active: n % 2 });
  const first = (await s.run("list_event_types")).find((t: any) => t.slug === "coach").id as string;
  for (const id of [first, "et_0", "et_1"]) s.insert("visits", { event_type_id: id, day: today, kind: "site", source: "a.example", visits: 3, picked: 2, booked: 1 });
  const many = await count();
  assert.equal(many.asked, one.asked);
  const line = { total: 3, picked_time: 2, booked: 1, no_free_time: 0, sources: [{ kind: "site", name: "a.example", visits: 3, picked_time: 2, booked: 1 }] };
  assert.deepEqual(many.got.visits, [first, "et_0", "et_1"].map((event_type_id) => ({ event_type_id, ...line })));
});

/** Answers every read late, so calls made together have all looked before any of them writes. */
const lateReads = (db: any) => {
  const real = db.prepare, late = (st: any): any => ({ ...st, bind: (...a: unknown[]) => late(st.bind(...a)), first: async () => { await new Promise((r) => setTimeout(r, 5)); return st.first(); } });
  db.prepare = (sql: string) => late(real(sql));
};

test("50 new visits at once with the number at 5 count 5", async () => {
  const s = await host({}, { VISITS_A_DAY: "5" });
  await s.times();
  lateReads(s.env.DB);
  await Promise.all(Array.from({ length: 50 }, (_, n) => s.visit({}, `203.0.113.${n}`)));
  assert.equal(s.rows().reduce((n, r) => n + r.visits, 0), 5);
});

test("a repeat never reads the day's rows", async () => {
  const s = await host();
  await s.visit();
  const real = s.env.DB.prepare, asked: string[] = [];
  s.env.DB.prepare = (sql: string) => (asked.push(sql), real(sql));
  await s.visit();
  assert.ok(asked.length);
  assert.deepEqual(asked.filter((q) => /\bFROM visits\b/.test(q)), []);
  assert.equal(s.raw.prepare("SELECT n FROM visit_days").get()!.n, 1);
});

test("a booking through a one-time link isn't counted", async () => {
  const s = await host(), [start] = await s.times();
  const link = await s.run("create_single_use_link", { event_type_id: (await s.run("list_event_types"))[0].id });
  const booked = await s.post("/api/book", { once: link.token, start, name: "Gia", email: "gia@example.com", seen: {} });
  assert.equal(booked.status, 201);
  assert.deepEqual(s.rows(), []);
});

test("only JSON is taken", async () => {
  const s = await host();
  const form = await s.send("/api/visit", { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ handle: "ava", slug: "coach" }) });
  assert.equal(form.status, 415);
  assert.deepEqual(s.rows(), []);
});

test("a quick reload writes nothing, and picks are once a day, so never more than visits", async (t) => {
  // Midday: in a day's last hour, an hour on is the next day.
  let now = Math.floor(Date.now() / DAY) * DAY + DAY / 2;
  t.mock.method(Date, "now", () => now);
  const s = await host();
  await s.visit();
  await s.picked();
  const before = s.changes();
  for (let n = 0; n < 40; n++) { await s.visit(); await s.picked(); }
  assert.equal(s.changes(), before);
  // An hour on, the visit counts again and the pick doesn't.
  now += 3_600_000;
  await s.visit();
  await s.picked();
  assert.deepEqual([s.rows()[0].visits, s.rows()[0].picked], [2, 1]);
});

test("past the day's number nothing is written, a booking still works, and the day is named", async () => {
  const s = await host({}, { VISITS_A_DAY: "2" }), [start] = await s.times();
  await s.visit({}, "203.0.113.1");
  await s.visit({}, "203.0.113.2");
  const kept = () => JSON.stringify([s.rows(), s.raw.prepare("SELECT key, n, at FROM rate_limits WHERE key LIKE 'seen:%' OR key LIKE 'visit:%' ORDER BY key").all(), s.raw.prepare("SELECT * FROM visit_days").all()]);
  const before = kept();
  await s.visit({}, "203.0.113.3");
  await s.picked({}, "203.0.113.1");
  const booked = await s.post("/api/book", { handle: "ava", slug: "coach", start, name: "Gia", email: "gia@example.com", seen: {} });
  assert.equal(booked.status, 201);
  assert.equal(kept(), before);
  const day = new Date(Math.floor(Date.now() / DAY) * DAY).toISOString().slice(0, 10);
  assert.deepEqual((await s.seen()).stopped_days, [day]);
});

test("VISITS_A_DAY off counts past the default, and unset stops at 2,500", async () => {
  for (const [env, counted] of [[{}, 1], [{ VISITS_A_DAY: "off" }, 2]] as const) {
    const s = await host({}, env);
    s.insert("visit_days", { day: Math.floor(Date.now() / DAY), n: 2499 });
    await s.visit({}, "203.0.113.1");
    await s.visit({}, "203.0.113.2");
    assert.equal(s.rows().reduce((n, r) => n + r.visits, 0), counted);
  }
});

test("the owner's own visits and bookings, signed in, aren't counted", async () => {
  const s = await host(), [start] = await s.times();
  s.raw.prepare("INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (?, 'ava', ?)").run(await hashToken("tok"), Date.now() + DAY);
  const cookie = sessionCookie(new Request("https://book.test/"), "tok").split(";")[0]!;
  await s.visit({}, undefined, { cookie });
  await s.post("/api/book", { handle: "ava", slug: "coach", start, name: "Gia", email: "gia@example.com", seen: {} }, undefined, { cookie });
  assert.deepEqual(s.rows(), []);
});

test("with the visits table missing, pages and bookings still work", async (t) => {
  const s = await host(), [start] = await s.times(), errors = t.mock.method(console, "error", () => {});
  s.raw.exec("DROP TABLE visits");
  assert.equal((await s.send("/ava/coach")).status, 200);
  assert.equal((await s.visit()).status, 204);
  const booked = await s.post("/api/book", { handle: "ava", slug: "coach", start, name: "Gia", email: "gia@example.com", seen: {} });
  assert.equal(booked.status, 201);
  assert.ok(errors.mock.calls.some((c) => c.arguments[0] === "visit count failed"));
});

test("a count that hangs doesn't hold up the answer", async () => {
  const s = await host(), [start] = await s.times(), real = s.env.DB.prepare;
  const never = new Promise<never>(() => {}), stuck: any = { bind: () => stuck, run: () => never, first: () => never, all: () => never };
  s.env.DB.prepare = (sql: string) => (/\bvisits\b/.test(sql) ? stuck : real(sql));
  const after: Promise<unknown>[] = [], ctx = { waitUntil: (p: Promise<unknown>) => after.push(p) } as any;
  const post = (path: string, body: object) => worker.fetch(new Request("https://book.test" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), s.env, ctx);
  const late = new Promise<never>((_, no) => setTimeout(() => no(new Error("the answer waited for the count")), 2000).unref());
  assert.equal((await Promise.race([post("/api/visit", { handle: "ava", slug: "coach" }), late])).status, 204);
  assert.equal((await Promise.race([post("/api/book", { handle: "ava", slug: "coach", start, name: "Gia", email: "gia@example.com", seen: {} }), late])).status, 201);
});

test("totals are kept 100 days and go with the account", async () => {
  const s = await host(), today = Math.floor(Date.now() / DAY);
  const id = (await s.run("list_event_types"))[0].id as string;
  const old = (day: number) => s.insert("visits", { event_type_id: id, day, kind: "direct", source: "", visits: 1 });
  old(today - 101);
  old(today - 100);
  for (const day of [today - 101, today]) s.raw.prepare("INSERT OR REPLACE INTO visit_days (day, n) VALUES (?, 1)").run(day);
  await pruneVisits(s.env.DB, today * DAY + 3_600_000);
  assert.equal(s.rows().length, 2);
  await pruneVisits(s.env.DB, today * DAY);
  assert.equal(s.rows().length, 1);
  assert.equal(s.raw.prepare("SELECT COUNT(*) AS n FROM visit_days WHERE day < ?").get(today - 100)!.n, 0);
  await deleteAccount(s.env, s.ava);
  assert.equal(s.rows().length, 0);
});

test("the page sends its counts and keeps nothing on the guest's device", async () => {
  const s = await host(), page = await (await s.send("/ava/coach")).text(), home = await (await s.send("/ava")).text();
  const script = page.slice(page.lastIndexOf("<script>") + 8, page.lastIndexOf("</script>"));
  assert.match(script, /fetch\("\/api\/visit"/);
  assert.doesNotMatch(page + home, /localStorage|sessionStorage|document\.cookie|indexedDB/);
  assert.match(home, /tags\.push\(\["via", via\]\)/);
  for (const html of [page, home]) for (const [, js] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function("return async () => {" + js + "}");
});
