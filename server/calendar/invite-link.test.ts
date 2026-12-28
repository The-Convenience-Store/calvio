import { test } from "node:test";
import assert from "node:assert/strict";
import { googleAccount, seal } from "./google.ts";
import { outlookAccount } from "./outlook.ts";
import { manageToken } from "../mail/email.ts";
import { sharedText } from "../bookings/booking.ts";
import { MAX_ANSWER } from "../events/questions.ts";
import { setup } from "../test/owner.fake.ts";

const env = { TOKEN_KEY: "01".repeat(32), LINK_KEY: "made-up-link-key", APP_URL: "https://book.example.com" } as never;
const user = { id: "u1", name: "Host" } as never;
const type = (more: object = {}) => ({ title: "Call", seats: 1, description: "About the call", ...more }) as never;
const meeting = (more: object = {}) => ({ id: "bk_1", start_utc: Date.UTC(2027, 0, 12, 10), end_utc: Date.UTC(2027, 0, 12, 10, 30), guest_name: "Guest", guest_email: "guest@example.com", answers: [], ...more }) as never;

async function sent(provider: "google" | "outlook", run: (a: ReturnType<typeof googleAccount>) => Promise<unknown>, has = "") {
  const row = { access_token_enc: await seal(env, "t"), access_expires: Date.now() + 3_600_000 } as never;
  const bodies: any[] = [], real = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    if (init.method === "POST" || init.method === "PATCH") { bodies.push(JSON.parse(String(init.body))); return Response.json({ id: "ev1" }); }
    return Response.json(provider === "google" ? { description: has } : { body: { contentType: "html", content: has } });
  }) as typeof fetch;
  try { await run(provider === "google" ? googleAccount(env, row) : outlookAccount(env, row) as never); } finally { globalThis.fetch = real; }
  const b = bodies.at(-1);
  return { body: b, text: String(provider === "google" ? b.description ?? "" : b.body?.content ?? "") };
}
const made = async (p: "google" | "outlook", et = type(), b = meeting()) => (await sent(p, (a) => a.createEvent(user, et, b, "cal"))).text;
const url = async () => "https://book.example.com/manage/" + await manageToken("made-up-link-key", "bk_1");

for (const p of ["google", "outlook"] as const) {
  test(`${p}: one guest's invitation ends with their link, in their language`, async () => {
    assert.equal((await made(p)).split("\n").at(-1), "Move or cancel at " + await url());
    const de = (await made(p, type(), meeting({ guest_lang: "de" }))).split("\n").at(-1)!;
    assert.ok(de.includes(await url()) && !de.startsWith("Move or cancel"), "German");
  });

  test(`${p}: a guest who can't move gets the cancel words`, async () => {
    assert.equal((await made(p, type({ requires_approval: 1 }))).split("\n").at(-1), "Cancel at " + await url());
    assert.equal((await made(p, type(), meeting({ moves_left: 0 }))).split("\n").at(-1), "Cancel at " + await url());
  });

  test(`${p}: no link where someone else reads the entry`, async () => {
    for (const [et, b] of [[type({ seats: 4 }), meeting()], [type(), meeting({ poll_id: "p1" })], [type(), meeting({ mates: [{ name: "Co", email: "co@example.com" }] })]])
      assert.ok(!(await made(p, et, b)).includes("/manage/"));
  });

}

test("outlook with Teams: the join block stays, the subject is written fresh and the first guest's link is broken", async () => {
  const had = "<p>About the call</p><p>Move or cancel at " + await url() + "</p><div>TEAMS JOIN BLOCK</div>";
  const { body, text } = await sent("outlook", (a) => (a.setGuests as any)(user, "outlook:ev1", [{ name: "Two", email: "two@example.com" }], false, false, { title: "Call", notes: "About the call", teams: true }), had);
  assert.equal(body.subject, "Call");
  assert.ok(text.includes("TEAMS JOIN BLOCK") && !text.includes(await url()), text);
});

test("outlook with Teams: an event for several from the start never writes the first guest's words", async () => {
  const first = meeting({ location: { kind: "teams" }, answers: [{ question: "Topic", answer: "a private reason" }] });
  const { body } = await sent("outlook", (a) => a.createEvent(user, type({ seats: 3 }), first, "cal"));
  assert.doesNotMatch(JSON.stringify([body.subject, body.body]), /Guest|private reason|\/manage\//);
});

for (const p of ["google", "outlook"] as const) {
  test(`${p}: a move with no moves left takes the move words out, in the guest's language, and only then`, async () => {
    const link = await url(), move = (a: any, ...more: unknown[]) => a.moveEvent(user, p === "google" ? "ev1" : "outlook:ev1", 0, 1, ...more);
    // Outlook gives the body back as HTML, the address wrapped in a link.
    const address = p === "google" ? link : `<a href="${link}">${link}</a>`;
    const de = (await made(p, type(), meeting({ guest_lang: "de" }))).split("\n").at(-1)!.replace(link, address);
    for (const [lang, had, want] of [[null, "Move or cancel at " + address, "Cancel at " + address], ["de", de, "Absagen unter " + address]]) {
      const { text } = await sent(p, (a) => move(a, meeting({ moves_left: 0, guest_lang: lang })), "About the call\n" + had);
      assert.equal(text, "About the call\n" + want);
    }
    const { body } = await sent(p, (a) => move(a), "Move or cancel at " + address);
    assert.ok(!("description" in body) && !("body" in body), "other moves leave the words alone");
  });
}

const JOIN = '<div class="me-email-text">________________________________________________________________________________<br>\r\n<a href="https://teams.example/join/1">Join the meeting now</a><br>Meeting ID: 123&nbsp;456<br></div></body></html>';
const answers = [{ question: "What is it about?", answer: "A private reason,\nover two lines & <more>" }];
const teamsShare = (first: object = { answers, lang: null }) => ({ title: "Call", notes: "About the call", teams: true, first });
const share = (had: string, shared: object = teamsShare()) =>
  sent("outlook", (a) => (a.setGuests as any)(user, "outlook:ev1", [{ name: "Two", email: "two@example.com" }], false, false, shared), had);
const html = (link: string, more = "") => `<html><body><div class="PlainText">Microsoft Teams<br>\r\n<br>\r\nAbout the call<br>\r\n<br>\r\nWhat is it about?<br>\r\nA private reason,<br>\r\nover two lines &amp; &lt;more&gt;<br>\r\n<br>\r\n${link}<br>\r\n${more}Bring your notes.<br></div>\r\n` + JOIN;

test("outlook with Teams: the first guest's answers and the whole link line go, and everything else is byte for byte", async () => {
  const link = await url(), had = html(`Move or cancel at <a href="${link}">${link}</a>`);
  const want = had.replace("What is it about?<br>\r\nA private reason,<br>\r\nover two lines &amp; &lt;more&gt;", "").replace(`Move or cancel at <a href="${link}">${link}</a>`, "");
  const { text } = await share(had);
  assert.equal(text, want);
  assert.equal(text.slice(text.indexOf('<div class="me-')), JOIN);
});

test("outlook with Teams: the same in a plain body and in the guest's language", async () => {
  const link = await url(), de = (await made("outlook", type(), meeting({ guest_lang: "de" }))).split("\n").at(-1)!;
  const { text } = await share("About the call\n\nWhat is it about?\nA private reason,\nover two lines & <more>\n\n" + de, teamsShare({ answers, lang: "de" }));
  assert.ok(de.includes(link));
  assert.equal(text, "About the call\n\n\n\n");
});

test("outlook with Teams: what can't be found for sure stays, is logged without its words, and the link still dies", async (t) => {
  const link = await url(), logged: unknown[][] = [];
  t.mock.method(console, "error", (...a: unknown[]) => logged.push(a));
  // The host changed the answer and wrote beside the link.
  const had = html(`Move or cancel at ${link} (ask me first)`).replace("A private reason", "An edited reason");
  const { text } = await share(had);
  assert.equal(text, had.replace(link, link.slice(0, link.lastIndexOf("/") + 1)));
  assert.equal(logged.length, 1);
  assert.doesNotMatch(JSON.stringify(logged), /reason|What is|manage/);
});

test("outlook with Teams: a body with nothing of one guest's isn't written at all", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const { body } = await share("<p>About the call</p>" + JOIN);
  assert.ok(!("body" in body) && body.subject === "Call");
  assert.equal(logged.mock.callCount(), 0);
});

test("a Teams entry's shared words come with what its first guest answered", async () => {
  const s = setup(), ava = s.owner("ava");
  await s.call(ava, "create_event_type", { confirm: true, slug: "g", title: "Group", minutes: 30, seats: 3 });
  const id = (s.raw.prepare("SELECT id FROM event_types").get() as { id: string }).id;
  const add = s.raw.prepare("INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, answers, manage_hash, status, created_at, guest_lang, calendar_event_id) VALUES (?, ?, 'ava', 0, 1, 'G', 'g@example.com', ?, ?, ?, ?, ?, 'outlook:ev1')");
  add.run("b2", id, "[]", "h2", "confirmed", 2, null);
  add.run("b1", id, JSON.stringify(answers), "h1", "cancelled", 1, "de");
  const words = await sharedText(s.env.DB, ava, "outlook:ev1", id, '{"kind":"teams"}');
  assert.deepEqual((words as any).first, { answers, lang: "de" });
});

test("outlook with Teams: the longest answer a guest can write is looked for quickly, found or not", async (t) => {
  t.mock.method(console, "error", () => {});
  const fill = (part: string) => "x" + part.repeat(Math.floor((MAX_ANSWER.long - 2) / part.length)) + "y";
  const asHtml = (a: string) => a.replaceAll("\u00a0", "&nbsp;").replaceAll("\n", "<br>\r\n");
  await share("warm up");
  for (const [name, part] of [["blank lines", "\n"], ["spaces", " "], ["no-break spaces", "\u00a0"], ["blank and spaced lines", " \n\u00a0"], ["short lines", "\nx"], ["short words", " x"]] as const) {
    const answer = fill(part), answered = teamsShare({ answers: [{ question: "Q", answer }], lang: null });
    for (const written of [(a: string) => a, asHtml]) {
      // The last letter changed, as by the host: everything before it matches, then it isn't there.
      for (const had of [written("About\n\nQ\n" + answer + "\n\nBye"), written("About\n\nQ\n" + answer.slice(0, -1) + "z\n\nBye")]) {
        const from = performance.now();
        await share(had, answered);
        const took = performance.now() - from;
        // Generous: the point is minutes against milliseconds, on a machine that may be busy.
        assert.ok(took < 1000, `${name}: ${Math.round(took)} ms`);
      }
    }
  }
});
