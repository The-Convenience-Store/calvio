import { test } from "node:test";
import assert from "node:assert/strict";
import { HOUR, refused, setup } from "../test/owner.fake.ts";

/** The day's counts start again at midnight UTC, so a test that moves the clock starts from noon. */
const noon = (now: number) => Math.floor(now / 86_400_000) * 86_400_000 + 43_200_000;

test("a stranger can't use up an owner's day of bookings", async (t) => {
  // The limits count by the clock's minute, so the clock stands still.
  const at = Date.now();
  t.mock.method(Date, "now", () => at);
  const s = setup(), ava = s.owner("ava");
  await s.call(ava, "create_event_type", { slug: "free", title: "Chat", minutes: 30 });
  const et = s.raw.prepare("SELECT id FROM event_types WHERE slug = 'free'").get()!.id as string;
  const first = Math.ceil(Date.now() / HOUR) * HOUR + 24 * HOUR;
  let n = 0;
  const book = (ip: string) => s.req("/api/book", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify({ handle: "ava", slug: "free", start: first + ++n * HOUR / 2, name: "G", email: `g${n}@example.com` }) });
  const made = (by: string, count: number) => { for (let i = 0; i < count; i++) s.insert("bookings", { id: `${by}_${i}`, event_type_id: et, user_id: "ava", start_utc: 0, end_utc: 1, guest_name: "G", guest_email: "x@example.com", created_at: Date.now(), made_by: by }); };

  made("guest", 100);
  assert.equal((await book("203.0.113.1")).status, 201, "100 guest bookings don't close the page");
  // One visitor gets 20 tries a day with one owner, however the minute limit is paced. The rest of the world carries on.
  const realNow = Date.now;
  let skip = 0;
  Date.now = () => noon(realNow()) + skip;
  try {
    const got: number[] = [];
    for (let i = 0; i < 21; i++) { skip = i * 61_000; got.push((await book("198.51.100.7")).status); }
    assert.deepEqual(got, [...Array(20).fill(201), 429]);
    assert.equal((await book("203.0.113.2")).status, 201);
  } finally { Date.now = realNow; }

  // Bookings the owner or their assistant makes keep the lower limit, counted apart from guests'.
  made("owner", 100);
  await refused(s.call(ava, "book", { slug: "free", start: new Date(first + 100 * HOUR).toISOString(), name: "G", email: "late@example.com", confirm: true }), /can't take more bookings today/, 429);
  assert.equal((await book("203.0.113.3")).status, 201);
  // Guests have a ceiling too.
  s.raw.prepare("UPDATE bookings SET made_by = 'guest' WHERE made_by = 'owner'").run();
  for (let i = 0; i < 900; i++) s.insert("bookings", { id: "more_" + i, event_type_id: et, user_id: "ava", start_utc: 0, end_utc: 1, guest_name: "G", guest_email: "x@example.com", created_at: Date.now(), made_by: "guest" });
  assert.equal((await book("203.0.113.4")).status, 429);
});

test("a booking sent in the wrong shape is refused, not an error of ours", async () => {
  const s = setup(), ava = s.owner("ava");
  await s.call(ava, "create_event_type", { slug: "free", title: "Chat", minutes: 30 });
  let ip = 0;
  const send = async (body: unknown) => (await s.req("/api/book", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": `203.0.113.${++ip}` }, body: JSON.stringify(body) })).status;
  const good = { handle: "ava", slug: "free", start: Math.ceil(Date.now() / HOUR) * HOUR + 24 * HOUR, name: "G", email: "g@example.com" };
  for (const body of [5, "x", true, [good], { ...good, handle: ["ava"] }, { ...good, handle: { a: 1 } }, { ...good, slug: ["free"] }, { ...good, slug: 7 }])
    assert.ok([400, 404].includes(await send(body)), JSON.stringify(body));
  const odd = [["a"], { a: 1 }, 7, true];
  for (const key of ["start", "name", "email", "timezone", "answers", "location", "guest_lang", "repeat", "once", "form_response", "utm", "text_ok", "text_phone"])
    for (const v of odd) { const got = await send({ ...good, start: good.start + ip * HOUR, email: `g${ip}@example.com`, [key]: v }); assert.ok(got < 500 && got !== 429, `${key} ${JSON.stringify(v)} answered ${got}`); }
  assert.equal(await send({ ...good, start: good.start + 200 * HOUR }), 201);
});

test("guests' bookings don't stop the owner booking a poll", async () => {
  const s = setup(), ava = s.owner("ava");
  await s.call(ava, "create_event_type", { slug: "free", title: "Chat", minutes: 30 });
  const et = s.raw.prepare("SELECT id FROM event_types WHERE slug = 'free'").get()!.id as string, day = Math.ceil(Date.now() / HOUR) * HOUR + 48 * HOUR;
  const p = await s.call(ava, "create_poll", { event_type_id: et, times: [0, 1, 2].map((i) => new Date(day + i * HOUR).toISOString()) });
  const voted = await s.req("/api/poll/" + String(p.url).split("/").pop(), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Cy", email: "cy@example.com", choices: { [p.options[0].id]: "yes" } }) });
  assert.equal(voted.status, 201);
  for (let i = 0; i < 100; i++) s.insert("bookings", { id: "g_" + i, event_type_id: et, user_id: "ava", start_utc: 0, end_utc: 1, guest_name: "G", guest_email: "x@example.com", created_at: Date.now(), made_by: "guest" });
  assert.equal((await s.call(ava, "confirm_poll", { id: p.id, option_id: p.options[0].id, confirm: true })).status, "booked");
});

test("the visitor's day limit can't be stepped around with a one-use field or an owner's old address", async (t) => {
  // The limits count by the clock's minute, so the clock stands still.
  const at = Date.now();
  t.mock.method(Date, "now", () => at);
  const s = setup(), ava = s.owner("ava");
  await s.call(ava, "create_event_type", { slug: "free", title: "Chat", minutes: 30 });
  await s.call(ava, "create_event_type", { slug: "weekly", title: "Weekly", minutes: 30, repeats: { every: [1], max: 4 } });
  s.insert("old_handles", { handle: "ava-old", user_id: "ava" });
  const realNow = Date.now;
  let skip = 0;
  Date.now = () => noon(realNow()) + skip;
  const run = async (body: (i: number) => object, ip: string) => {
    const got: number[] = [];
    for (let i = 0; i < 21; i++) { skip += 61_000; got.push((await s.req("/api/book", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify(body(i)) })).status); }
    return got.at(-1);
  };
  try {
    assert.equal(await run(() => ({ handle: "team/ava", once: "anything" }), "198.51.100.8"), 429, "a team page with a one-use field");
    // A start in the past is refused, but it's still a try.
    assert.equal(await run((i) => ({ handle: i % 2 ? "ava" : "ava-old", slug: "free", start: 1, name: "G", email: "g@example.com" }), "198.51.100.10"), 429, "an old and a new address");
    assert.equal(await run(() => ({ handle: "ava", slug: "weekly", name: "G", email: "g@example.com", repeat: { every_weeks: 1, starts: [1, 2] } }), "198.51.100.11"), 429, "meetings that repeat");
  } finally { Date.now = realNow; }
});
