import { changed } from "../test/d1.fake.ts";
import { inLang, say as words } from "../pages/words.ts";
import { afterEach, beforeEach, test } from "node:test";
import { platformFake } from "../test/platform.fake.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import worker from "../index.ts";
import { runTool } from "../assistant/mcp.ts";
import { seal } from "../calendar/google.ts";
import { zonedToUtc } from "../slots/slots.ts";
import { tidyPolls } from "./polls.ts";
import { exportData, deleteAccount } from "../account/account.ts";

const DAY = 86_400_000, H = 3_600_000, G = "https://g.test", realFetch = globalThis.fetch, realNow = Date.now;
let env: any, raw: DatabaseSync, busy: { start: string; end: string }[], events: { path: string; method: string; body: any }[], calendarDown: boolean, planned: number | null;

function d1() {
  raw = new DatabaseSync(":memory:");
  const dir = join(import.meta.dirname, "../../migrations");
  for (const f of readdirSync(dir).sort()) raw.exec(readFileSync(join(dir, f), "utf8"));
  raw.exec("PRAGMA foreign_keys = ON");
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a), first: async () => raw.prepare(sql).get(...args) ?? null, all: async () => ({ results: raw.prepare(sql).all(...args) }),
    run: async () => ({ success: true, meta: { changes: changed(raw, sql, args) } }), now: () => /^\s*SELECT/i.test(sql) ? { results: raw.prepare(sql).all(...args) } : ({ success: true, meta: { changes: changed(raw, sql, args) } }) });
  // Like D1, a batch is one transaction.
  return { prepare: (sql: string) => stmt(sql), batch: async (s: any[]) => { raw.exec("BEGIN"); try { const out = s.map((x) => x.now()); raw.exec("COMMIT"); return out; } catch (e) { raw.exec("ROLLBACK"); throw e; } } };
}
const insert = (table: string, row: Record<string, any>) => raw.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => "?")})`).run(...Object.values(row));
const count = (sql: string, ...a: any[]) => (raw.prepare(sql).get(...a) as any).n as number;
const user = (id: string) => raw.prepare("SELECT * FROM users WHERE id = ?").get(id) as any;

beforeEach(async () => {
  env = { DB: d1(), APP_NAME: "booking", LINK_KEY: "link-key", TOKEN_KEY: "11".repeat(32), origin: "https://book.test",
    GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gs", GOOGLE_AUTH_URL: G + "/auth", GOOGLE_TOKEN_URL: G + "/token", GOOGLE_API_URL: G, GOOGLE_REVOKE_URL: G + "/revoke",
    RESEND_API_KEY: "key", EMAIL_FROM: "Book <book@example.com>", RESEND_API_URL: G + "/mail" };
  busy = []; events = []; calendarDown = false; planned = null;
  for (const id of ["ava", "bob"]) {
    insert("users", { id, handle: id, name: id === "ava" ? "Ava" : "Bob", email: id + "@example.com", timezone: "UTC" });
    for (let d = 0; d < 7; d++) insert("availability", { user_id: id, weekday: d, start_min: 0, end_min: 1440 });
    insert("event_types", { id: "et_" + id, user_id: id, slug: "chat", title: "Team chat", minutes: 60 });
  }
  insert("calendar_connections", { user_id: "ava", account_email: "ava@example.com", refresh_token_enc: await seal(env, "r"), access_expires: 0, created_at: 0 });
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = new URL(String(input)), body = init?.body && String(init.body).startsWith("{") ? JSON.parse(String(init.body)) : null;
    if (url.pathname === "/entitlements") return Response.json({ plan: { name: "Small" }, limits: planned === null ? {} : { bookings_per_month: planned }, upgrade_url: null });
    assert.equal(url.origin, G, String(input));
    if (url.pathname === "/token") return Response.json({ access_token: "a", expires_in: 3600 });
    if (url.pathname.startsWith("/mail")) return Response.json({ id: "m" });
    if (url.pathname === "/calendar/v3/freeBusy") return calendarDown ? new Response("no", { status: 500 }) : Response.json({ calendars: { primary: { busy } } });
    events.push({ path: url.pathname, method: init?.method ?? "GET", body });
    return Response.json({ id: "ev1" });
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; Date.now = realNow; });

const at = (days: number, hour: number) => Math.floor(realNow() / DAY) * DAY + days * DAY + hour * H;
const iso = (ms: number) => new Date(ms).toISOString();
const tool = (name: string, args: any = {}, who = "ava") => runTool(env, user(who), name, args, false) as Promise<any>;
const make = (times = [at(2, 10), at(3, 10), at(4, 10)], more: any = {}) => tool("create_poll", { event_type_id: "et_ava", times: times.map(iso), ...more });
const tokenOf = (p: any) => p.url.split("/poll/")[1] as string;
let ip = 0;
const call = (method: string, path: string, json?: any, from = "10.0.0." + ++ip) => worker.fetch(new Request("https://book.test" + path, { method, headers: { "cf-connecting-ip": from, ...(json ? { "content-type": "application/json" } : {}) }, body: json && JSON.stringify(json) }),
  env, { waitUntil: (p: Promise<any>) => void p.catch(() => {}) } as any);
/** Answers for each time in order. */
const say = async (p: any, name: string, answers: string[], more: any = {}) => call("POST", "/api/poll/" + tokenOf(p),
  { name, email: name.toLowerCase().replace(/\W/g, "") + "@example.com", timezone: "Asia/Tokyo", choices: Object.fromEntries(answers.map((c, i) => [p.options[i].id, c])), ...more });
const page = async (p: any, edit = "") => (await call("GET", "/poll/" + tokenOf(p) + edit)).text();

test("a group votes, one changes their mind, and the owner books them all into one meeting", async () => {
  const p = await make();
  assert.deepEqual([p.status, p.title, p.options.map((o: any) => o.free)], ["open", "Team chat", [true, true, true]]);
  const cy = await say(p, "Cy", ["no", "yes", "no"]);
  assert.equal(cy.status, 201);
  await say(p, "Ann", ["yes", "yes", "no"]); await say(p, "Ben", ["maybe", "maybe", "yes"]); await say(p, "Dee", ["yes", "no", "no"]);
  assert.equal(count("SELECT COUNT(*) AS n FROM emails"), 0, "voting sends no email");

  // Cy's private link changes only Cy's answer; a wrong one changes nothing.
  const { edit } = (await cy.json()) as any;
  assert.match(await page(p, "/" + edit), /value="cy@example\.com"/);
  assert.equal((await say(p, "Cy", ["yes", "no", "no"], { edit: "x".repeat(32) })).status, 404);
  assert.equal((await call("GET", "/poll/" + tokenOf(p) + "/" + "x".repeat(32))).status, 404);
  assert.equal((await say(p, "Cy", ["no", "maybe", "no"], { edit })).status, 200);
  const seen = await tool("get_poll", { id: p.id });
  assert.deepEqual(seen.options.map((o: any) => [o.yes, o.maybe, o.no]), [[2, 1, 1], [1, 2, 1], [1, 0, 3]]);
  assert.deepEqual(seen.voters.list.map((v: any) => v.name), ["Cy", "Ann", "Ben", "Dee"]);

  // Without confirm: the time and everyone who'd be invited, and nothing happens.
  const option_id = p.options[1].id;
  const ask = await tool("confirm_poll", { id: p.id, option_id });
  assert.match(ask.status, /^Not done yet/);
  assert.deepEqual([ask.confirm_poll.start, ask.confirm_poll.guests.map((g: any) => g.email)], [iso(at(3, 10)), ["cy@example.com", "ann@example.com", "ben@example.com"]]);
  assert.match((await tool("close_poll", { id: p.id })).status, /^Not done yet/);
  assert.deepEqual([count("SELECT COUNT(*) AS n FROM bookings"), (await tool("get_poll", { id: p.id })).status], [0, "open"]);

  const done = await tool("confirm_poll", { id: p.id, option_id, confirm: true });
  assert.equal(new Set(done.bookings.map((b: any) => b.manage_url)).size, 3, "each guest gets their own link");
  assert.deepEqual(events.map((e) => e.method), ["POST", "PATCH"], "one event, then its guest list");
  assert.equal(events[0].body.summary, "Team chat");
  assert.equal(events[1].body.attendees.length, 3);
  const rows = raw.prepare("SELECT DISTINCT calendar_event_id AS e, start_utc AS s, status, poll_id FROM bookings").all() as any[];
  assert.deepEqual(rows.map((r) => [r.s, r.status, r.poll_id]), [[at(3, 10), "confirmed", p.id]]);
  assert.ok(rows[0].e);
  assert.equal(count("SELECT COUNT(*) AS n FROM emails WHERE id LIKE 'booked:%:guest'"), 3);
  assert.match(await page(p), /Ava picked <strong><time data-at="\d+">/);
  assert.equal((await say(p, "Eve", ["yes", "yes", "yes"])).status, 409);
  await assert.rejects(tool("confirm_poll", { id: p.id, option_id, confirm: true }), /already booked/);
  assert.deepEqual((await tool("list_bookings")).map((b: any) => b.group), Array(3).fill({ places: null, guests: 3 }));

  // A guest can leave but not move it; the meeting stays until the last one goes.
  const [one, two, three] = done.bookings.map((b: any) => new URL(b.manage_url).pathname);
  const manage = await (await call("GET", one)).text();
  assert.doesNotMatch(manage, />Move</);
  assert.equal((await call("GET", one + "/reschedule")).status, 303);
  assert.equal((await call("POST", "/api" + one + "/reschedule", { start: iso(at(4, 10)) })).status, 400);
  await assert.rejects(tool("reschedule_booking", { id: done.bookings[0].id, start: iso(at(4, 10)), confirm: true }), /can't be moved/);
  events = [];
  assert.equal((await call("POST", "/api" + one + "/cancel", {})).status, 200);
  assert.deepEqual(events.map((e) => [e.method, e.body?.attendees.length]), [["PATCH", 2]]);
  await call("POST", "/api" + two + "/cancel", {}); await call("POST", "/api" + three + "/cancel", {});
  assert.equal(events.at(-1)!.method, "DELETE");
});

test("a time that's gone shows as gone and books nothing, whatever took it", async () => {
  const p = await make([at(2, 10), at(3, 10), at(4, 10), at(5, 10)]);
  await say(p, "Ann", ["yes", "yes", "yes", "yes"]);
  insert("bookings", { id: "bk_x", event_type_id: "et_ava", user_id: "ava", start_utc: at(2, 10), end_utc: at(2, 11), guest_name: "X", guest_email: "x@example.com", status: "confirmed", created_at: 0 });
  busy = [{ start: iso(at(3, 9)), end: iso(at(3, 12)) }];
  await tool("set_date_override", { date: iso(at(4, 0)).slice(0, 10), windows: [] });
  const seen = await tool("get_poll", { id: p.id });
  assert.deepEqual(seen.options.map((o: any) => [o.free, o.yes]), [[false, 1], [false, 1], [false, 1], [true, 1]], "answers are kept");
  const shown = await page(p);
  assert.equal(shown.match(/>No longer free</g)?.length, 3);
  assert.equal(shown.match(/type="radio"/g)?.length, 3);
  for (const o of p.options.slice(0, 3)) await assert.rejects(tool("confirm_poll", { id: p.id, option_id: o.id, confirm: true }), /no longer open/);
  assert.deepEqual([count("SELECT COUNT(*) AS n FROM bookings"), (await tool("get_poll", { id: p.id })).status, events.length], [1, "open", 0]);

  // An answer changed now keeps what was said about the times that can't be picked.
  const edit = ((await (await say(p, "Ben", ["yes", "no", "no", "no"])).json()) as any).edit;
  await call("POST", "/api/poll/" + tokenOf(p), { name: "Ben", email: "ben@example.com", choices: { [p.options[3].id]: "maybe" }, edit });
  assert.deepEqual(Object.values((await tool("get_poll", { id: p.id })).voters.list[1].answers), ["yes", "no", "no", "maybe"]);

  // The calendar can't be reached: answers are still taken, and the page says so.
  calendarDown = true;
  assert.match(await page(p), /calendar can&#39;t be checked|calendar can't be checked/);
  assert.equal((await say(p, "Cat", ["yes", "yes", "yes", "yes"])).status, 201);
  assert.equal((await tool("get_poll", { id: p.id })).options[3].free, null);
  await assert.rejects(tool("confirm_poll", { id: p.id, option_id: p.options[3].id, confirm: true }), /could not be checked/);
  calendarDown = false;

  // Nothing left, until the owner offers another time.
  busy.push({ start: iso(at(5, 9)), end: iso(at(5, 12)) });
  assert.match(await page(p), /None of these times are free any more\. Ava can suggest new ones\./);
  const more = await tool("update_poll", { id: p.id, add_times: [iso(at(6, 10))], remove_options: [p.options[0].id] });
  assert.deepEqual(more.options.map((o: any) => o.free), [false, false, false, true]);
  assert.match(await page(p), /Which times work for you\?/);
});

test("two confirms at once book one set, and a save that fails leaves nothing behind", async () => {
  const p = await make();
  for (const n of ["Ann", "Ben"]) await say(p, n, ["yes", "yes", "yes"]);
  const both = await Promise.allSettled([0, 1].map((i) => tool("confirm_poll", { id: p.id, option_id: p.options[i].id, confirm: true })));
  assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.deepEqual([count("SELECT COUNT(*) AS n FROM bookings"), count("SELECT COUNT(DISTINCT start_utc) AS n FROM bookings")], [2, 1]);

  const q = await make([at(7, 10), at(8, 10)]);
  for (const n of ["Ann", "Ben", "Cat"]) await say(q, n, ["yes", "yes"]);
  raw.exec("CREATE TRIGGER fail BEFORE INSERT ON bookings WHEN NEW.guest_name = 'Cat' BEGIN SELECT RAISE(ABORT, 'disk'); END");
  events = [];
  await assert.rejects(tool("confirm_poll", { id: q.id, option_id: q.options[0].id, confirm: true }));
  assert.deepEqual([count("SELECT COUNT(*) AS n FROM bookings WHERE poll_id = ?", q.id), (await tool("get_poll", { id: q.id })).status, events.length], [0, "open", 0]);
});

test("only the people picked are invited, one email once, and all of them must fit", async () => {
  const p = await make();
  for (const n of ["Ann", "Ben", "Cat"]) await say(p, n, ["yes", "yes", "yes"]);
  await say(p, "Ann again", ["maybe", "no", "no"], { email: "ANN@example.com" });
  const list = (await tool("get_poll", { id: p.id })).voters.list, args = { id: p.id, option_id: p.options[0].id };
  assert.deepEqual((await tool("confirm_poll", args)).confirm_poll.guests.map((g: any) => g.email), ["ann@example.com", "ben@example.com", "cat@example.com"]);
  await assert.rejects(tool("confirm_poll", { ...args, voter_ids: [] }), /at least one person/);
  await assert.rejects(tool("confirm_poll", { ...args, voter_ids: ["vote_nope"] }), /didn't answer/);

  Object.assign(env, { ACCOUNT_URL: "https://account.test", PLATFORM: platformFake("https://account.test"), ACCOUNT_CLIENT_ID: "a", ACCOUNT_CLIENT_SECRET: "b" });
  raw.exec("UPDATE users SET account_sub = 'acc' WHERE id = 'ava'");
  planned = 2;
  await assert.rejects(tool("confirm_poll", { ...args, confirm: true }), /room for 2 more bookings this month, and this needs 3/);
  delete env.ACCOUNT_URL;
  for (let i = 0; i < 98; i++) insert("bookings", { id: "bk_" + i, event_type_id: "et_ava", user_id: "ava", start_utc: at(-9, 0), end_utc: at(-9, 1), guest_name: "X", guest_email: "x@example.com", status: "confirmed", created_at: Date.now() });
  await assert.rejects(tool("confirm_poll", { ...args, confirm: true }), /100 guests a day/);
  raw.exec("DELETE FROM bookings; UPDATE event_types SET seats = 2");
  await assert.rejects(tool("confirm_poll", { ...args, confirm: true }), /There are 2 places left/);
  assert.equal(count("SELECT COUNT(*) AS n FROM bookings"), 0);
  const done = await tool("confirm_poll", { ...args, voter_ids: [list[1].id, list[2].id], confirm: true });
  assert.deepEqual(done.bookings.map((b: any) => b.name), ["Ben", "Cat"]);
});

test("a poll is its owner's, and the public page never says who answered", async () => {
  const p = await make([at(2, 10), at(3, 10)], { title: "<b>Plan</b>" });
  await say(p, "<img src=x>", ["yes", "no"], { email: "hidden@example.com" });
  const res = await call("GET", "/poll/" + tokenOf(p)), html = await res.text();
  assert.deepEqual([res.headers.get("cache-control"), res.headers.get("referrer-policy")], ["no-store", "no-referrer"]);
  assert.match(html, /name="robots" content="noindex"/);
  assert.match(html, /1 can make it/);
  assert.doesNotMatch(html, /hidden@|<img src=x>|&#60;img|<b>Plan/);
  assert.match(html, /&#60;b&#62;Plan/);
  for (const [name, args] of [["get_poll", {}], ["update_poll", { title: "Mine" }], ["close_poll", { confirm: true }], ["confirm_poll", { option_id: p.options[0].id, confirm: true }]] as const)
    await assert.rejects(tool(name, { id: p.id, ...args }, "bob"), (e: any) => e.status === 404, name);
  assert.deepEqual(await tool("list_polls", {}, "bob"), []);
  await assert.rejects(tool("create_poll", { event_type_id: "et_ava", times: [iso(at(2, 10)), iso(at(3, 10))] }, "bob"), (e: any) => e.status === 404);
  assert.equal((await call("GET", "/poll/" + "x".repeat(32))).status, 404);
  // A stranger's option can't be confirmed through your own poll.
  const mine = await tool("create_poll", { event_type_id: "et_bob", times: [iso(at(2, 10)), iso(at(3, 10))] }, "bob");
  await assert.rejects(tool("confirm_poll", { id: mine.id, option_id: p.options[0].id, confirm: true }, "bob"), (e: any) => e.status === 404);
});

test("answers are checked and limited", async (clockTest) => {
  // The limits count by the clock's minute, so the clock stands still.
  const stopped = Date.now();
  clockTest.mock.method(Date, "now", () => stopped);
  const p = await make([at(2, 10), at(3, 10)]), other = await make([at(2, 12), at(3, 12)]);
  const refused = async (more: any, why: RegExp, status = 400) => { const r = await say(p, "Ann", ["yes", "no"], more); assert.equal(r.status, status); assert.match(((await r.json()) as any).error, why); };
  await refused({ name: " " }, /Name is required/); await refused({ name: "a\nb" }, /Name looks wrong/); await refused({ email: "nope" }, /Email looks wrong/);
  await refused({ choices: {} }, /at least one/); await refused({ choices: [] }, /at least one/); await refused({ choices: { [other.options[0].id]: "yes" } }, /times changed/); await refused({ choices: { [p.options[0].id]: "perhaps" } }, /times changed/);
  for (let i = 0; i < 30; i++) assert.equal((await say(p, "P" + i, ["yes", "no"])).status, 201);
  await refused({}, /all the answers/, 409);

  const now = realNow(); Date.now = () => now; // one minute for all eleven
  const codes = []; for (let i = 0; i < 11; i++) codes.push((await call("POST", "/api/poll/" + tokenOf(other), { name: "A", email: "a@example.com", choices: { [other.options[0].id]: "yes" } }, "10.9.9.9")).status);
  assert.deepEqual([codes[9], codes[10]], [201, 429]);

  await tool("close_poll", { id: p.id, confirm: true });
  await refused({}, /isn't taking answers/, 409);
  assert.match(await page(p), /This poll is closed/);
  await assert.rejects(tool("update_poll", { id: p.id, title: "x" }), /closed/);
});

test("only times that can be booked by a name and email alone can be offered", async () => {
  await assert.rejects(make([at(2, 10)]), /Offer 2 to 10 times/);
  await assert.rejects(make(Array.from({ length: 11 }, (_, i) => at(2, i))), /Offer 2 to 10 times/);
  await assert.rejects(make([at(2, 10), at(2, 10)]), /Offer 2 to 10 times/);
  await assert.rejects(make([at(2, 10), at(70, 10)]), /within 60 days/);
  await assert.rejects(make([at(2, 10), at(-1, 10)]), /isn't open any more/);
  await assert.rejects(tool("create_poll", { event_type_id: "et_ava", times: ["soon", "later"] }), /date and time/);
  await assert.rejects(make(undefined, { closes_at: iso(at(-1, 0)) }), /must be ahead/);
  const set = (col: string, v: any) => raw.prepare(`UPDATE event_types SET ${col} = ? WHERE id = 'et_ava'`).run(v);
  for (const [col, v, back, why] of [["location", '{"kind":"phone","caller":"owner"}', null, /call the guest/], ["questions", '[{"id":"q","kind":"short","label":"Why","required":true}]', "[]", /questions/]] as const) {
    set(col, v); await assert.rejects(make(), why); set(col, back);
  }
  // Set later, it's caught when booking.
  const p = await make(); await say(p, "Ann", ["yes", "yes", "yes"]); set("location", '{"kind":"phone","caller":"owner"}');
  await assert.rejects(tool("confirm_poll", { id: p.id, option_id: p.options[0].id, confirm: true }), /call the guest/);
});

test("times on both sides of a clock change stay the times the owner offered", async () => {
  raw.exec("UPDATE users SET timezone = 'America/New_York' WHERE id = 'ava'; UPDATE availability SET start_min = 540, end_min = 600");
  let sunday = Date.UTC(new Date(realNow()).getUTCFullYear() + 1, 2, 8); while (new Date(sunday).getUTCDay()) sunday += DAY; // the second Sunday in March
  const before = zonedToUtc(sunday - DAY + 9 * H, "America/New_York"), after = zonedToUtc(sunday + DAY + 9 * H, "America/New_York");
  assert.equal(after - before, 47 * H);
  const p = await make([before, after]);
  await say(p, "Ann", ["yes", "yes"]);
  assert.deepEqual((await tool("get_poll", { id: p.id })).options.map((o: any) => [o.start, o.free]), [[iso(before), true], [iso(after), true]]);
  assert.equal((await tool("confirm_poll", { id: p.id, option_id: p.options[1].id, confirm: true })).start, iso(after));
});

test("polls close by themselves, answers go after 30 days, and an account's polls leave with it", async () => {
  const p = await make([at(2, 10), at(3, 10)], { closes_at: iso(at(1, 10)) }), q = await make([at(2, 14), at(9, 14)]);
  await say(p, "Ann", ["yes", "no"]); await say(q, "Ann", ["yes", "no"]);
  Date.now = () => at(1, 11);
  assert.match(await page(p), /isn't taking answers any more\. Ava will pick a time/);
  assert.equal((await say(p, "Ben", ["yes", "no"])).status, 409);
  assert.match((await tool("confirm_poll", { id: p.id, option_id: p.options[0].id })).status, /^Not done/, "the owner can still pick");
  await tidyPolls(env.DB, at(3, 9)); assert.equal(count("SELECT COUNT(*) AS n FROM polls WHERE status = 'closed'"), 0);
  await tidyPolls(env.DB, at(3, 11)); assert.equal((raw.prepare("SELECT status FROM polls WHERE id = ?").get(p.id) as any).status, "closed");
  await tidyPolls(env.DB, at(33, 10)); assert.equal(count("SELECT COUNT(*) AS n FROM poll_votes WHERE poll_id = ?", p.id), 1);
  await tidyPolls(env.DB, at(33, 12)); assert.deepEqual([count("SELECT COUNT(*) AS n FROM poll_votes WHERE poll_id = ?", p.id), count("SELECT COUNT(*) AS n FROM poll_votes")], [0, 1]);
  Date.now = realNow;

  const out = JSON.stringify((await exportData(env, user("ava"))).polls);
  assert.match(out, /ann@example\.com/); assert.doesNotMatch(out, /edit_hash/);
  // Deleting the event type closes its polls and keeps them.
  const r = await make([at(4, 10), at(5, 10)]);
  await tool("delete_event_type", { id: "et_ava", confirm: true });
  assert.equal((await tool("get_poll", { id: r.id })).status, "closed");
  await deleteAccount(env, user("ava"));
  for (const t of ["polls", "poll_options", "poll_votes"]) assert.equal(count(`SELECT COUNT(*) AS n FROM ${t}`), 0, t);
});

test("a poll on a type with several places books the first one, and checks it", async () => {
  const link = { kind: "link", url: "https://example.com/r" }, office = { kind: "in_person", address: "12 Sample Street" };
  await tool("update_event_type", { id: "et_ava", location: [link, office], confirm: true });
  const p = await make();
  await say(p, "Kai", ["yes", "no", "no"]);
  await tool("confirm_poll", { id: p.id, option_id: p.options[0].id, confirm: true });
  const made = raw.prepare("SELECT location FROM bookings").get() as { location: string };
  assert.deepEqual(JSON.parse(made.location), link);
  await tool("update_event_type", { id: "et_ava", location: [{ kind: "phone", caller: "owner" }, office], confirm: true });
  await assert.rejects(make(), /doesn't ask for their number/);
});

test("a blocked guest can't answer a poll, or change an answer, in the words a booking uses", async () => {
  const p = await make(), { edit } = await (await say(p, "Kai", ["yes", "no", "no"])).json() as { edit: string };
  await tool("block_guest", { value: "kai@example.com", confirm: true });
  for (const more of [{}, { edit }]) {
    const no = await say(p, "Kai", ["yes", "yes", "yes"], more);
    assert.deepEqual([no.status, (await no.json() as any).error], [403, "We couldn't make this booking. Contact Ava another way."]);
  }
  assert.equal((await say(p, "Noor", ["yes", "no", "no"])).status, 201);
  assert.equal(count("SELECT COUNT(*) AS n FROM poll_votes"), 2);
});

/** The poll page's script, run on stand-ins for its elements. */
async function run(p: any, query: string) {
  env.GUEST_LANGS = "es fr de pt";
  const html = await (await call("GET", "/poll/" + tokenOf(p) + query)).text(), els = new Map<string, any>();
  const $ = (id: string) => html.includes(`id="${id}"`) ? els.get(id) ?? els.set(id, { textContent: "", value: "", select() {}, focus() {} }).get(id) : null;
  new Function("document", "location", "fetch", "FormData", "window", html.match(/<script>([\s\S]*?)<\/script>/)![1])(
    { getElementById: $, querySelectorAll: () => [] }, { origin: "https://book.test" },
    async () => ({ ok: true, json: async () => ({ edit: "mine" }) }), class { get() { return ""; } }, {});
  return { $, zone: () => $("tz")?.textContent };
}
/** What the page should say on this machine. One set to UTC, as GitHub's are, has no name to show in most languages. */
const zoneLine = (lang: string) => inLang(lang, () => {
  const name = new Intl.DateTimeFormat(lang, { timeZoneName: "longGeneric" }).formatToParts().find((x) => x.type === "timeZoneName")!.value;
  return words("Times are in {zone}.", { zone: /^GMT/.test(name) ? new Intl.DateTimeFormat().resolvedOptions().timeZone : name });
});

test("the poll page names the time zone in the booking page's words, in every language", async () => {
  const p = await make();
  for (const lang of ["en", "es", "fr", "de", "pt"]) assert.equal((await run(p, "?lang=" + lang)).zone(), zoneLine(lang), lang);
});

test("a poll with its time picked still says whose time it shows", async () => {
  const p = await make();
  await say(p, "Ann", ["yes", "no", "no"]);
  await tool("confirm_poll", { id: p.id, option_id: p.options[0].id, confirm: true });
  assert.equal((await run(p, "?lang=de")).zone(), zoneLine("de"));
});

test("a guest's own link to their answers keeps the language they picked", async () => {
  const p = await make();
  for (const [query, want] of [["?lang=de", "?lang=de"], ["", ""]]) {
    const { $ } = await run(p, query);
    await $("form").onsubmit({ preventDefault() {}, target: { querySelectorAll: () => [] } });
    assert.equal($("mine").value, "https://book.test/poll/" + tokenOf(p) + "/mine" + want);
  }
});
