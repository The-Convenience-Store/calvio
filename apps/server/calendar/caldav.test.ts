import { test } from "node:test";
import assert from "node:assert/strict";
import { UserError } from "../bookings/booking.ts";
import { connectCaldav, movedEvent, reportBusy } from "./caldav.ts";

test("moving a CalDAV event rewrites only the event's times, not a timezone rule's", () => {
  // As Apple Calendar saves an event after the owner edits it: a VTIMEZONE first, local times, a folded DTSTART.
  const stored = [
    "BEGIN:VCALENDAR", "VERSION:2.0",
    "BEGIN:VTIMEZONE", "TZID:Europe/London",
    "BEGIN:DAYLIGHT", "DTSTART:19810329T010000", "TZOFFSETFROM:+0000", "TZOFFSETTO:+0100", "END:DAYLIGHT",
    "END:VTIMEZONE",
    "BEGIN:VEVENT", "UID:b1@booking", "SEQUENCE:2",
    "DTSTART;TZID=Europe/Lon", " don:20270105T100000", "DTEND;TZID=Europe/London:20270105T103000",
    "SUMMARY:Intro call", "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n");
  const moved = movedEvent(stored, Date.UTC(2027, 0, 12, 14), Date.UTC(2027, 0, 12, 14, 30));
  assert.match(moved, /BEGIN:DAYLIGHT\r\nDTSTART:19810329T010000\r\n/, "the timezone rule is left alone");
  assert.match(moved, /\r\nDTSTART:20270112T140000Z\r\nDTEND:20270112T143000Z\r\n/);
  assert.match(moved, /\r\nSEQUENCE:3\r\n/);
  assert.doesNotMatch(moved, /20270105|don:/, "no trace of the old time or the folded line");
  assert.match(moved, /SUMMARY:Intro call\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n$/);
});

test("a CalDAV report shares one repeat budget across its events and holds the whole range for oversized text", () => {
  // As a server answers a REPORT: one resource, so one calendar-data block, per event.
  const report = (events: string[][]) => "<d:multistatus xmlns:d=\"DAV:\" xmlns:c=\"urn:ietf:params:xml:ns:caldav\">" + events.map((ev, i) =>
    `<d:response><d:href>/cal/${i}.ics</d:href><d:propstat><d:prop><c:calendar-data>${["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", `UID:${i}`, ...ev, "END:VEVENT", "END:VCALENDAR", ""].join("&#13;\n")}</c:calendar-data></d:prop></d:propstat></d:response>`).join("") + "</d:multistatus>";
  const [from, to] = [Date.UTC(2027, 0, 1), Date.UTC(2027, 2, 1)];
  const meeting = ["DTSTART:20270105T090000Z", "DURATION:PT1H"];
  assert.deepEqual(reportBusy(report([meeting, ["DTSTART:20270106T090000Z", "DURATION:PT1H"]]), "UTC", from, to),
    { busy: [{ start: Date.UTC(2027, 0, 5, 9), end: Date.UTC(2027, 0, 5, 10) }, { start: Date.UTC(2027, 0, 6, 9), end: Date.UTC(2027, 0, 6, 10) }], held: false });
  // Each walks about 83,000 days from 1800 and never lands: alone it's fine, thirty together are too much work, so they hold their time.
  const never = ["DTSTART:18000101T090000Z", "DURATION:PT1H", "RRULE:FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30"];
  assert.deepEqual(reportBusy(report([never]), "UTC", from, to), { busy: [], held: false });
  assert.deepEqual(reportBusy(report(Array(30).fill(never)), "UTC", from, to), { busy: [{ start: from, end: to }], held: true });
  assert.deepEqual(reportBusy(report([meeting]) + " ".repeat(5_000_000), "UTC", from, to), { busy: [{ start: from, end: to }], held: true });
});

// The only thing asked of the database is how many tries there were.
const DB = { prepare: () => ({ bind: () => ({ first: async () => ({ n: 1 }), run: async () => ({}) }) }) };
const env = { TOKEN_KEY: "11".repeat(32), DB } as any;
const user = { id: "u1" } as any;
const login = { server_url: "https://dav.example.com/", username: "me", password: "app-pass" };
const ms = (href: string) => new Response(`<d:multistatus xmlns:d="DAV:"><d:response><d:propstat><d:prop><d:current-user-principal><d:href>${href}</d:href></d:current-user-principal></d:prop></d:propstat></d:response></d:multistatus>`, { status: 207 });

/** Runs fn with a fake server, and returns every address the password was sent to. */
async function sentTo(answer: (url: string, init: any) => Response, fn: () => Promise<unknown>) {
  const real = globalThis.fetch, seen: string[] = [];
  globalThis.fetch = (async (url: string, init: any) => { seen.push(String(url)); return answer(String(url), init); }) as any;
  try { await assert.rejects(fn, /couldn't find a calendar server/); } finally { globalThis.fetch = real; }
  return seen;
}

test("a plain http href from the server is refused before the password is sent to it", async () => {
  const seen = await sentTo(() => ms("http://dav.example.com/principals/me/"), () => connectCaldav(env, user, login));
  assert.ok(seen.length > 0 && seen.every((u) => u.startsWith("https://")), seen.join(" "));
});

test("a redirect to plain http is refused before it is followed", async () => {
  const seen = await sentTo(() => new Response(null, { status: 301, headers: { location: "http://dav.example.com/" } }), () => connectCaldav(env, user, login));
  assert.ok(seen.length > 0 && seen.every((u) => u.startsWith("https://")), seen.join(" "));
});

/** A whole account, whose one calendar is at `calendar`. */
const account = (calendar: string) => (_: string, init: any) => new Response(/current-user-principal/.test(init.body) ? `<d:multistatus xmlns:d="DAV:"><d:response><d:current-user-principal><d:href>/me/</d:href></d:current-user-principal></d:response></d:multistatus>`
  : /calendar-home-set/.test(init.body) ? `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><c:calendar-home-set><d:href>/cals/</d:href></c:calendar-home-set></d:response></d:multistatus>`
  : `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:href>${calendar}</d:href><d:resourcetype><c:calendar/></d:resourcetype><d:displayname>Work</d:displayname></d:response></d:multistatus>`, { status: 207 });

const INSIDE = ["https://127.0.0.1/", "https://2130706433/", "https://[::1]/", "https://10.0.0.5/dav/", "https://localhost/", "https://dav.internal/", "https://nas.local/", "https://nas.local../", "https://nas/"], PORT = "https://dav.example.com:8443/";
for (const [where, on, refused, ok] of [["the hosted app", { ...env, ACCOUNT_URL: "https://account.test" }, [...INSIDE, PORT], login.server_url], ["your own server", env, INSIDE, PORT]] as const)
  test(`on ${where} a calendar server is a public name, whether it's typed or the server sends us there`, async () => {
    const real = globalThis.fetch;
    let asked = 0;
    globalThis.fetch = (async () => { asked++; return new Response(""); }) as any;
    try { for (const server_url of refused) await assert.rejects(connectCaldav(on, user, { ...login, server_url }), (e) => e instanceof UserError, server_url); } finally { globalThis.fetch = real; }
    assert.equal(asked, 0);
    for (const to of refused) for (const answer of [() => ms(to), () => new Response(null, { status: 301, headers: { location: to } }), account(to + "cals/work/")]) {
      const seen = await sentTo(answer, () => connectCaldav(on, user, login));
      assert.ok(seen.length > 0 && seen.every((u) => u.startsWith("https://dav.example.com/")), `${to}: ${seen.join(" ")}`);
    }
    // One that's allowed gets as far as saving, which the pretend database can't do.
    const seen: string[] = [];
    globalThis.fetch = (async (u: string, init: any) => { seen.push(String(u)); return account("/cals/work/")(u, init); }) as any;
    try { await assert.rejects(connectCaldav(on, user, { ...login, server_url: ok }), (e) => !/calendar server|calendars/.test((e as Error).message)); } finally { globalThis.fetch = real; }
    assert.ok(seen.length >= 3 && seen.every((u) => u.startsWith(ok)), seen.join(" "));
  });

test("choosing calendars can't go past the limit on how many are checked for busy times", async () => {
  const { setup } = await import("../test/owner.fake.ts");
  const { setCaldavCalendars } = await import("./caldav.ts");
  const s = setup(), ava = s.owner("ava");
  const urls = Array.from({ length: 20 }, (_, i) => `https://dav.example.com/c${i}/`);
  const account = (id: string, busy: string[]) => s.insert("caldav_connections", { id, user_id: "ava", server_url: "https://dav.example.com/", username: id, password_enc: "x", calendars: JSON.stringify([{ url: urls[0], name: "Work" }, { url: urls[1], name: "Home" }]), busy_urls: JSON.stringify(busy), created_at: 0 });
  account("full", urls.slice(0, 19));
  account("mine", urls.slice(0, 1));
  await assert.rejects(setCaldavCalendars(s.env, ava, { connection_id: "mine", busy_calendars: urls.slice(0, 2) }), /Up to 20 calendars/);
  assert.deepEqual(JSON.parse((s.raw.prepare("SELECT busy_urls FROM caldav_connections WHERE id = 'mine'").get() as { busy_urls: string }).busy_urls), urls.slice(0, 1));
});
