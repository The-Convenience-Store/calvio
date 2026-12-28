import { test } from "node:test";
import assert from "node:assert/strict";
import { googleAccount, seal } from "./google.ts";
import { outlookAccount } from "./outlook.ts";
import { manageToken } from "../mail/email.ts";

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
