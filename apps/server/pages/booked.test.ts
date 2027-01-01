import { readFileSync } from "node:fs";
// What the booked page is told: the card's lines, and calendar links only when no invite goes out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, HOUR, setup } from "../test/owner.fake.ts";

const start = new Date(Math.floor(Date.now() / DAY) * DAY + 3 * DAY + 10 * HOUR);
const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");

async function book(type: Record<string, unknown> = {}, body: Record<string, unknown> = {}, env: Record<string, string> = {}) {
  // The fake server sends email unless told not to.
  const w = setup({ EMAIL_FROM: "", ...env }), u = w.owner("ava");
  await w.call(u, "create_event_type", { slug: "intro", title: "Intro call", minutes: 30, confirm: true, ...type });
  const res = await w.req("/api/book", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "10.0.0.1" },
    body: JSON.stringify({ handle: "ava", slug: "intro", start: start.toISOString(), name: "Leonora Quist", email: "leo@example.com", timezone: "UTC", ...body }) });
  const reply = await res.json() as any;
  assert.equal(res.status, 201, JSON.stringify(reply));
  return { ...w, reply };
}
const file = (add: { file: string }) => decodeURIComponent(add.file.slice(add.file.indexOf(",") + 1));
const PLACE = { location: { kind: "in_person", address: "12 Sample Street" } };

test("with no invite going out, the reply has a link for each calendar and a file", async () => {
  const { reply } = await book(PLACE, { answers: {} });
  assert.equal(reply.invited, false);
  const google = new URL(reply.add.google), outlook = new URL(reply.add.outlook);
  assert.equal(google.origin, "https://calendar.google.com");
  assert.equal(google.searchParams.get("text"), "Intro call with Ava Lee");
  assert.equal(google.searchParams.get("dates"), `${stamp(start.getTime())}/${stamp(start.getTime() + 30 * 60_000)}`);
  assert.equal(google.searchParams.get("location"), "12 Sample Street");
  assert.equal(outlook.origin, "https://outlook.live.com");
  assert.equal(outlook.searchParams.get("subject"), "Intro call with Ava Lee");
  assert.equal(outlook.searchParams.get("startdt"), start.toISOString());
  assert.equal(outlook.searchParams.get("location"), "12 Sample Street");
  assert.ok(reply.add.file.startsWith("data:text/calendar"));
  const ics = file(reply.add);
  for (const line of ["BEGIN:VEVENT", "SUMMARY:Intro call with Ava Lee", "LOCATION:12 Sample Street", "DTSTART:" + stamp(start.getTime())]) assert.ok(ics.includes(line), line);
  // Outlook may show a plus as a plus, so spaces are %20 in both links.
  for (const address of [reply.add.google, reply.add.outlook]) assert.ok(address.includes("Intro%20call") && !address.includes("+"), address);
  assert.deepEqual(reply.card, { place: "12 Sample Street", online: false, zone: "UTC" });
});

test("nothing about the guest is in the links or the file", async () => {
  const { reply } = await book({ questions: [{ id: "q", label: "Why", kind: "short", required: false }] }, { answers: { q: "a private reason" } });
  const all = decodeURIComponent(reply.add.google + reply.add.outlook + reply.add.file).replaceAll("+", " ");
  for (const secret of ["Leonora", "Quist", "leo@example.com", "private reason", "ATTENDEE", "ORGANIZER", "/manage/"]) assert.ok(!all.includes(secret), secret);
});

test("a number the guest gave to be called on stays out of the links", async () => {
  const { reply } = await book({ location: { kind: "phone", caller: "owner" } }, { phone: "+15550001234" });
  assert.ok(!decodeURIComponent(reply.add.google + reply.add.outlook + reply.add.file).includes("15550001234"));
  assert.match(reply.card.place, /Ava Lee will call you on \+15550001234/);
});

test("a request has no calendar links", async () => {
  const { reply } = await book({ requires_approval: true });
  assert.equal(reply.pending, true);
  assert.equal(reply.add, undefined);
});

test("where an invite goes out there are no calendar links", async () => {
  const { reply } = await book({}, {}, { EMAIL_FROM: "a@example.com", RESEND_API_KEY: "k" });
  assert.equal(reply.invited, true);
  assert.equal(reply.add, undefined);
});

test("the booked page has the card, a Join button's words and the calendar row", async () => {
  const { req } = await book();
  const page = await (await req("/ava/intro")).text();
  for (const part of ['id="doneWhat"', 'id="doneFacts"', 'id="doneAdd"', "Add to your calendar", "Calendar file", 'say("Join")']) assert.ok(page.includes(part), part);
  assert.ok(!page.includes("Open meeting link"));
});

test("the page that moves a phone call knows it isn't a video call", async () => {
  const w = await book({ location: { kind: "phone", caller: "guest", number: "+15550009999" } });
  const page = await (await w.req(new URL(w.reply.manage_url, "http://x").pathname + "/reschedule")).text();
  assert.match(page, /"inPerson":false,"online":false/);
});

test("the page that moves an in-person meeting has the address, as the booked page does", async () => {
  const w = await book(PLACE);
  const page = await (await w.req(new URL(w.reply.manage_url, "http://x").pathname + "/reschedule")).text();
  assert.match(page, /"place":"12 Sample Street"/);
});

test("the calendar buttons show only a logo, and keep their name for a screen reader and a pointer", () => {
  const page = readFileSync(new URL("./book.ts", import.meta.url), "utf8");
  for (const [id, name] of [["addGoogle", "Google"], ["addOutlook", "Outlook"], ["addFile", '${say("Calendar file")}']]) {
    const [, attrs, inside] = page.match(new RegExp(`<a class="btn" id="${id}"([^>]*)>(.*?)</a>`, "s"))!;
    assert.ok(attrs.includes(`aria-label="${name}"`) && attrs.includes(`title="${name}"`), id);
    assert.match(inside, /^<svg width="24" height="24"[^>]*aria-hidden="true"[^>]*>(?:(?!<\/svg>).)*<\/svg>$/s, id);
    assert.ok(!/href=|url\(|<image|<use/.test(inside), id + " asks nobody for anything");
  }
  // 3 to 1 on every button colour, the two extreme host colours included.
  const [, day, night] = page.match(/#addOutlook path \{ fill: light-dark\((#\w{6}), (#\w{6})\); \}/)!;
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lum = (c: number[]) => c.map((v) => v / 255 <= 0.04045 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  for (const [logo, flat, card] of [[day, ["#f4eee3", "#efe7d8"], "#fbf8f2"], [night, ["#1c1c1e", "#2d2d32"], "#26262a"]] as const) {
    const soft = ["#000000", "#ffffff"].map((host) => rgb(card).map((v, i) => v * 0.87 + rgb(host)[i] * 0.13));
    for (const behind of [...flat.map(rgb), rgb(card), ...soft]) {
      const [hi, lo] = [lum(rgb(logo)), lum(behind)].sort((a, b) => b - a);
      assert.ok((hi + 0.05) / (lo + 0.05) >= 3, logo + " on " + behind);
    }
  }
});
