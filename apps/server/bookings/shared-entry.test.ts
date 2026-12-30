import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { DAY, HOUR, setup } from "../test/owner.fake.ts";
import { seal } from "../calendar/google.ts";

const P = "https://cal.test", realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

/** An owner on one calendar, an event that Gustavo books first. Made for one guest, it takes more afterwards. */
async function shared(kind: "google" | "outlook", location?: object, seats = 1) {
  const w = setup({ TOKEN_KEY: "11".repeat(32), GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gs", GOOGLE_TOKEN_URL: P + "/token", GOOGLE_API_URL: P,
    MICROSOFT_CLIENT_ID: "mid", MICROSOFT_CLIENT_SECRET: "ms", MICROSOFT_TOKEN_URL: P + "/token", MICROSOFT_API_URL: P });
  const sent: { method: string; body: any }[] = [], before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== P) return before(input, init);
    if (url.pathname === "/token") return Response.json({ access_token: "a", expires_in: 3600 });
    if (url.pathname.endsWith("/freeBusy")) return Response.json({ calendars: { primary: { busy: [] } } });
    sent.push({ method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    return Response.json({ id: "ev1" });
  }) as typeof fetch;
  const u = w.owner("ava");
  w.insert(kind === "google" ? "calendar_connections" : "outlook_connections",
    { user_id: "ava", account_email: "ava@example.com", refresh_token_enc: await seal(w.env, "r"), access_expires: 0, created_at: 0, ...(kind === "outlook" ? { write_id: "cal" } : {}) });
  const start = new Date(Math.floor(Date.now() / DAY) * DAY + 3 * DAY + 10 * HOUR).toISOString();
  const et = await w.call(u, "create_event_type", { slug: "talk", title: "Talk", description: "About the talk", minutes: 60, seats, questions: [{ id: "q", label: "Topic", kind: "short", required: false }], ...(location ? { location, confirm: true } : {}) });
  assert.ok(et.id, JSON.stringify(et));
  const book = async (name: string, more: object = {}) => {
    const res = await w.req("/api/book", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "10.0.0." + name.length },
      body: JSON.stringify({ handle: "ava", slug: "talk", start, name, email: name.toLowerCase() + "@example.com", timezone: "UTC", ...more }) });
    assert.equal(res.status, 201, await res.clone().text());
  };
  const [{ id: asked }] = JSON.parse((w.raw.prepare("SELECT questions FROM event_types").get() as { questions: string }).questions);
  await book("Gustavo", { answers: { [asked]: "a private reason" }, ...(location ? { phone: "+1 555 0100" } : {}) });
  assert.match(JSON.stringify(sent), /Gustavo/);
  // Stored, or every check for it below would pass on nothing.
  assert.match(JSON.stringify(w.raw.prepare("SELECT answers FROM bookings").all()), /private reason/);
  if (seats === 1) await w.call(u, "update_event_type", { id: et.id, seats: 3 });
  return { ...w, u, sent, book, et };
}

/** What the entry says after the last write of each field. */
function entry(sent: { body: any }[]) {
  const last = (...keys: string[]) => sent.map((s) => keys.map((k) => s.body?.[k]).find((v) => v !== undefined)).filter((v) => v !== undefined).at(-1);
  return JSON.stringify([last("summary", "subject"), last("description", "body"), last("location")]);
}
const clean = (text: string) => {
  assert.doesNotMatch(text, /Gustavo|private reason|\/manage\/|555 0100/);
  assert.match(text, /Talk.*About the talk/);
};

for (const kind of ["google", "outlook"] as const) {
  test(`${kind}: a second guest joining an entry made for one leaves nothing of the first in it`, async () => {
    const w = await shared(kind);
    await w.book("Dana");
    clean(entry(w.sent));
    assert.equal(w.sent.filter((s) => s.method === "GET").length, 0);
  });

  test(`${kind}: erasing the first guest takes their words out of the entry`, async () => {
    const w = await shared(kind);
    await w.book("Dana");
    const from = w.sent.length, first = w.sent.slice(0, 1);
    await w.call(w.u, "delete_guest_data", { email: "gustavo@example.com", bookings: 1, confirm: true });
    assert.ok(w.sent.length > from);
    // As the entry was first made, then everything the erasing wrote.
    clean(entry([...first, ...w.sent.slice(from)]));
  });

  test(`${kind}: erasing the first guest after the event went back to one place still rewrites the entry`, async () => {
    const w = await shared(kind);
    await w.book("Dana");
    await w.call(w.u, "update_event_type", { id: w.et.id, seats: 1 });
    const from = w.sent.length, first = w.sent.slice(0, 1);
    await w.call(w.u, "delete_guest_data", { email: "gustavo@example.com", bookings: 1, confirm: true });
    // An entry joined before shared words were written still says what it was made with.
    clean(entry([...first, ...w.sent.slice(from)]));
  });

  test(`${kind}: the first guest's phone number leaves the entry's place too`, async () => {
    const w = await shared(kind, { kind: "phone", caller: "owner" });
    await w.book("Dana", { phone: "+1 555 0199" });
    clean(entry(w.sent));
  });

  for (const [what, location] of [["video call", undefined], ["phone call the owner makes", { kind: "phone", caller: "owner" }]] as const) {
    test(`${kind}: a ${what} for several from the start never writes the first guest's words`, async () => {
      const w = await shared(kind, location, 3);
      await w.book("Dana", location ? { phone: "+1 555 0199" } : {});
      // Every write, the first one too. The guest list names them: that is what invites them.
      for (const { body } of w.sent) assert.doesNotMatch(JSON.stringify({ ...body, attendees: undefined, transactionId: undefined }), /Gustavo|private reason|\/manage\/|555 0100/);
    });
  }
}
