// Text reminders: the guest's yes, one text per reminder, stop, night hours, the monthly cap and what's deleted.
import { platformFake } from "../test/platform.fake.ts";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { deleteAccount, exportData } from "../account/account.ts";
import { eraseGuest } from "../account/erase.ts";
import { DAY, HOUR, MIN, refused, setup } from "../test/owner.fake.ts";
import { offered, polite, politeAt, sendDue } from "./texts.ts";
import { runTool } from "../assistant/mcp.ts";
import { queueWorkflows, segments } from "../workflows/workflows.ts";

const realFetch = globalThis.fetch, realNow = Date.now, realError = console.error;
beforeEach(() => { globalThis.fetch = realFetch; Date.now = realNow; console.error = realError; });

const T = "https://twilio.test", SID = "AC" + "0".repeat(32), TOKEN = "a-token-only-ava-and-twilio-know", FROM = "+15005550006";
/** A Monday morning, so nothing here depends on the day the tests run. */
const START = Date.UTC(2027, 5, 7, 9);

/** An owner with a pretend Twilio connected, +1 and +44 turned on, and a text an hour before each meeting. */
async function desk(over: Record<string, unknown> = {}, ready = true) {
  let clock = START;
  Date.now = () => clock;
  console.error = () => {};
  const s = setup({ TOKEN_KEY: "ab".repeat(32), TWILIO_API_URL: T, APP_URL: "https://book.test", ...over }), ava = s.owner("ava");
  s.env.origin = "https://book.test";
  const texts: { sid: string; to: string; from: string | null; body: string; status: string; date_created: string; callback: string | null }[] = [];
  /** ok: Twilio takes it. lost: it takes it and the answer never arrives. down: it never gets there. stopped: the number told Twilio to stop. */
  const twilio = { mode: "ok" as "ok" | "lost" | "down" | "stopped" | "busy", lists: 0 };
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.origin === "https://api.resend.com") return Response.json({ id: "m" });
    if (url.origin !== T) return before(input, init);
    if (new Headers(init.headers).get("authorization") !== "Basic " + btoa(`${SID}:${TOKEN}`)) return Response.json({ code: 20003 }, { status: 401 });
    if (url.pathname === `/2010-04-01/Accounts/${SID}.json`) return Response.json({ sid: SID, status: "active" });
    assert.equal(url.pathname, `/2010-04-01/Accounts/${SID}/Messages.json`);
    if (init.method !== "POST") { twilio.lists++; return Response.json({ messages: texts.filter((m) => m.to === url.searchParams.get("To")) }); }
    const f = init.body as URLSearchParams;
    if (twilio.mode === "down") throw new TypeError("fetch failed");
    if (twilio.mode === "busy") return Response.json({}, { status: 503 });
    if (twilio.mode === "stopped") return Response.json({ code: 21610, message: "Attempt to send to unsubscribed recipient" }, { status: 400 });
    texts.push({ sid: "SM" + String(texts.length + 1).padStart(32, "0"), to: f.get("To")!, from: f.get("From"), body: f.get("Body")!, status: "queued", date_created: new Date(clock).toUTCString(), callback: f.get("StatusCallback") });
    if (twilio.mode === "lost") throw new TypeError("fetch failed");
    return Response.json({ sid: texts.at(-1)!.sid, status: "queued" }, { status: 201 });
  }) as typeof fetch;
  const et = await s.call(ava, "create_event_type", { slug: "coach", title: "Coaching", minutes: 30 });
  let flow: any = null;
  if (ready) {
    await runTool(s.env, ava, "connect_twilio", { account_sid: SID, auth_token: TOKEN, sender: FROM });
    await s.call(ava, "set_text_setup", { countries: ["+1", "+44"], confirm: true });
    flow = await s.call(ava, "add_workflow", { channel: "text", trigger: "before_start", offset_min: 60, body: "Hi {guest_name}, {event} with {owner_name} is on {start}. Change it at {manage_link}", confirm: true });
  }
  let ip = 0;
  const from = (path: string, init: RequestInit = {}) => s.req(path, { ...init, headers: { "cf-connecting-ip": `10.3.${++ip >> 8}.${ip & 255}`, ...(init.headers as object) } });
  /** A guest books a time, with whatever they put in the form. */
  const book = async (start: number, more: Record<string, unknown> = {}) => {
    const r = await from("/api/book", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "ava", slug: "coach", start, name: "Gia", email: "gia@example.com", timezone: "UTC", ...more }) });
    return { status: r.status, body: (await r.json()) as any };
  };
  const yes = { text_phone: "+1 (415) 555-0123", text_ok: true };
  const rows = (table: string) => s.raw.prepare(`SELECT * FROM ${table}`).all() as any[];
  const hook = () => `https://book.test/sms/events/${rows("sms_connections")[0].hook_key}`;
  /** Twilio telling us something, signed as it signs, or with a token that isn't the owner's. */
  const says = (form: Record<string, string>, token = TOKEN) => {
    const signature = createHmac("sha1", token).update(hook() + Object.keys(form).sort().map((k) => k + form[k]).join("")).digest("base64");
    return s.req(new URL(hook()).pathname, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature }, body: new URLSearchParams(form).toString() });
  };
  return { ...s, ava, et, flow, texts, twilio, book, yes, rows, says, from, at: (ms: number) => { clock = ms; }, run: () => sendDue(s.env), tomorrow: START + DAY + 6 * HOUR };
}

test("a text is counted in the messages it's sent as", () => {
  assert.equal(segments("a".repeat(160)), 1);
  assert.equal(segments("a".repeat(161)), 2);
  assert.equal(segments("a".repeat(306)), 2);
  assert.equal(segments("a".repeat(307)), 3);
  // One letter outside the plain set, and the whole text holds less than half as much.
  assert.equal(segments("a".repeat(69) + "ś"), 1);
  assert.equal(segments("a".repeat(70) + "ś"), 2);
  assert.equal(segments("{" .repeat(80)), 1);
  assert.equal(segments("{".repeat(81)), 2);
});

test("texts need a server key, the owner's own Twilio account, and on the hosted app a plan with them", async () => {
  const off = await desk({ TOKEN_KEY: undefined }, false);
  assert.deepEqual(await off.call(off.ava, "get_text_setup"), { available: false });
  const d = await desk({}, false);
  assert.deepEqual(await d.call(d.ava, "get_text_setup"), { available: true, in_plan: true, connected: false });
  await refused(d.call(d.ava, "add_workflow", { channel: "text", trigger: "before_start", offset_min: 60, body: "Hi", confirm: true }), /Connect Twilio/, 400);
  await refused(runTool(d.env, d.ava, "connect_twilio", { account_sid: "nope", auth_token: TOKEN, sender: FROM }), /Account SID/, 400);
  await refused(runTool(d.env, d.ava, "connect_twilio", { account_sid: SID, auth_token: TOKEN, sender: "415 555" }), /number texts come from/, 400);
  await refused(runTool(d.env, d.ava, "connect_twilio", { account_sid: SID, auth_token: "not-the-right-token-at-all", sender: FROM }), /didn't accept/, 400);
  const got = await runTool(d.env, d.ava, "connect_twilio", { account_sid: SID, auth_token: TOKEN, sender: FROM });
  assert.deepEqual({ ...got, replies_url: "" }, { available: true, in_plan: true, connected: true, account: "…0000", sender: FROM, countries: [], monthly_cap: 200, sent_this_month: 0, replies_url: "" });
  assert.match(got.replies_url, /^https:\/\/book\.test\/sms\/events\/[0-9a-f]{32}$/);
  // The token is kept sealed, and no tool gives it back.
  assert.doesNotMatch(JSON.stringify([d.rows("sms_connections"), got, await exportData(d.env, d.ava)]), new RegExp(TOKEN));
  await refused(d.call(d.ava, "set_text_setup", { countries: ["US"], confirm: true }), /calling code/, 400);
  await refused(d.call(d.ava, "set_text_setup", { monthly_cap: -1, confirm: true }), /whole number/, 400);
  assert.deepEqual((await d.call(d.ava, "set_text_setup", { countries: ["+44", "+1", "+1"], monthly_cap: 50, confirm: true })).countries, ["+1", "+44"]);
  // Connecting again keeps the address Twilio already reports to.
  assert.equal((await runTool(d.env, d.ava, "connect_twilio", { account_sid: SID, auth_token: TOKEN, sender: FROM })).replies_url, got.replies_url);
  const hosted = await desk({ ACCOUNT_URL: "https://account.test", PLATFORM: platformFake("https://account.test") }, false);
  const plan = (texts: boolean) => hosted.raw.prepare("UPDATE users SET plan_json = ?, plan_at = ? WHERE id = 'ava'").run(JSON.stringify({ name: "Any", limits: {}, upgrade_url: null, texts }), Date.now());
  plan(false);
  assert.equal((await hosted.call(hosted.ava, "get_text_setup")).in_plan, false);
  await refused(runTool(hosted.env, hosted.ava, "connect_twilio", { account_sid: SID, auth_token: TOKEN, sender: FROM }), /plan doesn't include/, 402);
  plan(true);
  assert.equal((await runTool(hosted.env, hosted.ava, "connect_twilio", { account_sid: SID, auth_token: TOKEN, sender: FROM })).connected, true);
});

test("a text reminder asks first, is a short reminder to the guest only, and says how many messages it takes", async () => {
  const d = await desk();
  assert.equal(d.flow.channel, "text");
  assert.equal(d.flow.segments, 2);
  const asked = await d.call(d.ava, "add_workflow", { channel: "text", trigger: "before_start", offset_min: 30, body: "See you soon, {guest_name}." });
  assert.match(asked.status, /ask them to confirm/);
  assert.equal(asked.add_workflow.segments, 1);
  const text = { channel: "text", trigger: "before_start", offset_min: 30, body: "Hi", confirm: true };
  await refused(d.call(d.ava, "add_workflow", { ...text, trigger: "after_end" }), /reminder to the guest before/, 400);
  await refused(d.call(d.ava, "add_workflow", { ...text, send_to: "owner" }), /reminder to the guest before/, 400);
  await refused(d.call(d.ava, "add_workflow", { ...text, body: "x".repeat(301) }), /300 characters/, 400);
  await refused(d.call(d.ava, "add_workflow", { ...text, body: "two\nlines" }), /one line/, 400);
  await refused(d.call(d.ava, "add_workflow", { ...text, body: "Hi {nmae}" }), /isn't something we can fill in/, 400);
  await refused(d.call(d.ava, "update_workflow", { id: d.flow.id, channel: "email", confirm: true }), /can't become a text|Add a new one/, 400);
  const list = await d.call(d.ava, "list_workflows");
  assert.deepEqual(list.workflows.map((w: any) => [w.channel, w.subject, w.segments]), [["text", "", 2]]);
});

test("no tick, no text, however the guest books", async () => {
  const d = await desk(), at = d.tomorrow;
  const page = async (path: string) => (await d.from(path)).text();
  assert.match(await page("/ava/coach"), /name="text_phone"[\s\S]*name="text_ok">Text me a reminder before this meeting\. Ava Lee sends it to this number\./);
  assert.doesNotMatch(await page("/ava/coach"), /name="text_ok" checked/);
  // No number and no tick, a number without the tick, and a tick the form can't have sent.
  assert.equal((await d.book(at)).status, 201);
  assert.equal((await d.book(at + HOUR, { text_phone: "+14155550123" })).status, 201);
  assert.equal((await d.book(at + 2 * HOUR, { text_phone: "+14155550123", text_ok: "true" })).status, 201);
  // A country that isn't turned on.
  assert.equal((await d.book(at + 3 * HOUR, { text_phone: "+61491570006", text_ok: true })).status, 201);
  assert.deepEqual(d.rows("text_consents"), []);
  // A number that can't be right is refused before anything is booked.
  const bad = await d.book(at + 4 * HOUR, { text_phone: "415 555 0123", text_ok: true });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /country code/);
  assert.equal(d.rows("bookings").length, 4);
  // The owner booking for someone can't say yes for them.
  await d.call(d.ava, "book", { slug: "coach", start: new Date(at + 5 * HOUR).toISOString(), name: "Hal", email: "hal@example.com", text_phone: "+14155550123", text_ok: true, confirm: true });
  assert.deepEqual(d.rows("text_consents"), []);
  // With the tick: an ordinary booking, a single-use link, and every meeting of a run.
  const one = await d.book(at - 2 * HOUR, d.yes);
  const once = await d.call(d.ava, "create_single_use_link", { event_type_id: d.et.id });
  assert.match(await page("/once/" + once.token), /name="text_ok"/);
  const two = await d.book(at - HOUR, { ...d.yes, handle: undefined, slug: undefined, once: once.token });
  assert.deepEqual([one.status, two.status], [201, 201]);
  const kept = d.rows("text_consents");
  assert.deepEqual(kept.map((c) => [c.booking_id, c.phone, c.user_id]), [[one.body.id, "+14155550123", "ava"], [two.body.id, "+14155550123", "ava"]]);
  await d.call(d.ava, "update_event_type", { id: d.et.id, repeats: { every: [1], max: 4 } });
  const run = await d.book(at + 3 * DAY, { ...d.yes, email: "run@example.com", text_phone: "+447700900123", repeat: { every_weeks: 1, starts: [0, 7, 14].map((n) => at + (3 + n) * DAY) } });
  assert.equal(run.status, 201, JSON.stringify(run.body));
  assert.equal(d.rows("text_consents").filter((c) => c.phone === "+447700900123").length, 3);
  assert.match(kept[0].wording, /^Text me a reminder before this meeting\. Ava Lee sends it to this number\. Message and data rates may apply\. Reply STOP to end them\.$/);
  assert.equal(kept[0].consent_at, START);
  // Only those two get a text.
  d.at(at + 8 * HOUR);
  await d.run();
  assert.deepEqual(d.texts.map((t) => t.to), []);
  for (const h of [-3, -2]) { d.at(at + h * HOUR + MIN); await d.run(); }
  assert.deepEqual(d.texts.map((t) => t.to), ["+14155550123", "+14155550123"]);
  assert.equal(d.rows("text_messages").length, 2);
});

test("guests aren't asked when no text reminder covers the event type, no country is on, or it's a team's", async () => {
  const d = await desk();
  const other = await d.call(d.ava, "create_event_type", { slug: "intro", title: "Intro", minutes: 30 });
  const asks = async (slug: string) => /name="text_phone"/.test(await (await d.from("/ava/" + slug)).text());
  assert.deepEqual([await asks("coach"), await asks("intro")], [true, true]);
  await d.call(d.ava, "update_workflow", { id: d.flow.id, event_type_ids: [d.et.id], confirm: true });
  assert.deepEqual([await asks("coach"), await asks("intro")], [true, false]);
  // A yes sent anyway for one that doesn't ask is not kept.
  assert.equal((await d.book(d.tomorrow, { ...d.yes, slug: "intro" })).status, 201);
  assert.deepEqual(d.rows("text_consents"), []);
  assert.equal(await offered(d.env, d.ava, { ...other, id: d.et.id, team_id: "team_1" } as any), null);
  await d.call(d.ava, "update_workflow", { id: d.flow.id, active: false });
  assert.equal(await asks("coach"), false);
  await d.call(d.ava, "update_workflow", { id: d.flow.id, active: true, confirm: true });
  await d.call(d.ava, "set_text_setup", { countries: [], confirm: true });
  assert.equal(await asks("coach"), false);
});

test("one reminder is one text, with the guest's name, the time and their private link", async () => {
  const d = await desk(), b = await d.book(d.tomorrow, d.yes);
  d.at(d.tomorrow - HOUR - MIN);
  await d.run();
  assert.deepEqual(d.texts, []);
  d.at(d.tomorrow - HOUR + MIN);
  // Two runs of the job at the same moment.
  await Promise.all([d.run(), d.run(), d.run()]);
  await d.run();
  assert.equal(d.texts.length, 1);
  const [t] = d.texts;
  assert.equal(t.to, "+14155550123");
  assert.equal(t.from, FROM);
  assert.equal(t.body, `Hi Gia, Coaching with Ava Lee is on Tuesday, June 8, 2027 at 3:00 PM. Change it at ${b.body.manage_url} Reply STOP to end texts.`);
  assert.match(t.callback!, /^https:\/\/book\.test\/sms\/events\//);
  assert.deepEqual(d.rows("text_messages").map((m) => [m.status, m.sid, m.tries]), [["sent", t.sid, 1]]);
  assert.equal((await d.call(d.ava, "list_bookings"))[0].text_reminder, "sent");
  // Twilio says it arrived. A report that isn't signed with Ava's token changes nothing.
  assert.equal((await d.says({ MessageSid: t.sid, MessageStatus: "failed", ErrorCode: "30003" }, "someone-elses-token")).status, 404);
  assert.equal(d.rows("text_messages")[0].status, "sent");
  assert.equal((await d.says({ MessageSid: t.sid, MessageStatus: "delivered" })).status, 200);
  assert.equal((await d.call(d.ava, "list_bookings"))[0].text_reminder, "delivered");
  // A late report can't undo that, and the text reminder never became an email.
  await d.says({ MessageSid: t.sid, MessageStatus: "undelivered", ErrorCode: "30003" });
  assert.equal(d.rows("text_messages")[0].status, "delivered");
  await queueWorkflows(d.env);
  assert.deepEqual(d.rows("emails").filter((m) => m.id.startsWith("wf:")), []);
  assert.equal((await d.call(d.ava, "get_text_setup")).sent_this_month, 1);
});

test("a lost answer doesn't send a second text", async () => {
  const d = await desk();
  await d.book(d.tomorrow, d.yes);
  d.at(d.tomorrow - HOUR + MIN);
  // Twilio took it, and its answer never came back.
  d.twilio.mode = "lost";
  await d.run();
  assert.equal(d.texts.length, 1);
  assert.deepEqual(d.rows("text_messages").map((m) => [m.status, m.sid]), [["unsure", null]]);
  d.twilio.mode = "ok";
  d.at(d.tomorrow - HOUR + 6 * MIN);
  await Promise.all([d.run(), d.run()]);
  assert.equal(d.texts.length, 1);
  assert.deepEqual(d.rows("text_messages").map((m) => [m.status, m.sid, m.tries]), [["sent", d.texts[0].sid, 1]]);
});

test("a text that never reached Twilio is tried again, once it's known Twilio doesn't have it", async () => {
  const d = await desk();
  await d.book(d.tomorrow, d.yes);
  d.at(d.tomorrow - HOUR + MIN);
  d.twilio.mode = "down";
  await d.run();
  assert.deepEqual([d.texts.length, d.rows("text_messages")[0].status], [0, "unsure"]);
  // Still down: nothing is sent blind, and it stays open.
  d.at(d.tomorrow - HOUR + 6 * MIN);
  await d.run();
  assert.deepEqual([d.texts.length, d.rows("text_messages")[0].status, d.rows("text_messages")[0].tries], [0, "unsure", 2]);
  d.twilio.mode = "ok";
  d.at(d.tomorrow - HOUR + 11 * MIN);
  await Promise.all([d.run(), d.run()]);
  assert.equal(d.texts.length, 1);
  assert.deepEqual(d.rows("text_messages").map((m) => [m.status, m.tries]), [["sent", 3]]);
  // Once the meeting has started, a text that's still open is let go.
  const late = await desk();
  await late.book(late.tomorrow, late.yes);
  late.at(late.tomorrow - HOUR + MIN);
  late.twilio.mode = "busy";
  await late.run();
  late.twilio.mode = "ok";
  late.at(late.tomorrow + MIN);
  await late.run();
  assert.deepEqual([late.texts.length, late.rows("text_messages")[0].status, late.rows("text_messages")[0].error], [0, "failed", "Twilio didn't answer"]);
});

test("a moved or cancelled booking sends nothing for its old time", async () => {
  const d = await desk(), moved = await d.book(d.tomorrow, d.yes), gone = await d.book(d.tomorrow + HOUR, { ...d.yes, email: "hal@example.com", text_phone: "+447700900123" });
  const token = (b: any) => b.body.manage_url.split("/").pop();
  const post = (path: string, body: object) => d.from(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await post(`/api/manage/${token(moved)}/reschedule`, { start: d.tomorrow + DAY })).status, 200);
  assert.equal((await post(`/api/manage/${token(gone)}/cancel`, {})).status, 200);
  for (const m of [-59, -30, 1, 30]) { d.at(d.tomorrow + m * MIN); await d.run(); }
  assert.deepEqual(d.texts, []);
  // The yes moves with the booking, and the text carries the new time.
  d.at(d.tomorrow + DAY - HOUR + MIN);
  await d.run();
  assert.deepEqual(d.texts.map((t) => [t.to, /Wednesday, June 9, 2027 at 3:00 PM/.test(t.body)]), [["+14155550123", true]]);
  // Moved again after its text went, it gets one for the new time and no more.
  assert.equal((await post(`/api/manage/${token(moved)}/reschedule`, { start: d.tomorrow + 2 * DAY })).status, 200);
  d.at(d.tomorrow + 2 * DAY - HOUR + MIN);
  await d.run();
  await d.run();
  assert.equal(d.texts.length, 2);
});

test("STOP works at once and holds until the guest says yes again, and a forged one is refused", async () => {
  const d = await desk();
  await d.book(d.tomorrow, d.yes);
  await d.book(d.tomorrow + DAY, d.yes);
  // Someone who isn't Twilio can't stop a guest's texts, or start them.
  assert.equal((await d.says({ From: "+14155550123", Body: "STOP" }, "not-avas-token")).status, 404);
  assert.equal((await d.from("/sms/events/" + "0".repeat(32), { method: "POST", body: "From=%2B14155550123&Body=STOP" })).status, 404);
  assert.deepEqual(d.rows("sms_stops"), []);
  const heard = await d.says({ From: "+14155550123", To: FROM, Body: " stop " });
  assert.equal(heard.status, 200);
  assert.equal(await heard.text(), "<Response/>");
  assert.deepEqual(d.rows("sms_stops").map((x) => [x.user_id, x.phone]), [["ava", "+14155550123"]]);
  d.at(d.tomorrow - HOUR + MIN);
  await d.run();
  d.at(d.tomorrow + DAY - HOUR + MIN);
  await d.run();
  assert.deepEqual(d.texts, []);
  // An ordinary reply isn't a stop.
  await d.says({ From: "+447700900123", Body: "Thanks, see you then" });
  assert.equal(d.rows("sms_stops").length, 1);
  // Saying START to Twilio, or ticking the box on a new booking, is a yes again.
  await d.says({ From: "+14155550123", Body: "anything", OptOutType: "START" });
  assert.deepEqual(d.rows("sms_stops"), []);
  await d.says({ From: "+14155550123", Body: "Unsubscribe" });
  assert.equal(d.rows("sms_stops").length, 1);
  await d.book(d.tomorrow + 2 * DAY, d.yes);
  assert.deepEqual(d.rows("sms_stops"), []);
  // A number that told Twilio itself to stop is remembered here too.
  d.twilio.mode = "stopped";
  d.at(d.tomorrow + 2 * DAY - HOUR + MIN);
  await d.run();
  assert.deepEqual(d.rows("sms_stops").map((x) => x.phone), ["+14155550123"]);
  assert.match(d.rows("text_messages").at(-1).error, /asked Twilio to stop/);
  assert.equal((await d.call(d.ava, "get_text_setup")).sent_this_month, 0);
});

test("texts keep to the day where the guest is, and one due at night goes the evening before", async () => {
  const NY = "America/New_York", at = (iso: string) => Date.parse(iso), local = (ms: number) => new Intl.DateTimeFormat("en-GB", { timeZone: NY, dateStyle: "short", timeStyle: "short" }).format(ms);
  assert.equal(politeAt(at("2027-06-08T15:00:00-04:00"), NY), at("2027-06-08T15:00:00-04:00"));
  assert.equal(politeAt(at("2027-06-08T08:00:00-04:00"), NY), at("2027-06-08T08:00:00-04:00"));
  assert.equal(local(politeAt(at("2027-06-08T07:59:00-04:00"), NY)), "07/06/2027, 20:30");
  assert.equal(local(politeAt(at("2027-06-08T21:00:00-04:00"), NY)), "08/06/2027, 20:30");
  assert.equal(local(politeAt(at("2027-06-08T23:30:00-04:00"), NY)), "08/06/2027, 20:30");
  // The night the clocks go back is an hour longer, and the night they go forward an hour shorter.
  assert.equal(local(politeAt(at("2026-11-01T06:00:00-05:00"), NY)), "31/10/2026, 20:30");
  assert.equal(local(politeAt(at("2026-11-01T01:30:00-05:00"), NY)), "31/10/2026, 20:30");
  assert.equal(local(politeAt(at("2027-03-14T06:00:00-04:00"), NY)), "13/03/2027, 20:30");
  for (const iso of ["2026-11-01T06:00:00-05:00", "2027-03-14T06:00:00-04:00", "2027-03-14T03:30:00-04:00"]) assert.ok(polite(politeAt(at(iso), NY), NY), iso);
  assert.deepEqual([polite(at("2027-06-08T07:59:00-04:00"), NY), polite(at("2027-06-08T20:59:00-04:00"), NY), polite(at("2027-06-08T21:00:00-04:00"), NY)], [false, true, false]);

  // A guest in Tokyo meets at half past 7 in their morning, 22:30 UTC. An hour before is night, so the text goes the evening before.
  // The job runs every five minutes, so these are the runs it really gets.
  // A guest who gave no time zone goes by the owner's.
  for (const own of [false, true]) {
    const d = await desk(), start = Date.UTC(2027, 5, 9, 22, 30), went: string[] = [];
    await d.book(start, { ...d.yes, timezone: "Asia/Tokyo" });
    if (own) d.raw.exec("UPDATE bookings SET guest_tz = NULL; UPDATE users SET timezone = 'Asia/Tokyo'");
    for (let t = Date.UTC(2027, 5, 9, 9); t < start; t += 5 * MIN) {
      const before = d.texts.length;
      d.at(t);
      await d.run();
      if (d.texts.length > before) went.push(new Date(t).toISOString().slice(11, 16));
    }
    // 20:30 in Tokyo.
    assert.deepEqual(went, ["11:30"], own ? "the owner's zone" : "the guest's zone");
  }
});

test("the monthly cap holds under many sends at once, stops texts and never emails, and tells the owner once", async () => {
  const d = await desk();
  await d.call(d.ava, "set_text_setup", { monthly_cap: 3, confirm: true });
  // Six hours ahead, so six meetings half an hour apart are all due at once and none has begun.
  await d.call(d.ava, "update_workflow", { id: d.flow.id, offset_min: 360, confirm: true });
  for (let i = 0; i < 6; i++) assert.equal((await d.book(d.tomorrow, { ...d.yes, email: `g${i}@example.com`, text_phone: "+1415555010" + i, start: d.tomorrow + i * 30 * MIN })).status, 201);
  d.at(d.tomorrow - 3 * HOUR);
  await Promise.all([d.run(), d.run(), d.run(), d.run()]);
  await d.run();
  assert.equal(d.texts.length, 3);
  assert.equal(d.rows("text_messages").length, 3);
  const told = d.rows("emails").filter((m) => m.id.startsWith("text_cap:"));
  assert.deepEqual(told.map((m) => m.to_addr), ["ava@example.com"]);
  assert.match(JSON.parse(told[0].mail).text, /limit of 3 texts a month[\s\S]*Emails to your guests carry on/);
  // Each guest still got their booking email.
  assert.equal(d.rows("emails").filter((m) => m.id.startsWith("booked:") && m.id.endsWith(":guest")).length, 6);
  // Raising the cap starts them again for meetings still ahead.
  await d.call(d.ava, "set_text_setup", { monthly_cap: 10, confirm: true });
  d.at(d.tomorrow - 3 * HOUR + 5 * MIN);
  await d.run();
  assert.equal(d.texts.length, 6);
  assert.equal(d.rows("emails").filter((m) => m.id.startsWith("text_cap:")).length, 1);
});

test("deleting a guest's data removes their number and their texts, and leaves other guests' alone", async () => {
  const d = await desk();
  await d.book(d.tomorrow, d.yes);
  await d.book(d.tomorrow + HOUR, { ...d.yes, email: "hal@example.com", text_phone: "+447700900123" });
  d.at(d.tomorrow - HOUR + MIN);
  await d.run();
  d.at(d.tomorrow + MIN);
  await d.run();
  await d.says({ From: "+14155550123", Body: "STOP" });
  assert.deepEqual([d.rows("text_consents").length, d.rows("text_messages").length, d.rows("sms_stops").length], [2, 2, 1]);
  const out = await exportData(d.env, d.ava) as any;
  assert.deepEqual([out.text_reminders.consents.length, out.text_reminders.messages.length, out.text_reminders.stops.length, out.text_reminders.setup.connected], [2, 2, 1, true]);
  const gone = await eraseGuest(d.env, d.ava, { email: "gia@example.com", bookings: 1 });
  assert.equal(gone.deleted, true);
  assert.deepEqual(d.rows("text_consents").map((c) => c.phone), ["+447700900123"]);
  assert.deepEqual(d.rows("text_messages").map((m) => m.to_phone), ["+447700900123"]);
  assert.deepEqual(d.rows("sms_stops"), []);
  assert.doesNotMatch(JSON.stringify([d.rows("bookings"), d.rows("text_messages"), d.rows("text_consents")]), /4155550123/);
});

test("disconnecting asks first and stops texts, and closing the account takes everything", async () => {
  const d = await desk();
  await d.book(d.tomorrow, d.yes);
  const asked = await d.call(d.ava, "disconnect_twilio");
  assert.match(asked.status, /ask them to confirm/);
  assert.equal(d.rows("sms_connections").length, 1);
  assert.deepEqual(await d.call(d.ava, "disconnect_twilio", { confirm: true }), { connected: false });
  assert.doesNotMatch(await (await d.from("/ava/coach")).text(), /name="text_phone"/);
  d.at(d.tomorrow - HOUR + MIN);
  await d.run();
  assert.deepEqual(d.texts, []);
  assert.equal((await d.call(d.ava, "list_workflows")).workflows.length, 1);
  await runTool(d.env, d.ava, "connect_twilio", { account_sid: SID, auth_token: TOKEN, sender: FROM });
  await d.says({ From: "+14155550123", Body: "STOP" });
  await deleteAccount(d.env, d.ava);
  for (const t of ["sms_connections", "text_consents", "text_messages", "sms_stops"]) assert.deepEqual(d.rows(t), [], t);
});

/** Ava with 210 meetings that all start before Bob's one, whose 24 hour reminder is due. */
async function crowd(ava: { offset_min: number; cap?: number; countries?: string[]; first: number; apart: number }) {
  const d = await desk({}, false), now = START + 2 * HOUR;
  const bob = d.owner("bob");
  for (const [u, offset, cap, countries] of [[d.ava, ava.offset_min, ava.cap ?? 200, ava.countries ?? ["+1"]], [bob, 1440, 200, ["+1"]]] as const) {
    await runTool(d.env, u, "connect_twilio", { account_sid: SID, auth_token: TOKEN, sender: FROM });
    await d.call(u, "set_text_setup", { countries, monthly_cap: cap, confirm: true });
    await d.call(u, "add_workflow", { channel: "text", trigger: "before_start", offset_min: offset, body: "For {owner_name}: {event}", confirm: true });
  }
  d.raw.exec("UPDATE workflows SET since = 0");
  const meetings = (user: string, title: string, starts: number[]) => {
    d.insert("event_types", { id: "et_" + user, user_id: user, slug: "t-" + user, title, minutes: 30 });
    starts.forEach((start, i) => {
      d.insert("bookings", { id: user + i, event_type_id: "et_" + user, user_id: user, start_utc: start, end_utc: start + 30 * MIN, guest_name: "Gia", guest_email: "gia@example.com", status: "confirmed", created_at: 0, scheduled_at: 0, origin: "https://book.test", manage_hash: user + i });
      d.insert("text_consents", { booking_id: user + i, user_id: user, phone: "+14155550123", consent_at: 0, wording: "yes" });
    });
  };
  meetings("ava", "Crowd", Array.from({ length: 210 }, (_, i) => now + ava.first + i * ava.apart));
  meetings("bob", "Alone", [now + 23 * HOUR]);
  d.at(now);
  await d.run();
  return d.texts.filter((t) => t.body.includes("Alone")).length;
}

test("another owner's texts that aren't due yet don't hold back one that is", async () => {
  assert.equal(await crowd({ offset_min: 60, first: 65 * MIN, apart: 3 * MIN }), 1);
});

test("another owner's texts that can't go don't hold back one that can: a full month, or a country that's off", async () => {
  assert.equal(await crowd({ offset_min: 1440, cap: 1, first: HOUR, apart: MIN }), 1);
  assert.equal(await crowd({ offset_min: 1440, countries: ["+44"], first: HOUR, apart: MIN }), 1);
});

test("a text moved off the night goes in the evening, though 200 that aren't due come before it", async () => {
  const d = await desk(), at = Date.UTC(2027, 5, 7, 20, 59);
  d.raw.exec("UPDATE workflows SET since = 0, offset_min = 120");
  const add = (id: string, start: number, tz: string) => {
    d.insert("bookings", { id, event_type_id: d.et.id, user_id: "ava", start_utc: start, end_utc: start + 30 * MIN, guest_name: "Gia", guest_email: "gia@example.com", guest_tz: tz, status: "confirmed", created_at: 0, scheduled_at: 0, origin: "https://book.test", manage_hash: id });
    d.insert("text_consents", { booking_id: id, user_id: "ava", phone: "+14155550123", consent_at: 0, wording: "yes" });
  };
  // Not due for a while, and sooner than the one below, whose two hours before falls in the night.
  for (let i = 0; i < 210; i++) add("later" + i, at + 3 * HOUR + i * MIN, "Asia/Tokyo");
  add("night", at + 9 * HOUR, "UTC");
  d.at(at);
  await d.run();
  assert.equal(d.texts.length, 1);
});

test("a number that told the provider to stop gets no more texts, however we hear it", async () => {
  const d = await desk();
  await d.book(d.tomorrow, d.yes);
  d.at(d.tomorrow - HOUR + MIN);
  await d.run();
  // The delivery report says the number is unsubscribed (21610).
  assert.equal((await d.says({ MessageSid: d.texts[0]!.sid, MessageStatus: "undelivered", ErrorCode: "21610" })).status, 200);
  assert.deepEqual(d.rows("sms_stops").map((x) => x.phone), ["+14155550123"]);
});

test("STOP sent while a text waits to be tried again stops that try", async () => {
  const d = await desk();
  await d.book(d.tomorrow, d.yes);
  d.twilio.mode = "down";
  d.at(d.tomorrow - HOUR);
  await d.run();
  assert.equal(d.rows("text_messages")[0].status, "unsure");
  await d.says({ From: "+14155550123", Body: "STOP" });
  d.twilio.mode = "ok";
  d.at(d.tomorrow - HOUR + 5 * MIN);
  await d.run();
  assert.equal(d.texts.length, 0);
});
