import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setup, HOUR } from "../test/owner.fake.ts";
import { localDay } from "../slots/slots.ts";

const GOOGLE = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s", TOKEN_KEY: "k" };
/** An owner who has just made their link. */
function fresh(over: Record<string, unknown> = {}, started = Date.now(), timezone = "UTC") {
  const s = setup(over);
  s.owner("ava");
  s.raw.prepare("UPDATE users SET started_at = ?, timezone = ?").run(started, timezone);
  s.insert("event_types", { id: "et", user_id: "ava", slug: "chat", title: "Chat", minutes: 30 });
  const me = () => s.raw.prepare("SELECT * FROM users").get() as any;
  const list = (args: Record<string, unknown> = {}) => s.call(me(), "getting_started", args);
  const visit = (at: number, visits: number, picked = 0) => s.insert("visits", { event_type_id: "et", day: localDay(at, me().timezone) / 86_400_000, kind: "direct", source: "", visits, picked });
  const connect = () => s.insert("calendar_connections", { id: "c", user_id: "ava", refresh_token_enc: "x", created_at: 0 });
  return { ...s, me, list, visit, connect };
}

test("an account from before never gets the list", async () => {
  const s = setup(), ava = s.owner("ava");
  assert.equal(await s.call(ava, "getting_started"), null);
});

test("making a link starts the list", async () => {
  const s = setup(), ava = s.owner("ava");
  await s.call(ava, "quick_start", {});
  const now = s.raw.prepare("SELECT * FROM users").get() as any;
  assert.deepEqual(await s.call(now, "getting_started"), { calendar: null, copied: false, visits: { tomorrow: true } });
});

test("rows tick from the database, and a disconnected calendar unticks", async () => {
  const s = fresh(GOOGLE);
  assert.deepEqual((await s.list()).calendar, { provider: "google", connected: false, reconnect: false });
  s.connect();
  assert.deepEqual((await s.list()).calendar, { provider: "google", connected: true, reconnect: false });
  s.raw.prepare("UPDATE calendar_connections SET broken_at = 1").run();
  assert.deepEqual((await s.list()).calendar, { provider: "google", connected: false, reconnect: true });
  s.raw.prepare("DELETE FROM calendar_connections").run();
  assert.equal((await s.list()).calendar.connected, false);
  await s.call(s.me(), "mark_link_shared");
  assert.equal((await s.list()).copied, true);
});

test("without Google the row offers the calendar that is ready", async () => {
  assert.equal((await fresh({ TOKEN_KEY: "k" }).list()).calendar.provider, "caldav");
});

for (const tz of ["Asia/Kolkata", "America/Los_Angeles"]) test(`the numbers come the next day where the owner is, ${tz}`, async (t) => {
  const offset = tz === "Asia/Kolkata" ? 5.5 * HOUR : -8 * HOUR, midnight = Date.UTC(2027, 0, 11) - offset;
  t.mock.timers.enable({ apis: ["Date"], now: midnight - 60_000 });
  for (let run = 0; run < 5; run++) {
    t.mock.timers.setTime(midnight - 60_000);
    const s = fresh({}, midnight - HOUR, tz);
    assert.deepEqual((await s.list()).visits, { tomorrow: true });
    t.mock.timers.setTime(midnight + 60_000);
    assert.deepEqual((await s.list()).visits, { total: 0, picked: 0, seen: false });
  }
});

test("many visits, one, and none", async () => {
  const yesterday = Date.now() - 24 * HOUR;
  for (const [visits, picked] of [[3, 1], [1, 0], [0, 0]] as const) {
    const s = fresh({}, yesterday);
    if (visits) s.visit(Date.now(), visits, picked);
    assert.deepEqual((await s.list()).visits, { total: visits, picked, seen: false });
    assert.deepEqual((await s.list({ seen_visits: true })).visits, { total: visits, picked, seen: visits > 0 }, "nothing to see isn't seen");
  }
});

test("with counting off, or full for the day with nothing to show, there is no row", async () => {
  const yesterday = Date.now() - 24 * HOUR;
  assert.equal((await fresh({ VISITS_A_DAY: "0" }, yesterday).list()).visits, null);
  const full = fresh({ VISITS_A_DAY: "1" }, yesterday);
  full.insert("visit_days", { day: localDay(Date.now(), "UTC") / 86_400_000, n: 1 });
  assert.equal((await full.list()).visits, null);
});

test("Hide lasts", async () => {
  const s = fresh();
  assert.equal(await s.list({ hide: true }), null);
  assert.equal(await s.list(), null);
});

test("a finished list is shown once more and then stays gone", async () => {
  const s = fresh(GOOGLE, Date.now() - 24 * HOUR);
  s.connect(); s.visit(Date.now(), 2);
  await s.call(s.me(), "mark_link_shared");
  assert.equal((await s.list()).visits.seen, false);
  assert.equal((await s.list({ seen_visits: true })).visits.seen, true);
  assert.equal(await s.list(), null);
  s.raw.prepare("DELETE FROM calendar_connections").run();
  assert.equal(await s.list(), null, "not even when a row comes undone");
});

test("a copy on this computer only keeps the list, since its links row is still open", async () => {
  const s = fresh({ local: true }, Date.now() - 24 * HOUR);
  s.visit(Date.now(), 2);
  await s.call(s.me(), "mark_link_shared");
  await s.list({ seen_visits: true });
  assert.notEqual(await s.list(), null);
});

test("the export has the list's dates", async () => {
  const s = fresh({}, 5);
  const data = await s.call(s.me(), "export_data");
  assert.deepEqual(data.getting_started, { started_at: 5, visits_seen_at: null });
});

test("CalDAV's button goes to Hours, where calendars are", () => {
  const web = (file: string) => readFileSync(new URL("../../web/" + file, import.meta.url), "utf8");
  assert.match(web("bookings/GettingStarted.tsx"), /CalDAV", start: "#hours"/);
  assert.match(web("events/Availability.tsx"), /<Calendars \/>/);
});

test("a calendar that needs a new sign-in unticks the row, even beside one that works", async () => {
  const s = fresh(GOOGLE);
  s.connect();
  s.insert("caldav_connections", { user_id: "ava", server_url: "https://dav.example.com", username: "ava", password_enc: "x", calendars: "[]", busy_urls: "[]", broken_at: 1, created_at: 0 });
  assert.deepEqual((await s.list()).calendar, { provider: "caldav", connected: false, reconnect: true });
});

test("finishing setup starts the list for someone halfway, and for nobody else", async () => {
  const s = setup();
  const after = async (id: string, setup_step: number, started_at: number | null) => {
    const who = s.owner(id);
    s.raw.prepare("UPDATE users SET setup_step = ?, started_at = ? WHERE id = ?").run(setup_step, started_at, id);
    await s.call(who, "finish_setup");
    return s.raw.prepare("SELECT setup_step, started_at FROM users WHERE id = ?").get(id) as any;
  };
  const halfway = await after("ava", 1, null);
  assert.equal(halfway.setup_step, 2);
  assert.ok(halfway.started_at > Date.now() - 60_000);
  assert.equal((await after("bo", 2, null)).started_at, null, "one who hid it, or is from before");
  assert.equal((await after("cy", 1, 5)).started_at, 5, "the day the link was made is kept");
});
