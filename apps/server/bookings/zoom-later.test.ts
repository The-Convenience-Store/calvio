// Zoom is down while a guest books: the meeting is made later, and the guest gets its link.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DAY, HOUR, MIN, setup } from "../test/owner.fake.ts";
import { seal } from "../shared/seal.ts";
import worker from "../index.ts";
import { ownerCalendar } from "../calendar/calendar.ts";
import { caldavAccount, sharedEvent } from "../calendar/caldav.ts";
import { linkZoomMeetings } from "./zoom-links.ts";

async function shop(t: TestContext, google = false) {
  const G = "https://g.test";
  const s = setup({ TOKEN_KEY: "11".repeat(32), GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "y", GOOGLE_TOKEN_URL: G + "/token", GOOGLE_API_URL: G,
    ZOOM_CLIENT_ID: "z", ZOOM_CLIENT_SECRET: "z", ZOOM_OAUTH_URL: G + "/zoom", ZOOM_API_URL: G + "/zoom", APP_URL: "https://book.test" });
  const u = s.owner("ava");
  if (google) s.raw.prepare("INSERT INTO calendar_connections (id, user_id, account_email, refresh_token_enc, access_expires, created_at) VALUES ('c', 'ava', 'a@example.com', ?, 0, 0)").run(await seal(s.env, "r"));
  s.raw.prepare("INSERT INTO zoom_connections (user_id, refresh_token_enc, created_at) VALUES ('ava', ?, 0)").run(await seal(s.env, "r"));
  await s.call(u, "create_event_type", { title: "Chat", slug: "chat", minutes: 30 });
  s.raw.prepare("UPDATE event_types SET location = ?").run(JSON.stringify({ kind: "zoom" }));

  const zoom = { down: true, meetings: 0, removed: 0, deleted: false, broken: false, meanwhile: undefined as undefined | ((sent: string) => Promise<unknown>), writing: undefined as undefined | (() => Promise<unknown>) };
  // What Google holds, changed only in the fields a write names.
  const entries = new Map<string, Record<string, unknown>>();
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (url: string, init: any) => {
    const to = new URL(String(url)), method = init?.method ?? "GET", last = to.pathname.split("/").pop()!;
    if (to.hostname === "api.resend.com") return Response.json({ id: "e" });
    if (last === "token") return Response.json({ access_token: "a", refresh_token: "r", expires_in: 3600 });
    if (last === "freeBusy") return Response.json({ calendars: { primary: { busy: [] } } });
    if (to.pathname.startsWith("/zoom/")) {
      if (zoom.down) return new Response("down", { status: 503 });
      if (method === "POST") { await zoom.meanwhile?.(String(init.body)); zoom.meetings++; return Response.json({ id: zoom.meetings, join_url: "https://zoom.test/j/" + zoom.meetings }); }
      if (method === "DELETE") zoom.removed++;
      return new Response(null, { status: 204 });
    }
    if (to.hostname !== "g.test") return new Response(null, { status: 204 });
    if (method === "PATCH") await zoom.writing?.();
    if (method === "PATCH" && zoom.broken) return new Response("down", { status: 500 });
    const body = init?.body ? JSON.parse(init.body) : {};
    if (method === "POST") entries.set(body.id, body);
    if (method === "PATCH" && zoom.deleted) return Response.json({ error: { errors: [{ reason: "notFound" }] } }, { status: 404 });
    if (method === "PATCH") entries.set(last, { ...entries.get(last), ...body });
    return Response.json({ id: body.id ?? last, attendees: [] });
  });
  const start = Math.floor(Date.now() / DAY + 3) * DAY + 10 * HOUR;
  const book = async (email = "guest@example.com", at = start, more: object = {}) => {
    const res = await s.req("/api/book", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "ava", slug: "chat", name: "Made Up", email, start: at, ...more }) });
    assert.equal(res.status, 201);
    return (await res.json()) as { id: string; manage_url: string };
  };
  let now = Date.now();
  const timer = async () => { now += 2 * HOUR; await linkZoomMeetings(s.env.DB, ownerCalendar(s.env), now); };
  const linkMails = () => (s.raw.prepare("SELECT mail FROM emails WHERE to_addr = 'guest@example.com'").all() as { mail: string }[]).filter((m) => m.mail.includes("zoom.test/j/")).length;
  return { s, u, zoom, entries, book, timer, linkMails, start };
}

test("Zoom down then up: one meeting, its link on the manage page, and one mail where no calendar tells the guest", async (t) => {
  const w = await shop(t), b = await w.book();
  await assert.rejects(w.timer(), /Zoom error 503/);
  assert.equal(w.zoom.meetings, 0);
  w.zoom.down = false;
  await w.timer();
  await w.timer();
  assert.equal(w.zoom.meetings, 1);
  assert.match(await (await w.s.req(new URL(b.manage_url).pathname)).text(), /zoom\.test\/j\/1/);
  assert.equal(w.linkMails(), 1);
});

test("Zoom down then up with Google: the link is written into the entry, the host's notes stay, and no mail of ours", async (t) => {
  const w = await shop(t, true);
  await w.book();
  const [id, entry] = [...w.entries][0];
  w.entries.set(id, { ...entry, description: "Bring the slides", summary: "Renamed by the host" });
  w.zoom.down = false;
  await w.timer();
  assert.deepEqual([w.entries.size, w.entries.get(id)!.location, w.entries.get(id)!.description, w.entries.get(id)!.summary],
    [1, "https://zoom.test/j/1", "Bring the slides", "Renamed by the host"]);
  assert.equal(w.linkMails(), 0);
});

test("cancelled before Zoom came back: no meeting is made", async (t) => {
  const w = await shop(t, true), b = await w.book();
  await w.s.call(w.u, "cancel_booking", { id: b.id, confirm: true });
  w.zoom.down = false;
  await w.timer();
  await w.timer();
  assert.deepEqual([w.zoom.meetings, w.linkMails()], [0, 0]);
});

test("an entry the host deleted stays deleted: the guest is mailed the link and it isn't tried again", async (t) => {
  const w = await shop(t, true);
  await w.book();
  w.zoom.down = false;
  w.zoom.deleted = true;
  await w.timer();
  assert.deepEqual([w.entries.size, w.linkMails()], [1, 1]);
});

test("two timer runs at once make one meeting", async (t) => {
  const w = await shop(t);
  await w.book();
  w.zoom.down = false;
  const later = Date.now() + 2 * HOUR, run = () => linkZoomMeetings(w.s.env.DB, ownerCalendar(w.s.env), later);
  await Promise.all([run(), run()]);
  assert.equal(w.zoom.meetings, 1);
});

test("a group session gets one meeting, and each guest its link", async (t) => {
  const w = await shop(t);
  w.s.raw.exec("UPDATE event_types SET seats = 3");
  await w.book("one@example.com");
  await w.book("two@example.com");
  w.zoom.down = false;
  await w.timer();
  await w.timer();
  assert.equal(w.zoom.meetings, 1);
  assert.equal(w.s.raw.prepare("SELECT COUNT(DISTINCT meet_url) AS n FROM bookings WHERE meet_url IS NOT NULL").get()!.n, 1);
  for (const to of ["one@example.com", "two@example.com"])
    assert.equal((w.s.raw.prepare("SELECT mail FROM emails WHERE to_addr = ?").all(to) as { mail: string }[]).filter((m) => m.mail.includes("zoom.test/j/1")).length, 1, to);
});

test("writing only the place into an Apple entry keeps what the host wrote", () => {
  const file = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Renamed\r\nDESCRIPTION:Bring the slides\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
  const out = sharedEvent(file, { where: "https://zoom.test/j/1" });
  for (const line of ["SUMMARY:Renamed", "DESCRIPTION:Bring the slides", "LOCATION:https://zoom.test/j/1"]) assert.ok(out.includes(line), line);
  assert.doesNotMatch(out, /ATTENDEE/);
});

test("cancelled while the meeting is being made: the meeting is removed and no mail follows the cancellation", async (t) => {
  const w = await shop(t), b = await w.book();
  w.zoom.down = false;
  w.zoom.meanwhile = () => w.s.call(w.u, "cancel_booking", { id: b.id, confirm: true });
  await w.timer();
  assert.deepEqual([w.zoom.meetings, w.zoom.removed, w.linkMails()], [1, 1, 0]);
});

test("a calendar write that fails mails every guest of the session", async (t) => {
  const w = await shop(t, true);
  w.s.raw.exec("UPDATE event_types SET seats = 3");
  await w.book("one@example.com");
  await w.book("two@example.com");
  w.zoom.down = false;
  w.zoom.broken = true;
  await w.timer();
  for (const to of ["one@example.com", "two@example.com"])
    assert.equal((w.s.raw.prepare("SELECT mail FROM emails WHERE to_addr = ?").all(to) as { mail: string }[]).filter((m) => m.mail.includes("zoom.test/j/1")).length, 1, to);
});

test("a guest the host added and a time the host changed stay on the entry", async (t) => {
  const w = await shop(t, true);
  await w.book();
  const [id, entry] = [...w.entries][0], theirs = { attendees: [{ email: "added@example.com" }], start: { dateTime: "2031-01-01T00:00:00Z" } };
  w.entries.set(id, { ...entry, ...theirs });
  w.zoom.down = false;
  await w.timer();
  const after = w.entries.get(id)!;
  assert.deepEqual([after.attendees, after.start], [theirs.attendees, theirs.start]);
});

test("a disconnected Zoom is left alone, and the link comes once it's connected again", async (t) => {
  const w = await shop(t);
  await w.book();
  w.s.raw.exec("UPDATE zoom_connections SET broken_at = 1");
  w.zoom.down = false;
  await w.timer();
  assert.deepEqual([w.zoom.meetings, { ...w.s.raw.prepare("SELECT calendar_retry_at AS at, calendar_tries AS n FROM bookings").get() }], [0, { at: null, n: 0 }]);
  w.s.raw.exec("UPDATE zoom_connections SET broken_at = NULL");
  await w.timer();
  assert.deepEqual([w.zoom.meetings, w.linkMails()], [1, 1]);
});

test("a link mail that can't be queued is heard of and tried again", async (t) => {
  const w = await shop(t);
  await w.book();
  w.s.raw.exec("CREATE TRIGGER no_mail BEFORE INSERT ON emails BEGIN SELECT RAISE(ABORT, 'no room'); END");
  w.zoom.down = false;
  await assert.rejects(w.timer(), /no room/);
  w.s.raw.exec("DROP TRIGGER no_mail");
  await w.timer();
  assert.equal(w.linkMails(), 1);
});

test("ones that always fail don't keep the others out, and a run leaves calls for the sending", async (t) => {
  const w = await shop(t, true);
  for (let i = 0; i < 5; i++) await w.book(`g${i}@example.com`, w.start + i * HOUR);
  w.zoom.down = false;
  w.s.raw.exec("UPDATE bookings SET guest_name = 'Fails' WHERE guest_email <> 'g4@example.com'");
  let tried = 0;
  w.zoom.meanwhile = async (sent) => { tried++; if (sent.includes("Fails")) throw new Error("always"); };
  await assert.rejects(w.timer(), /always/);
  assert.equal(tried, 3);
  await w.timer().catch(() => {});
  assert.equal(w.s.raw.prepare("SELECT guest_email AS e FROM bookings WHERE meet_url IS NOT NULL").get()?.e, "g4@example.com");
});

test("cancelled while the entry is being written: no link mail follows the cancellation", async (t) => {
  const w = await shop(t, true);
  await w.book();
  w.zoom.down = false;
  w.zoom.broken = true;
  // Cancelled by hand, so no cancel mail with the link in it stands in the way.
  w.zoom.writing = async () => { w.s.raw.exec("UPDATE bookings SET status = 'cancelled'"); };
  await w.timer();
  assert.equal(w.s.raw.prepare("SELECT status FROM bookings").get()!.status, "cancelled");
  assert.equal(w.s.raw.prepare("SELECT COUNT(*) AS n FROM emails WHERE id LIKE '%:link:%'").get()!.n, 0);
});

test("the timer makes the meetings that are owed", async (t) => {
  const w = await shop(t);
  await w.book();
  w.s.raw.exec("UPDATE bookings SET scheduled_at = 0");
  w.zoom.down = false;
  const jobs: Promise<unknown>[] = [];
  await worker.scheduled({ cron: "*/5 * * * *" } as any, w.s.env as any, { waitUntil: (p: Promise<unknown>) => jobs.push(p), passThroughOnException() {} } as any);
  await Promise.all(jobs);
  assert.deepEqual([w.zoom.meetings, w.linkMails()], [1, 1]);
});

test("the pick starts at yesterday's bookings, not at the first one ever made", async (t) => {
  const w = await shop(t), db = w.s.env.DB, real = db.prepare.bind(db), seen: string[] = [];
  t.mock.method(db, "prepare", (sql: string) => { seen.push(sql); return real(sql); });
  await w.timer();
  const pick = seen.find((sql) => sql.includes("FROM zoom_connections z CROSS JOIN bookings"))!;
  const plan = (w.s.raw.prepare("EXPLAIN QUERY PLAN " + pick).all(0, 0, 0) as { detail: string }[]).map((r) => r.detail).join("; ");
  assert.match(plan, /bookings_user_time \(user_id=\? AND start_utc>\?/);
});

test("a repeating booking hears of its links once, when they are all made", async (t) => {
  const w = await shop(t);
  w.s.raw.prepare("UPDATE event_types SET repeats = ?").run(JSON.stringify({ every: [1], max: 26 }));
  await w.book("guest@example.com", w.start, { repeat: { every_weeks: 1, starts: [0, 1, 2, 3, 4].map((i) => w.start + i * 7 * DAY) } });
  const mails = () => (w.s.raw.prepare("SELECT mail FROM emails WHERE to_addr = 'guest@example.com' AND instr(mail, 'zoom.test/j/')").all() as { mail: string }[]).map((m) => m.mail);
  w.zoom.down = false;
  await w.timer();
  assert.deepEqual([w.zoom.meetings, mails().length], [3, 0]);
  await w.timer();
  assert.deepEqual([w.zoom.meetings, mails().length], [5, 1]);
  for (let n = 1; n <= 5; n++) assert.ok(mails()[0].includes("zoom.test/j/" + n), "link " + n);
});

test("a place write that meets a changed Apple entry reads it again", async (t) => {
  const w = await shop(t);
  const row = { username: "a", password_enc: await seal(w.s.env, "p"), calendars: JSON.stringify([{ url: "https://dav.example.com/cal/" }]) };
  let puts = 0, written = "";
  t.mock.method(globalThis, "fetch", async (_url: string, init: any) => {
    if (init.method !== "PUT") return new Response("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Theirs\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n", { headers: { etag: String(puts) } });
    if (!puts++) return new Response(null, { status: 412 });
    written = init.body;
    return new Response(null, { status: 204 });
  });
  await caldavAccount(w.s.env, row as any).setGuests!({} as any, "caldav:https://dav.example.com/cal/e.ics", undefined, false, false, { where: "https://zoom.test/j/1" });
  assert.match(written, /LOCATION:https:\/\/zoom\.test\/j\/1/);
});

test("a guest who joins while the session's meeting is being made shares it", async (t) => {
  const w = await shop(t);
  w.s.raw.exec("UPDATE event_types SET seats = 3");
  await w.book("one@example.com");
  w.zoom.down = false;
  let second: Promise<unknown> | undefined;
  w.zoom.meanwhile = async () => { if (second) return; second = w.book("two@example.com"); await new Promise((res) => setTimeout(res, 200)); };
  await w.timer();
  await second;
  assert.equal(w.zoom.meetings, 1);
  assert.deepEqual(w.s.raw.prepare("SELECT COUNT(*) AS n, COUNT(DISTINCT meet_url) AS links, COUNT(meet_url) AS linked FROM bookings").all().map((r) => ({ ...r })), [{ n: 2, links: 1, linked: 2 }]);
});

test("a calendar disconnected since the booking: the guest is mailed the link", async (t) => {
  const w = await shop(t, true);
  await w.book();
  w.s.raw.exec("DELETE FROM calendar_connections");
  w.zoom.down = false;
  await w.timer();
  assert.equal(w.linkMails(), 1);
});

test("moved while the meeting is being made: it isn't kept at the old time", async (t) => {
  const w = await shop(t), b = await w.book(), moved = new Date(w.start + DAY).toISOString();
  w.zoom.down = false;
  const starts: string[] = [];
  w.zoom.meanwhile = async (sent) => {
    starts.push(JSON.parse(sent).start_time);
    if (starts.length === 1) await w.s.call(w.u, "reschedule_booking", { id: b.id, start: moved, confirm: true });
  };
  await w.timer();
  await w.timer();
  assert.deepEqual([starts.at(-1), w.zoom.removed], [moved, 1]);
});

test("handed over while the meeting is being made: the new host's booking doesn't get it", async (t) => {
  const w = await shop(t);
  await w.book();
  w.s.owner("bo");
  w.zoom.down = false;
  w.zoom.meanwhile = async () => { w.s.raw.exec("UPDATE bookings SET user_id = 'bo'"); };
  await w.timer();
  assert.deepEqual([w.s.raw.prepare("SELECT meet_url FROM bookings").get()!.meet_url, w.zoom.removed], [null, 1]);
});

test("a session lock that can't be released doesn't keep the guests from being told", async (t) => {
  const w = await shop(t);
  w.s.raw.exec("UPDATE event_types SET seats = 3");
  await w.book("one@example.com");
  w.s.raw.exec("CREATE TRIGGER held BEFORE DELETE ON meeting_locks WHEN old.key NOT LIKE 'zoom:%' AND old.key NOT LIKE 'tell:%' BEGIN SELECT RAISE(ABORT, 'no release'); END");
  w.zoom.down = false;
  await w.timer();
  assert.equal(w.s.raw.prepare("SELECT COUNT(*) AS n FROM emails WHERE to_addr = 'one@example.com' AND instr(mail, 'zoom.test/j/1')").get()!.n, 1);
});

async function run5(t: TestContext, google = false, atBooking?: (w: Awaited<ReturnType<typeof shop>>) => void) {
  const w = await shop(t, google);
  w.s.raw.prepare("UPDATE event_types SET repeats = ?").run(JSON.stringify({ every: [1], max: 26 }));
  atBooking?.(w);
  await w.book("guest@example.com", w.start, { repeat: { every_weeks: 1, starts: [0, 1, 2, 3, 4].map((i) => w.start + i * 7 * DAY) } });
  w.zoom.down = false;
  w.zoom.meanwhile = undefined;
  const linkMails = () => (w.s.raw.prepare("SELECT mail FROM emails WHERE id LIKE '%:link:%'").all() as { mail: string }[]).map((m) => m.mail);
  return { ...w, linkMails };
}

test("the run mail comes even when the last meeting had its link from the start", async (t) => {
  let made = 0;
  const w = await run5(t, false, (w) => { w.zoom.down = false; w.zoom.meanwhile = async () => { if (++made < 5) throw new Error("down"); }; });
  await w.timer();
  await w.timer();
  assert.deepEqual([w.zoom.meetings, w.linkMails().length], [5, 1]);
});

test("the run mail comes when the meetings still owed are cancelled instead", async (t) => {
  const w = await run5(t);
  await w.timer();
  w.s.raw.exec("UPDATE bookings SET status = 'cancelled' WHERE meet_url IS NULL");
  await w.timer();
  assert.deepEqual([w.zoom.meetings, w.linkMails().length], [3, 1]);
});

test("writes that fail in the first pass only still end in one run mail", async (t) => {
  const w = await run5(t, true);
  w.zoom.broken = true;
  await w.timer();
  w.zoom.broken = false;
  await w.timer();
  await w.timer();
  assert.equal(w.linkMails().length, 1);
  for (let n = 1; n <= 5; n++) assert.ok(w.linkMails()[0].includes("zoom.test/j/" + n), "link " + n);
});

// What a handover to a host whose Zoom is down leaves on the booking.
const HANDED = `UPDATE bookings SET location = '{"kind":"zoom"}', meet_url = NULL, ics_seq = ics_seq + 1 WHERE `;

test("handed over after its link mail: the new link is mailed too", async (t) => {
  const w = await shop(t);
  await w.book();
  w.zoom.down = false;
  await w.timer();
  w.s.raw.exec(HANDED + "1");
  await w.timer();
  assert.deepEqual([w.zoom.meetings, w.linkMails()], [2, 2]);
});

test("a later meeting of a run handed over after the run mail: its new link is mailed too", async (t) => {
  const w = await run5(t);
  await w.timer();
  await w.timer();
  w.s.raw.exec(HANDED + `start_utc = ${w.start + 14 * DAY}`);
  await w.timer();
  assert.equal(w.linkMails().length, 2);
  assert.ok(w.linkMails().some((m) => m.includes("zoom.test/j/6")));
});
