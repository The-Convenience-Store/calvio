import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { DAY, HOUR, setup } from "../test/owner.fake.ts";
import { seal } from "./google.ts";

const D = "https://dav.test", realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const flat = (file: string) => file.replace(/\r\n[ \t]/g, "");

/** An owner on an Apple-style calendar, an event for one guest that Gustavo books, then room for more. */
async function shared(location?: object) {
  const w = setup({ TOKEN_KEY: "11".repeat(32) });
  const files = new Map<string, string>(), puts: { match: string | null }[] = [], stale = { times: 0 }, before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== D) return before(input, init);
    const method = init?.method ?? "GET";
    if (method === "PUT" && stale.times) { stale.times--; return new Response("", { status: 412 }); }
    if (method === "PUT") { puts.push({ match: new Headers(init!.headers).get("if-match") }); files.set(url.pathname, String(init!.body)); return new Response(null, { status: 201 }); }
    if (method === "GET") return files.has(url.pathname) ? new Response(files.get(url.pathname), { headers: { etag: '"v1"' } }) : new Response("", { status: 404 });
    if (method === "DELETE") { files.delete(url.pathname); return new Response(null, { status: 204 }); }
    return new Response('<d:multistatus xmlns:d="DAV:"/>', { status: 207 });
  }) as typeof fetch;
  const u = w.owner("ava");
  w.insert("caldav_connections", { user_id: "ava", server_url: D, username: "ava", password_enc: await seal(w.env, "p"), calendars: JSON.stringify([{ url: D + "/cal/", name: "Home" }]), write_url: D + "/cal/", busy_urls: "[]", created_at: 0 });
  const start = new Date(Math.floor(Date.now() / DAY) * DAY + 3 * DAY + 10 * HOUR).toISOString();
  const et = await w.call(u, "create_event_type", { slug: "talk", title: "Talk", description: "About the talk", minutes: 60, questions: [{ label: "Topic", kind: "short", required: false }], ...(location ? { location, confirm: true } : {}) });
  const book = async (name: string, more: object = {}) => {
    const res = await w.req("/api/book", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "10.0.0." + name.length },
      body: JSON.stringify({ handle: "ava", slug: "talk", start, name, email: name.toLowerCase() + "@example.com", timezone: "UTC", ...more }) });
    assert.equal(res.status, 201, await res.clone().text());
  };
  const [{ id: asked }] = JSON.parse((w.raw.prepare("SELECT questions FROM event_types").get() as { questions: string }).questions);
  await book("Gustavo", { answers: { [asked]: "a private reason, long enough that the calendar file has to fold the line it sits on" }, ...(location ? { phone: "+1 555 0100" } : {}) });
  assert.equal(files.size, 1);
  const [path] = [...files.keys()], file = () => flat(files.get(path)!);
  assert.match(file(), /Gustavo.*private reason/s);
  // What a calendar app adds: its own alarm, with a description that isn't ours.
  files.set(path, files.get(path)!.replace("END:VEVENT", "BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Reminder\r\nTRIGGER:-PT10M\r\nEND:VALARM\r\nX-ALT-DESC;FMTTYPE=text/html:<p>Gustavo wrote a private reason</p>\r\nX-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-TITLE=+1 555 0100:geo:0,0\r\nEND:VEVENT"));
  const made = files.get(path)!;
  await w.call(u, "update_event_type", { id: et.id, seats: 3 });
  return { ...w, u, book, file, puts, stale, et, asMade: () => files.set(path, made) };
}
const clean = (file: string) => {
  assert.doesNotMatch(file, /Gustavo|private reason|555 0100|^ATTENDEE/im);
  assert.match(file, /\r\nSUMMARY:Talk\r\n/);
  assert.match(file, /\r\nDESCRIPTION:About the talk\r\n/);
  assert.match(file, /BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Reminder\r\nTRIGGER:-PT10M\r\nEND:VALARM/);
};

for (const [what, location] of [["video call", undefined], ["phone call the owner makes", { kind: "phone", caller: "owner" }]] as const) {
  test(`apple: a second guest joining a ${what} made for one leaves nothing of the first in it`, async () => {
    const w = await shared(location);
    await w.book("Dana", location ? { phone: "+1 555 0199" } : {});
    clean(w.file());
    assert.equal(w.puts.at(-1)!.match, '"v1"');
  });

  test(`apple: erasing the first guest of a ${what} made for one takes their words out`, async () => {
    const w = await shared(location);
    await w.book("Dana", location ? { phone: "+1 555 0199" } : {});
    await w.call(w.u, "delete_guest_data", { email: "gustavo@example.com", bookings: 1, confirm: true });
    clean(w.file());
  });
}

test("apple: an entry changed between the read and the write is read once more", async () => {
  const w = await shared();
  w.stale.times = 1;
  await w.book("Dana");
  clean(w.file());
});

test("apple: erasing the first guest after the event went back to one place still rewrites the entry", async () => {
  const w = await shared();
  await w.book("Dana");
  // An entry joined before shared words were written still says what it was made with.
  w.asMade();
  await w.call(w.u, "update_event_type", { id: w.et.id, seats: 1 });
  await w.call(w.u, "delete_guest_data", { email: "gustavo@example.com", bookings: 1, confirm: true });
  clean(w.file());
});
