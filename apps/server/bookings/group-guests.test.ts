// A group's host can stop guests seeing each other. We only ever send "hide", and a time booked while hidden stays hidden.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { DAY, HOUR, setup } from "../test/owner.fake.ts";
import { retryCalendar } from "./booking.ts";
import { ownerCalendar } from "../calendar/calendar.ts";
import { seal } from "../calendar/google.ts";
import { outlookAccount } from "../calendar/outlook.ts";

const G = "https://g.test", realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

/** An owner on Google, with what was sent to the calendar kept. `down` fails every write. */
async function world() {
  const w = setup({ TOKEN_KEY: "11".repeat(32), GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gs", GOOGLE_TOKEN_URL: G + "/token", GOOGLE_API_URL: G });
  const sent: { method: string; body: any }[] = [], state = { down: false };
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== G) return before(input, init);
    if (url.pathname === "/token") return Response.json({ access_token: "a", expires_in: 3600 });
    if (url.pathname === "/calendar/v3/freeBusy") return Response.json({ calendars: { primary: { busy: [] } } });
    if (state.down) return new Response("no", { status: 500 });
    sent.push({ method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    return Response.json({ id: "ev1" });
  }) as typeof fetch;
  const u = w.owner("ava");
  w.insert("calendar_connections", { user_id: "ava", account_email: "ava@example.com", refresh_token_enc: await seal(w.env, "r"), access_expires: 0, created_at: 0 });
  const start = new Date(Math.floor(Date.now() / DAY) * DAY + 3 * DAY + 10 * HOUR).toISOString();
  const type = (hide: boolean) => w.call(u, "create_event_type", { slug: "group", title: "Group", minutes: 60, seats: 3, hide_guests: hide });
  const hide = async (id: string, on: boolean) => w.call(u, "update_event_type", { id, hide_guests: on });
  const book = async (name: string) => {
    const res = await w.req("/api/book", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "10.0.0." + name.length },
      body: JSON.stringify({ handle: "ava", slug: "group", start, name, email: name.toLowerCase() + "@example.com", timezone: "UTC" }) });
    assert.equal(res.status, 201, await res.clone().text());
    return ((await res.json()) as any).id as string;
  };
  const retry = () => retryCalendar(w.env.DB, ownerCalendar(w.env), Date.now() + DAY);
  /** What each request with a guest list said about hiding it. */
  const said = () => sent.filter((s) => s.body?.attendees).map((s) => s.body.guestsCanSeeOtherGuests);
  return { ...w, u, start, type, hide, book, retry, sent, said, state };
}
const cancel = (w: Awaited<ReturnType<typeof world>>, id: string) => w.call(w.u, "cancel_booking", { id, confirm: true });

test("a time booked while hidden stays hidden when its retry runs after the host switched back", async () => {
  const w = await world(), et = await w.type(true);
  w.state.down = true;
  await w.book("Cy");
  await w.hide(et.id, false);
  w.state.down = false;
  await w.retry();
  assert.deepEqual(w.said(), [false]);
});

test("a second guest who joins after the switch, before the retry, gets it hidden too", async () => {
  const w = await world(), et = await w.type(true);
  w.state.down = true;
  await w.book("Cy");
  await w.hide(et.id, false);
  w.state.down = false;
  await w.book("Dana");
  await w.retry();
  assert.ok(w.said().length >= 2, "made by the join, then the first guest added");
  assert.deepEqual([...new Set(w.said())], [false]);
});

test("join, cancel and erase each send hide with the list", async () => {
  const w = await world();
  await w.type(true);
  const cy = await w.book("Cy");
  await w.book("Dana");
  await w.book("Eleanor");
  await cancel(w, cy);
  const done = await w.call(w.u, "delete_guest_data", { email: "dana@example.com", bookings: 1, confirm: true });
  assert.ok(done);
  // Made, two joins, the cancel, then erase's own cancel and its quiet tidy of the list.
  assert.deepEqual(w.said(), [false, false, false, false, false, false]);
});

test("every step after the host switched back still says hide: join, cancel, erase, retry", async () => {
  const w = await world(), et = await w.type(true);
  const cy = await w.book("Cy");
  await w.book("Dana");
  await w.hide(et.id, false);
  const eleanor = await w.book("Eleanor");
  // A group booking can't be moved, by the host or the guest.
  await assert.rejects(w.call(w.u, "reschedule_booking", { id: eleanor, start: new Date(Date.parse(w.start) + DAY).toISOString(), confirm: true }), /can't be moved/);
  await cancel(w, cy);
  await w.call(w.u, "delete_guest_data", { email: "dana@example.com", bookings: 1, confirm: true });
  const fran = await w.book("Francesca");
  w.state.down = true;
  await cancel(w, fran);
  w.state.down = false;
  await w.retry();
  // Made, two joins, the cancel, erase's two, the last join, the retried cancel.
  assert.deepEqual(w.said(), Array(8).fill(false));
});

test("someone who joined a hidden time after the switch stays hidden when the first guest has left", async () => {
  const w = await world(), et = await w.type(true);
  w.state.down = true;
  const cy = await w.book("Cy");
  await w.hide(et.id, false);
  await w.book("Eleanor");
  await cancel(w, cy);
  w.state.down = false;
  await w.retry();
  assert.deepEqual(w.said(), [false]);
});

test("a run booked while hidden stays hidden when the type becomes a group that shows", async () => {
  const w = await world();
  const et = await w.call(w.u, "create_event_type", { slug: "group", title: "Group", minutes: 60, repeats: { every: [1], max: 4 }, hide_guests: true });
  const starts = [0, 7, 14].map((d) => new Date(Date.parse(w.start) + d * DAY).toISOString());
  const res = await w.req("/api/book", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "10.2.0.1" },
    body: JSON.stringify({ handle: "ava", slug: "group", start: w.start, repeat: { every_weeks: 1, starts }, name: "Cy", email: "cy@example.com", timezone: "UTC" }) });
  assert.equal(res.status, 201, await res.clone().text());
  await w.call(w.u, "update_event_type", { id: et.id, seats: 3, repeats: null });
  await w.hide(et.id, false);
  w.sent.length = 0;
  await w.book("Dana");
  assert.deepEqual(w.said(), [false]);
});

test("switching to hidden reaches a shown time at its next guest change", async () => {
  const w = await world(), et = await w.type(false);
  await w.book("Cy");
  await w.book("Dana");
  await w.hide(et.id, true);
  await w.book("Eleanor");
  assert.deepEqual(w.said(), [undefined, undefined, false]);
});

test("a shown group never says anything about hiding", async () => {
  const w = await world(), et = await w.type(false);
  const read = async () => (await w.call(w.u, "list_event_types"))[0].hide_guests;
  assert.deepEqual([et.hide_guests, await read()], [false, false]);
  assert.deepEqual([(await w.hide(et.id, true)).hide_guests, await read(), (await w.hide(et.id, false)).hide_guests], [true, true, false]);
  const cy = await w.book("Cy");
  await w.book("Dana");
  await cancel(w, cy);
  assert.deepEqual(w.said(), [undefined, undefined, undefined]);
  assert.equal(w.sent.some((s) => s.body && "guestsCanSeeOtherGuests" in s.body), false);
});

for (const [name, pollHides, typeHides, want] of [
  ["a poll that hides, on a type that shows", true, false, false],
  ["a poll left as it is", false, false, undefined],
  ["a poll on a type that hides", false, true, false],
] as const) {
  test(name, async () => {
    const w = await world(), et = await w.type(typeHides);
    const poll = await w.call(w.u, "create_poll", { event_type_id: et.id, times: [w.start, new Date(Date.parse(w.start) + DAY).toISOString()], ...(pollHides ? { hide_guests: true } : {}) });
    assert.equal(poll.hide_guests, pollHides || typeHides);
    assert.equal((await w.call(w.u, "list_polls"))[0].hide_guests, pollHides || typeHides);
    const token = poll.url.split("/poll/")[1];
    for (const [i, voter] of ["cy", "dana"].entries()) {
      const res = await w.req("/api/poll/" + token, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "10.1.0." + i },
        body: JSON.stringify({ name: voter, email: voter + "@example.com", timezone: "UTC", choices: { [poll.options[0].id]: "yes", [poll.options[1].id]: "no" } }) });
      assert.equal(res.status, 201, await res.clone().text());
    }
    await w.call(w.u, "confirm_poll", { id: poll.id, option_id: poll.options[0].id, confirm: true });
    assert.deepEqual(w.said(), [want, want]);
  });
}

test("Outlook is told to hide when asked, and nothing otherwise", async () => {
  const env = { TOKEN_KEY: "11".repeat(32) } as never;
  const row = { access_token_enc: await seal(env, "t"), access_expires: Date.now() + HOUR } as never;
  const sent: any[] = [];
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return Response.json({ id: "ev1" }, { status: 201 }); }) as typeof fetch;
  const user = { name: "Ava", email: "ava@example.com" } as never, et = { title: "Group", seats: 3, description: "" } as never;
  const b = { id: "b1", start_utc: 0, end_utc: HOUR, guest_name: "Cy", guest_email: "cy@example.com", answers: [], location: null } as never;
  const outlook = outlookAccount(env, row), guests = [{ name: "Cy", email: "cy@example.com" }];
  await outlook.createEvent(user, et, { ...(b as object), guests_hidden: 1 } as never, "cal");
  await outlook.setGuests!(user, "outlook:ev1", guests, false, true);
  await outlook.createEvent(user, et, b, "cal");
  await outlook.setGuests!(user, "outlook:ev1", guests);
  assert.deepEqual(sent.map((s) => s.hideAttendees), [true, true, undefined, undefined]);
  assert.equal("hideAttendees" in sent[2] || "hideAttendees" in sent[3], false);
});

// What guests are told, only when it's true.
const SEEN = "Other guests can see your name and email.";
const POLL_SEEN = "Once it&#39;s booked, other guests can see your name and email.";
const apple = (w: Awaited<ReturnType<typeof world>>) => {
  w.raw.exec("DELETE FROM calendar_connections");
  w.insert("caldav_connections", { user_id: "ava", server_url: "https://dav.test/", username: "ava", password_enc: "x", calendars: "[]", busy_urls: "[]", write_url: "https://dav.test/cal/", created_at: 0 });
};
const none = (w: Awaited<ReturnType<typeof world>>) => w.raw.exec("DELETE FROM calendar_connections");
const outlook = (w: Awaited<ReturnType<typeof world>>) => {
  w.raw.exec("DELETE FROM calendar_connections");
  w.insert("outlook_connections", { user_id: "ava", account_email: "ava@example.com", refresh_token_enc: "x", write_id: "cal", created_at: 0 });
};
const text = async (w: Awaited<ReturnType<typeof world>>, path: string) => {
  const res = await w.req(path);
  assert.equal(res.status, 200, path + " " + (await res.clone().text()).replace(/<style[\s\S]*?<\/style>|<[^>]+>|\s+/g, " ").slice(-300));
  return (await res.text()).replaceAll("&#39;", "'");
};

for (const [name, seats, hidden, calendar, shown] of [
  ["a group on Google", 3, false, null, true],
  ["a group on Outlook", 3, false, outlook, true],
  ["a hidden group", 3, true, null, false],
  ["one guest per time", 1, false, null, false],
  ["a group on an Apple calendar", 3, false, apple, false],
  ["a group with no calendar", 3, false, none, false],
] as const) {
  test(`the booking page ${shown ? "says" : "says nothing about"} who is seen: ${name}`, async () => {
    const w = await world();
    await w.call(w.u, "create_event_type", { slug: "group", title: "Group", minutes: 60, seats, hide_guests: hidden });
    calendar?.(w);
    const page = await text(w, "/ava/group");
    assert.equal(page.includes(SEEN), shown);
    if (shown) assert.ok(page.indexOf(SEEN) < page.indexOf('id="bookBtn"'), "above the Book button");
  });
}

for (const [name, pollHides, typeHides, calendar, shown] of [
  ["shown", false, false, null, true],
  ["the poll hides", true, false, null, false],
  ["the type hides", false, true, null, false],
  ["no calendar", false, false, none, false],
] as const) {
  test(`the poll page ${shown ? "says" : "says nothing about"} who is seen: ${name}`, async () => {
    const w = await world(), et = await w.type(typeHides);
    const poll = await w.call(w.u, "create_poll", { event_type_id: et.id, hide_guests: pollHides, times: [w.start, new Date(Date.parse(w.start) + DAY).toISOString()] });
    calendar?.(w);
    const page = await text(w, new URL(poll.url, "https://book.test").pathname);
    assert.equal(page.includes(POLL_SEEN.replace("&#39;", "'")), shown);
    if (shown) assert.ok(page.indexOf("Once it's booked") < page.indexOf('id="send"'), "before the answer is sent");
  });
}

test("both sentences come in the guest's language", async () => {
  const w = await world();
  w.env.GUEST_LANGS = "es fr de pt";
  const et = await w.type(false);
  const poll = await w.call(w.u, "create_poll", { event_type_id: et.id, times: [w.start, new Date(Date.parse(w.start) + DAY).toISOString()] });
  for (const [lang, booking, polled] of [
    ["es", "Los demás invitados pueden ver tu nombre y tu correo.", "Cuando se reserve, los demás invitados podrán ver tu nombre y tu correo."],
    ["fr", "Les autres invités peuvent voir votre nom et votre adresse e-mail.", "Une fois la réservation faite, les autres invités pourront voir votre nom et votre adresse e-mail."],
    ["de", "Andere Gäste können Ihren Namen und Ihre E-Mail-Adresse sehen.", "Sobald gebucht ist, können andere Gäste Ihren Namen und Ihre E-Mail-Adresse sehen."],
    ["pt", "Outros convidados podem ver seu nome e e-mail.", "Depois da reserva, outros convidados poderão ver seu nome e e-mail."],
  ]) {
    assert.ok((await text(w, "/ava/group?lang=" + lang)).includes(booking), lang);
    assert.ok((await text(w, new URL(poll.url, "https://book.test").pathname + "?lang=" + lang)).includes(polled), lang);
  }
});

test("the privacy page says a host can hide guests from each other", async () => {
  const w = await world();
  assert.ok((await text(w, "/privacy")).includes("When a meeting has more than one guest, they can see each other's name and email there, unless the host has hidden them."));
});

test("pressing Book again after a lost answer takes one seat, and gives no second link or mail", async () => {
  const w = await world();
  await w.type(false);
  const press = async (name: string, email: string) => {
    const res = await w.req("/api/book", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "ava", slug: "group", start: w.start, name, email, timezone: "UTC" }) });
    return { status: res.status, ...(await res.json()) as { id: string; manage_url?: string; error?: string } };
  };
  const rows = () => (w.raw.prepare("SELECT COUNT(*) AS n FROM bookings").get() as { n: number }).n;
  const mails = () => (w.raw.prepare("SELECT COUNT(*) AS n FROM emails").get() as { n: number }).n;
  // Both on their way at once.
  const both = await Promise.all([press("Gia", "gia@example.com"), press("Gia", "gia@example.com")]);
  assert.deepEqual([both.map((r) => r.status), rows(), both[0].id === both[1].id, both.filter((r) => r.manage_url).length], [[201, 201], 1, true, 1]);
  // Someone else on the same address gets a seat of their own.
  assert.equal((await press("Gia's son", "gia@example.com")).status, 201);
  assert.equal((await press("Hal", "hal@example.com")).status, 201);
  // The session is full now, and a guest already on it still hears they are booked.
  const sent = mails(), again = await press("Gia", "GIA@example.com");
  assert.deepEqual([again.status, again.id, again.manage_url, rows(), mails()], [201, both[0].id, undefined, 3, sent]);
  // Long after, it isn't a lost answer any more.
  w.raw.exec("UPDATE bookings SET created_at = created_at - 3600000");
  assert.equal((await press("Gia", "gia@example.com")).status, 400);
});
