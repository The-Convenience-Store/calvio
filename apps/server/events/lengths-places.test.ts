// Several lengths and places on one link: the guest picks, and everything after follows the booking.
import { test } from "node:test";
import assert from "node:assert/strict";
import { locationLabel } from "./location.ts";
import { exportData } from "../account/account.ts";
import { runTool } from "../assistant/mcp.ts";
import { findPublic } from "../bookings/booking.ts";
import { livePlaces } from "../calendar/calendar.ts";
import { zoomMeetings } from "../calendar/zoom.ts";
import { seal } from "../shared/seal.ts";
import { DAY, refused, setup } from "../test/owner.fake.ts";

async function host() {
  const s = setup(), ava = s.owner("ava");
  const run = (tool: string, args: Record<string, unknown> = {}) => runTool(s.env, ava, tool, args) as Promise<any>;
  const type = await run("create_event_type", {
    slug: "coach", title: "Coaching", minutes: 15, lengths: [{ minutes: 15 }, { minutes: 60 }],
    location: [{ kind: "phone", caller: "owner" }, { kind: "in_person", address: "12 Sample Street", area: "Kolkata" }],
  });
  const get = async (q: string) => ((await (await s.req(`/api/slots?handle=ava&slug=coach&from=${new Date(Date.now() + DAY).toISOString()}&days=7${q}`)).json()) as { slots: number[] }).slots;
  const post = async (path: string, body: object) => { const r = await s.req(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { ...(await r.json() as any), status: r.status }; };
  const book = (start: number, more: object) => post("/api/book", { handle: "ava", slug: "coach", start, name: "Gia", email: "gia@example.com", ...more });
  const row = (id: string) => s.raw.prepare("SELECT start_utc, end_utc, status, location FROM bookings WHERE id = ?").get(id) as { start_utc: number; end_utc: number; status: string; location: string };
  return { ...s, ava, run, type, get, post, book, row };
}

test("the guest's length and place set the booking, and moving keeps them", async () => {
  const s = await host(), [short, long] = [await s.get(""), await s.get("&minutes=60")];
  assert.ok(long.length < short.length);
  const hour = await s.book(long[0], { minutes: 60, place: "in_person" });
  assert.equal(hour.status, 201);
  assert.equal(s.row(hour.id).end_utc - s.row(hour.id).start_utc, 3_600_000);
  assert.match(s.row(hour.id).location, /in_person/);
  // The first length and place are the ones when none is picked.
  const usual = await s.book((await s.get("")).at(-1)!, { phone: "+1 555 0100" });
  assert.equal(usual.status, 201);
  assert.match(s.row(usual.id).location, /phone/);
  // The type changes; the booking's length doesn't.
  await s.run("update_event_type", { id: s.type.id, lengths: [{ minutes: 30 }, { minutes: 45 }] });
  await s.run("reschedule_booking", { id: usual.id, start: new Date((await s.get("")).at(-3)!).toISOString() });
  assert.equal(s.row(usual.id).end_utc - s.row(usual.id).start_utc, 900_000);
});

test("the page shows the length it books", async () => {
  const s = await host(), page = await (await s.req("/ava/coach")).text();
  assert.match(page, /15 minutes/);
});

test("a length or place that isn't offered is refused", async () => {
  const s = await host(), start = (await s.get(""))[0];
  for (const [more, words] of [[{ minutes: 45 }, /lengths offered/], [{ place: "zoom" }, /places offered/]] as const) {
    const no = await s.book(start, more);
    assert.equal(no.status, 400);
    assert.match(no.error, words);
  }
});

test("other settings keep the lists, and one length clears them", async () => {
  const s = await host();
  const same = await s.run("update_event_type", { id: s.type.id, title: "Coaching hour" });
  assert.equal(same.places.length, 2);
  assert.equal(same.lengths.length, 2);
  const one = await s.run("update_event_type", { id: s.type.id, lengths: null, minutes: 20, location: { kind: "link", url: "https://example.com/r" } });
  assert.deepEqual([one.minutes, one.lengths, one.places], [20, null, undefined]);
});

test("bad lists are refused", async () => {
  const s = setup(), ava = s.owner("ava");
  const make = (more: object) => runTool(s.env, ava, "create_event_type", { slug: "x", title: "X", minutes: 30, ...more }) as Promise<unknown>;
  await refused(make({ lengths: [{ minutes: 30 }, { minutes: 30 }] }), /different lengths/, 400);
  await refused(make({ lengths: [{ minutes: 2 }, { minutes: 30 }] }), /Minutes must be/, 400);
  await refused(make({ seats: 4, lengths: [{ minutes: 30 }, { minutes: 60 }] }), /one guest per time/, 400);
  await refused(make({ location: [{ kind: "phone", caller: "owner" }, { kind: "phone", caller: "owner" }] }), /once each/, 400);
});

test("before booking, in person shows the area and never the address", () => {
  assert.equal(locationLabel({ kind: "in_person", address: "12 Sample Street", area: "Kolkata" }, "Ava"), "In person, Kolkata");
  assert.equal(locationLabel({ kind: "in_person", address: "12 Sample Street" }, "Ava"), "In person");
});

test("a one-use link books the length the guest picked", async () => {
  const s = await host();
  const { once } = await s.run("create_single_use_link", { event_type_id: s.type.id }).then((r) => ({ once: String(r.url).split("/").pop()! }));
  const made = await s.post("/api/book", { once, start: (await s.get("&minutes=60"))[0], minutes: 60, place: "in_person", name: "Gia", email: "gia@example.com" });
  assert.equal(made.status, 201, made.error);
  assert.equal(s.row(made.id).end_utc - s.row(made.id).start_utc, 3_600_000);
});

test("saving one of the places keeps the others, and what the form doesn't send", async () => {
  const s = await host();
  const saved = await s.run("update_event_type", { id: s.type.id, minutes: 15, location: { kind: "in_person", address: "14 Sample Street" } });
  assert.deepEqual(saved.places.map((p: any) => [p.kind, p.address, p.area]), [["phone", undefined, undefined], ["in_person", "14 Sample Street", "Kolkata"]]);
});

test("a new length for a type with several is refused, not dropped", async () => {
  const s = await host();
  await refused(s.run("update_event_type", { id: s.type.id, minutes: 20 }), /several lengths/, 400);
});

test("a repeating booking and a move use the length picked, not the first", async () => {
  const s = await host();
  await s.run("update_event_type", { id: s.type.id, repeats: { every: [1], max: 4 } });
  const open = await s.get("&minutes=60"), first = open[0], starts = [first, first + 7 * DAY], repeat = { every_weeks: 1, starts };
  assert.equal((await s.book(first, { repeat, minutes: 45, place: "in_person" })).status, 400);
  const made = await s.book(first, { repeat, minutes: 60, place: "in_person" });
  assert.equal(made.status, 201, made.error);
  assert.deepEqual(s.raw.prepare("SELECT end_utc - start_utc AS ms, json_extract(location, '$.kind') AS kind FROM bookings").all().map((r) => [r.ms, r.kind]), [[3_600_000, "in_person"], [3_600_000, "in_person"]]);
  const { id } = s.raw.prepare("SELECT id FROM bookings ORDER BY start_utc").get() as { id: string };
  const from = new Date(Date.now() + DAY).toISOString(), slots = (more: object) => s.run("find_slots", { slug: "coach", from, ...more });
  assert.deepEqual(await slots({ exclude_booking: id }), (await slots({ minutes: 60, exclude_booking: id })));
  assert.ok((await slots({ exclude_booking: id })).length < (await slots({})).length);
});

test("a Zoom meeting is as long as its booking, not the type's first length", async () => {
  const s = await host(), env = { ...s.env, TOKEN_KEY: "11".repeat(32), ZOOM_CLIENT_ID: "z", ZOOM_CLIENT_SECRET: "z" }, real = globalThis.fetch;
  s.raw.prepare("INSERT INTO zoom_connections (user_id, refresh_token_enc, access_token_enc, access_expires, created_at) VALUES (?, 'r', ?, ?, 0)").run(s.ava.id, await seal(env, "a"), Date.now() + DAY);
  let sent: any;
  globalThis.fetch = (async (_: unknown, init: RequestInit) => { sent = JSON.parse(String(init.body)); return Response.json({ id: 1, join_url: "https://zoom.test/1" }); }) as typeof fetch;
  try { await zoomMeetings(env).create(s.ava, s.type, { guest_name: "Gia", start_utc: 0, end_utc: 3_600_000 } as any); } finally { globalThis.fetch = real; }
  assert.deepEqual([s.type.minutes, sent.duration], [15, 60]);
});

test("the export has the lengths as a list, and each booking's cutoff", async () => {
  const s = await host();
  await s.run("update_event_type", { id: s.type.id, change_hours: 24 });
  assert.equal((await s.book((await s.get(""))[0], { place: "in_person" })).status, 201);
  const data = await exportData(s.env, s.ava) as any;
  assert.deepEqual(data.event_types[0].lengths, [{ minutes: 15 }, { minutes: 60 }]);
  assert.equal(data.bookings[0].change_hours, 24);
});

test("a place whose account is disconnected isn't offered or booked, and never swapped for another", async () => {
  const s = setup({ TOKEN_KEY: "11".repeat(32), ZOOM_CLIENT_ID: "z", ZOOM_CLIENT_SECRET: "z" }), ava = s.owner("ava");
  s.raw.exec("INSERT INTO zoom_connections (user_id, refresh_token_enc, created_at) VALUES ('ava', 'x', 0)");
  const run = (tool: string, args: Record<string, unknown> = {}) => runTool(s.env, ava, tool, args) as Promise<any>;
  const phone = { kind: "phone", caller: "guest", number: "+1 555 0100" }, home = { kind: "in_person", address: "12 Sample Street", area: "Kolkata" };
  const { id } = await run("create_event_type", { slug: "coach", title: "Coaching", minutes: 30, location: [{ kind: "zoom" }, phone, home] });
  const kinds = async () => { const et = await livePlaces(s.env, ava, (await findPublic(s.env.DB, "ava", "coach")).et); return [et.location!.kind, et.places?.map((p) => p.kind)]; };
  assert.deepEqual(await kinds(), ["zoom", ["zoom", "phone", "in_person"]]);
  s.raw.exec("DELETE FROM zoom_connections");
  assert.deepEqual(await kinds(), ["phone", ["phone", "in_person"]]);
  const start = (await (await s.req(`/api/slots?handle=ava&slug=coach&from=${new Date(Date.now() + DAY).toISOString()}&days=2`)).json() as { slots: number[] }).slots;
  const book = async (more: object) => { const r = await s.req("/api/book", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "ava", slug: "coach", name: "Gia", email: "gia@example.com", ...more }) }); return { status: r.status, ...(await r.json() as { error?: string }) }; };
  const booked = () => s.raw.prepare("SELECT json_extract(location, '$.kind') AS k FROM bookings ORDER BY created_at, rowid").all().map((r) => r.k);
  const once = String((await run("create_single_use_link", { event_type_id: id })).url).split("/").pop();
  for (const more of [{}, { once }]) assert.match((await book({ start: start[0], place: "zoom", ...more })).error!, /places offered/);
  assert.equal((await book({ start: start[0] })).status, 201);
  assert.equal((await book({ start: start[1], once })).status, 201);
  await run("book", { slug: "coach", start: new Date(start[2]).toISOString(), name: "Gia", email: "gia@example.com", confirm: true });
  assert.deepEqual(booked(), ["phone", "phone", "phone"]);
  // One left: the page shows it like a type with one place, and a page opened earlier still can't book the one that's gone.
  s.raw.prepare("UPDATE event_types SET location = ? WHERE id = ?").run(JSON.stringify([{ kind: "zoom" }, home]), id);
  assert.deepEqual(await kinds(), ["in_person", undefined]);
  assert.match(await (await s.req("/ava/coach")).text(), /In person, Kolkata/);
  assert.match((await book({ start: start[4], place: "zoom" })).error!, /places offered/);
});

test("the move page shows the place that was booked", async () => {
  const s = await host();
  await s.run("update_event_type", { id: s.type.id, location: [{ kind: "link", url: "https://example.com/r" }, { kind: "in_person", address: "12 Sample Street", area: "Kolkata" }] });
  const made = await s.book((await s.get(""))[0], { place: "in_person" });
  const page = await (await s.req(`/manage/${made.manage_url.split("/").pop()}/reschedule`)).text();
  assert.match(page, /In person, Kolkata/);
  assert.doesNotMatch(page, /Video call/);
});

test("several places don't go with a group session, whichever is set first", async () => {
  const s = setup(), ava = s.owner("ava"), words = /Several places only work with one guest per time/;
  const run = (tool: string, args: Record<string, unknown>) => runTool(s.env, ava, tool, args) as Promise<any>;
  const two = [{ kind: "phone", caller: "owner" }, { kind: "in_person", address: "12 Sample Street" }];
  const make = (slug: string, more: object) => run("create_event_type", { slug, title: "T", minutes: 30, ...more });
  await refused(make("a", { seats: 4, location: two }), words, 400);
  await refused(run("update_event_type", { id: (await make("b", { seats: 4 })).id, location: two }), words, 400);
  await refused(run("update_event_type", { id: (await make("c", { location: two })).id, seats: 4 }), words, 400);
});
