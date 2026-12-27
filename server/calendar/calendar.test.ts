import { changed } from "../test/d1.fake.ts";
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { listCalendars, ownerCalendar, setDefaultCalendar, writeChoice } from "./calendar.ts";
import { needBusy, save } from "./connections.ts";
import { calendarStatus, disconnect, setCalendars } from "./google.ts";
import { connectCaldav } from "./caldav.ts";
import { seal } from "../shared/seal.ts";

const dir = join(import.meta.dirname, "../../migrations");

const G = "https://g.test", M = "https://m.test", D = "https://dav.test";
const HOUR = 3_600_000, at = Date.UTC(2031, 0, 6, 9);
let raw: DatabaseSync, env: any, user: any;
/** Every calendar call as "account METHOD path". */
let calls: string[];
/** Accounts whose requests are answered with this status, and those whose access was taken away. */
let failing: Record<string, number>, revoked: Set<string>;

beforeEach(async () => {
  raw = new DatabaseSync(":memory:");
  for (const f of readdirSync(dir).sort()) raw.exec(readFileSync(join(dir, f), "utf8"));
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    first: async () => raw.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: raw.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: changed(raw, sql, args) } }),
    inBatch() { return /^\s*SELECT/i.test(sql) ? this.all() : this.run(); },
  });
  env = { TOKEN_KEY: "11".repeat(32), APP_NAME: "booking", GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: "g", GOOGLE_API_URL: G, GOOGLE_TOKEN_URL: G + "/token", GOOGLE_REVOKE_URL: G + "/revoke",
    MICROSOFT_CLIENT_ID: "m", MICROSOFT_CLIENT_SECRET: "m", MICROSOFT_API_URL: M,
    DB: { prepare: (sql: string) => stmt(sql), batch: async (all: any[]) => { const out = []; for (const x of all) out.push(await x.inBatch()); return out; } } };
  for (const id of ["ava", "bo"]) raw.prepare("INSERT INTO users (id, handle, name, email, timezone) VALUES (?, ?, ?, ?, 'UTC')").run(id, id, id, id + "@example.com");
  raw.prepare("INSERT INTO event_types (id, user_id, slug, title, minutes) VALUES ('et', 'ava', 'chat', 'Chat', 30)").run();
  user = raw.prepare("SELECT * FROM users WHERE id = 'ava'").get();
  calls = []; failing = {}; revoked = new Set();
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = new URL(String(input)), method = init.method ?? "GET", auth = new Headers(init.headers).get("authorization") ?? "";
    if (url.pathname === "/token") {
      const who = new URLSearchParams(String(init.body)).get("refresh_token")!;
      return revoked.has(who) ? Response.json({ error: "invalid_grant" }, { status: 400 }) : Response.json({ access_token: who, expires_in: 3600 });
    }
    const who = auth.startsWith("Basic ") ? atob(auth.slice(6)).split(":")[0] : auth.slice(7);
    calls.push(`${who} ${method} ${url.pathname}`);
    if (failing[who]) return new Response("no", { status: failing[who] });
    // Each account is busy for its own hour, so a merged answer shows who was asked.
    const hour = { work: 0, home: 1, mo: 2, dav: 3 }[who] ?? 9;
    if (url.pathname === "/calendar/v3/freeBusy") return Response.json({ calendars: { primary: { busy: [{ start: new Date(at + hour * HOUR).toISOString(), end: new Date(at + (hour + 1) * HOUR).toISOString() }] } } });
    if (url.pathname.endsWith("/calendarView")) return Response.json({ value: [{ start: { dateTime: new Date(at + hour * HOUR).toISOString() }, end: { dateTime: new Date(at + (hour + 1) * HOUR).toISOString() } }] });
    if (method === "REPORT") return new Response("<multistatus/>", { status: 207 });
    if (method === "GET" && url.origin === G) return Response.json({ accessRole: "owner" });
    if (method === "PUT") return new Response("", { status: 201 });
    if (method === "DELETE") return new Response(null, { status: 204 });
    return Response.json({ id: "ev-" + who, hangoutLink: "https://meet.test/" + who });
  }) as typeof fetch;
});

const google = async (id: string, who: string, owner = "ava") => raw.prepare("INSERT INTO calendar_connections (id, user_id, account_email, refresh_token_enc, access_expires, created_at) VALUES (?, ?, ?, ?, 0, ?)")
  .run(id, owner, who + "@example.com", await seal(env, who), raw.prepare("SELECT COUNT(*) AS n FROM calendar_connections").get()!.n as number);
const outlook = async (id: string, who: string) => raw.prepare("INSERT INTO outlook_connections (id, user_id, account_email, refresh_token_enc, access_token_enc, access_expires, calendars, busy_ids, write_id, created_at) VALUES (?, 'ava', ?, ?, ?, ?, ?, '[\"main\"]', 'main', 0)")
  .run(id, who + "@example.com", await seal(env, who), await seal(env, who), Date.now() + 9 * HOUR, JSON.stringify([{ id: "main", name: "Calendar", can_edit: true, teams: true }, { id: "rota", name: "Rota", can_edit: false, teams: false }]));
const dav = async (id: string, who: string) => raw.prepare("INSERT INTO caldav_connections (id, user_id, server_url, username, password_enc, calendars, busy_urls, write_url, created_at) VALUES (?, 'ava', ?, ?, ?, ?, ?, ?, 0)")
  .run(id, D + "/", who, await seal(env, "pass"), JSON.stringify([{ url: D + "/a/", name: "A", writable: true }]), JSON.stringify([D + "/a/"]), D + "/a/");

const type = (more = {}) => ({ id: "et", title: "Chat", description: "", seats: 1, ...more }) as any;
const meeting = (location: any = null) => ({ id: "b1", guest_name: "Gia", guest_email: "gia@example.com", start_utc: at, end_utc: at + HOUR, answers: [], location }) as any;
const made = async (et = type(), b = meeting()) => (await ownerCalendar(env).createEvent(user, et, b))?.connection;
const fresh = () => { user = raw.prepare("SELECT * FROM users WHERE id = 'ava'").get(); };

test("busy times come from every account, and one that fails is marked alone and closes the page", async () => {
  await google("g1", "work"); await google("g2", "home"); await outlook("o1", "mo"); await dav("d1", "dav");
  const busy = () => ownerCalendar(env).busy(user, at, at + 24 * HOUR);
  assert.deepEqual((await busy()).map((b) => (b.start - at) / HOUR), [0, 1, 2]);
  assert.ok(calls.some((c) => c.startsWith("dav REPORT")));

  revoked.add("home"); calls = [];
  raw.exec("UPDATE calendar_connections SET access_expires = 0");
  await assert.rejects(busy(), /needs reconnecting/, "leaving it out could let a guest book over it");
  assert.deepEqual(["work", "mo", "dav"].map((w) => calls.some((c) => c.startsWith(w + " "))), [true, true, true], "the others are still asked");
  assert.deepEqual((await listCalendars(env, user)).calendars.map((c) => [c.connection_id, c.needs_reconnect]), [["g1", false], ["g2", true], ["o1", false], ["d1", false]]);
  await disconnect(env, user, "g2");
  assert.equal((await busy()).length, 2, "disconnecting the broken one opens the page again");
});

test("a booking goes to the event type's calendar, then the owner's default, then the first account", async () => {
  await google("g1", "work"); await google("g2", "home"); await outlook("o1", "mo"); await dav("d1", "dav");
  assert.equal(await made(), "g1", "as before, with nothing chosen");
  assert.equal((await setDefaultCalendar(env, user, { connection_id: "d1" })).calendars.find((c) => c.gets_new_bookings)!.connection_id, "d1");
  fresh();
  assert.equal(await made(), "d1");
  const et = type({ write_calendar: await writeChoice(env, user, { connection_id: "g2" }) });
  assert.deepEqual(et.write_calendar, { connection_id: "g2", calendar_id: "primary" });
  assert.equal(await made(et), "g2");

  // Only Google makes Meet links and only Outlook makes Teams ones.
  assert.equal(await made(type(), meeting({ kind: "google_meet" })), "g1");
  assert.equal(await made(et, meeting({ kind: "google_meet" })), "g2");
  assert.equal(await made(et, meeting({ kind: "teams" })), "o1");

  // Removing an account takes its choices with it.
  raw.prepare("UPDATE event_types SET write_calendar = ?").run(JSON.stringify(et.write_calendar));
  await disconnect(env, user, "g2");
  assert.equal(raw.prepare("SELECT write_calendar FROM event_types").get()!.write_calendar, null);
});

test("a calendar that turns a booking down passes it on, but one that may have taken it doesn't", async () => {
  await google("g1", "work"); await google("g2", "home");
  failing.work = 404;
  assert.equal(await made(), "g2");
  failing.work = 503;
  await assert.rejects(ownerCalendar(env).createEvent(user, type(), meeting()), /503/, "it may have been added, and a second would invite the guest twice");
  delete failing.work; revoked.add("work");
  raw.exec("UPDATE calendar_connections SET access_expires = 0");
  assert.equal(await made(), "g2", "an account that needs reconnecting is passed over");
});

test("moving and cancelling reach the account that holds the event", async () => {
  await google("g1", "work"); await google("g2", "home");
  const book = (id: string, ref: string, conn: string | null) => raw.prepare("INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, status, created_at, calendar_event_id, calendar_connection) VALUES (?, 'et', 'ava', ?, 1, 'G', 'g@example.com', 'confirmed', 0, ?, ?)")
    .run(id, raw.prepare("SELECT COUNT(*) AS n FROM bookings").get()!.n as number, ref, conn);
  book("new", "primary/new", "g2"); book("old", "primary/old", null); book("gone", "primary/gone", "g0");
  const cal = ownerCalendar(env);
  await cal.moveEvent(user, "primary/new", at, at + HOUR);
  await cal.deleteEvent(user, "primary/new");
  await cal.moveEvent(user, "primary/old", at, at + HOUR);
  assert.deepEqual(calls, ["home PATCH /calendar/v3/calendars/primary/events/new", "home DELETE /calendar/v3/calendars/primary/events/new", "work PATCH /calendar/v3/calendars/primary/events/old"]);
  await assert.rejects(cal.moveEvent(user, "primary/gone", at, at + HOUR), /isn't connected any more/, "another account is never tried in its place");
  await disconnect(env, user, "g1");
  await cal.moveEvent(user, "primary/gone", at, at + HOUR);
  assert.match(calls.at(-1)!, /^home PATCH/, "an only account may be the same one connected again");
});

test("an account is named when there are several, and another owner's is never reachable", async () => {
  await google("g1", "work"); await google("g2", "home"); await google("b1", "bo", "bo");
  await assert.rejects(calendarStatus(env, user), /More than one Google Calendar account is connected\. Say which with connection_id, one of g1 \(work@example\.com\), g2 \(home@example\.com\)\./);
  assert.equal((await calendarStatus(env, user, "g2") as any).account, "home@example.com");
  for (const refused of [() => calendarStatus(env, user, "b1"), () => disconnect(env, user, "b1"), () => setCalendars(env, user, { connection_id: "b1", busy_calendars: ["primary"] }),
    () => setDefaultCalendar(env, user, { connection_id: "b1" }), () => writeChoice(env, user, { connection_id: "b1" })]) await assert.rejects(refused(), /No such calendar connection/);
  assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM calendar_connections WHERE user_id = 'bo'").get()!.n, 1);
  await setCalendars(env, user, { connection_id: "g2", new_events_calendar: "team@example.com" });
  assert.deepEqual(raw.prepare("SELECT write_id FROM calendar_connections WHERE user_id = 'ava' ORDER BY id").all().map((r: any) => r.write_id), ["primary", "team@example.com"]);
  await outlook("o1", "mo");
  await assert.rejects(writeChoice(env, user, { connection_id: "o1", calendar_id: "rota" }), /can't add events to Rota/);
});

test("an owner has at most 5 accounts and 20 busy calendars, even when connecting at once", async () => {
  await google("g1", "work"); await google("g2", "home"); await outlook("o1", "mo"); await dav("d1", "dav");
  const add = (email: string) => save(env, "google", "ava", undefined, ["account_email"], { account_email: email, refresh_token_enc: "x" });
  const both = await Promise.allSettled([add("a@example.com"), add("b@example.com")]);
  assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.match(String((both.find((r) => r.status === "rejected") as PromiseRejectedResult).reason), /up to 5 calendar accounts/);
  // Five busy calendars are in use, one for each account.
  await needBusy(env, "ava", null, 15);
  await needBusy(env, "ava", "g1", 16);
  await assert.rejects(needBusy(env, "ava", null, 16), /Up to 20 calendars .* would make 21/);
});

test("a CalDAV account connected again keeps its choices, and another login is a second account", async () => {
  const cal = (path: string, name: string) => `<d:response><d:href>${path}</d:href><d:propstat><d:prop><d:resourcetype><c:calendar/></d:resourcetype><d:displayname>${name}</d:displayname></d:prop></d:propstat></d:response>`;
  globalThis.fetch = (async (_: any, init: any) => {
    const b = String(init.body);
    return new Response(b.includes("current-user-principal") ? "<x><d:current-user-principal><d:href>/p/</d:href></d:current-user-principal></x>"
      : b.includes("calendar-home-set") ? "<x><c:calendar-home-set><d:href>/home/</d:href></c:calendar-home-set></x>" : `<x>${cal("/a/", "A")}${cal("/b/", "B")}</x>`, { status: 207 });
  }) as typeof fetch;
  const first = await connectCaldav(env, user, { server_url: D, username: "u1", password: "p" }) as any;
  assert.equal(first.busy_calendars.length, 2);
  raw.prepare("UPDATE caldav_connections SET busy_urls = ?, write_url = NULL, broken_at = 1").run(JSON.stringify([D + "/b/"]));
  const again = await connectCaldav(env, user, { server_url: D, username: "u1", password: "p2" }) as any;
  assert.deepEqual([again.connection_id, again.busy_calendars, again.new_events_calendar, again.needs_reconnect], [first.connection_id, [D + "/b/"], null, false]);
  const other = await connectCaldav(env, user, { server_url: D, username: "u2", password: "p" }) as any;
  assert.notEqual(other.connection_id, first.connection_id);
  assert.equal(other.busy_calendars.length, 2);
});
