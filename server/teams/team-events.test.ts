import { test, afterEach } from "node:test";
import { platformFake } from "../test/platform.fake.ts";
import assert from "node:assert/strict";
import worker from "../index.ts";
import { deleteAccount, exportData } from "../account/account.ts";
import { rescheduleBooking, type Calendar } from "../bookings/booking.ts";
import { runTool } from "../assistant/mcp.ts";
import { day, ORIGIN, refused, setup } from "../test/team.fake.ts";

const OK = { confirm: true }, realFetch = globalThis.fetch, H = 3_600_000;
afterEach(() => { globalThis.fetch = realFetch; });

const hostOf = (s: any, id: string) => (s.raw.prepare("SELECT user_id FROM bookings WHERE id = ?").get(id) as any).user_id;

test("a free host takes each booking, shared out evenly, and the first one chosen wins a tie", async () => {
  const s = await setup(), et = await s.make({ host_ids: ["cy", "ava", "bo"] });
  assert.equal(et.path, "/team/studio-one/intro");
  const got: string[] = [];
  // Ten times, each with three guests: every host at once.
  const starts = (await s.slots(2)).slice(0, 10);
  for (const at of starts) for (let i = 0; i < 3; i++) {
    const r = await s.reserve(at);
    assert.equal(r.status, 201, r.text);
    got.push(hostOf(s, r.json.id));
  }
  assert.deepEqual(got.slice(0, 3), ["cy", "ava", "bo"]);
  for (const id of ["ava", "bo", "cy"]) assert.equal(got.filter((x) => x === id).length, 10);
  assert.ok(!(await s.slots(2)).includes(starts[0]), "nobody is left at that time");
  assert.match((await s.reserve(starts[0])).json.error, /no longer open|just taken/);
});

test("two guests at once each get a host, and the last host is booked once", async () => {
  const s = await setup();
  await s.make({ host_ids: ["ava", "bo"] });
  const at = (await s.slots())[0];
  const two = await Promise.all([s.reserve(at), s.reserve(at)]);
  assert.deepEqual(two.map((r) => r.status), [201, 201]);
  assert.deepEqual(two.map((r) => hostOf(s, r.json.id)).sort(), ["ava", "bo"]);
  assert.deepEqual(two.map((r) => r.json.host).sort(), ["Ava", "Bo"], "the guest hears who they got");

  await s.call(s.ava, "update_event_type", { id: (await s.call(s.ava, "list_team_events"))[0].event_types[0].id, host_ids: ["bo"] });
  const later = (await s.slots())[0], race = await Promise.all([s.reserve(later), s.reserve(later)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 400]);
  assert.match(race.find((r) => r.status === 400)!.json.error, /just taken|no longer open/);
});

test("with everyone joining, one busy host takes the time away, and the booking fills everyone's time", async () => {
  const s = await setup(), et = await s.make({ mode: "collective" });
  await s.call(s.bo, "create_event_type", { slug: "solo", title: "Solo", minutes: 60 });
  const at = day(2) + 10 * H;
  assert.ok((await s.slots()).includes(at));
  const solo = await s.call(s.bo, "book", { slug: "solo", start: at, name: "X", email: "x@example.com", ...OK });
  assert.ok(!(await s.slots()).includes(at), "Bo is busy then");
  assert.equal((await s.reserve(at)).status, 400);
  await s.call(s.bo, "cancel_booking", { id: solo.id, ...OK });

  const r = await s.reserve(at);
  assert.equal(r.json.host, "Ava, Bo and Cy");
  assert.equal(hostOf(s, r.json.id), "ava");
  assert.equal(s.n("SELECT COUNT(*) AS n FROM booking_hosts WHERE booking_id = ?", r.json.id), 2);
  assert.ok(!(await s.call(s.bo, "find_slots", { slug: "solo", from: new Date(day(2)).toISOString(), days: 1 })).includes(new Date(at).toISOString()), "Bo's own page is busy too");
  await refused(s.call(s.bo, "book", { slug: "solo", start: at, name: "X", email: "x@example.com", ...OK }), /no longer open/);
  // Moving the holder's order around can't put a second meeting on top.
  await s.call(s.ava, "update_event_type", { id: et.id, host_ids: ["bo", "ava", "cy"] });
  assert.equal((await s.reserve(at)).status, 400);

  // Those who join see it, but only the host can change it.
  const [mine] = await s.call(s.bo, "list_bookings"), [avas] = await s.call(s.ava, "list_bookings");
  assert.deepEqual([mine.team, mine.host, mine.also_hosting.sort()], ["Studio One", { name: "Ava", you: false }, ["Bo", "Cy"]]);
  assert.equal(avas.host.you, true);
  assert.equal(mine.event_slug, "intro");
  await refused(s.call(s.bo, "cancel_booking", { id: r.json.id, ...OK }), /No open booking/);

  // A guest moves it only to a time that suits everyone.
  const token = r.json.manage_url.split("/").pop();
  await s.call(s.bo, "book", { slug: "solo", start: at + H, name: "X", email: "x@example.com", ...OK });
  const open = (await s.web(`/api/manage/${token}/slots?days=1&from=${new Date(day(2)).toISOString()}`)).json.slots;
  assert.ok(!open.includes(at + H) && open.includes(at + 2 * H));
  assert.equal((await s.web(`/api/manage/${token}/reschedule`, { start: at + H })).status, 400);
  assert.equal((await s.web(`/api/manage/${token}/reschedule`, { start: at + 2 * H })).status, 200);
  assert.ok((await s.call(s.bo, "find_slots", { slug: "solo", from: new Date(day(2)).toISOString(), days: 1 })).includes(new Date(at).toISOString()), "the old time is free again");
});

test("everyone's times line up across half-hour timezones and odd opening hours", async () => {
  const s = await setup({ zones: { bo: "Asia/Kolkata" } });
  await s.make({ mode: "collective", host_ids: ["ava", "bo"] });
  // Ava is open 9:00 to 17:00 UTC, Bo 3:30 to 11:30.
  assert.deepEqual((await s.slots()).map((x) => (x - day(2)) / H), [9, 10]);
  s.raw.exec("UPDATE availability SET start_min = 547 WHERE user_id = 'ava'");
  assert.deepEqual((await s.slots()).map((x) => (x - day(2)) / 60_000), [547, 607], "Ava starts at 9:07");
});

test("only admins make and change shared links, and strangers learn nothing", async () => {
  const s = await setup(), et = await s.make();
  await refused(s.call(s.bo, "create_event_type", { team_id: s.t.id, slug: "x", title: "X", minutes: 30, host_ids: ["bo"] }), /Only an admin/, 403);
  await refused(s.call(s.bo, "update_event_type", { id: et.id, title: "X" }), /Only an admin/, 403);
  await refused(s.call(s.bo, "delete_event_type", { id: et.id, ...OK }), /Only an admin/, 403);
  await refused(s.call(s.out, "update_event_type", { id: et.id, title: "X" }), /No such team/, 404);
  await refused(s.call(s.out, "book", { team: "studio-one", slug: "intro", start: day(2) + 9 * H, name: "X", email: "x@example.com", ...OK }), /No such team/, 404);
  assert.deepEqual(await s.call(s.out, "list_team_events"), []);
  for (const [args, message] of [[{ host_ids: [] }, /at least one host/], [{ seats: 5 }, /one guest per time/], [{ mode: "x" }, /mode is/], [{ location: { kind: "zoom" } }, /Ava, Bo and Cy need to connect Zoom/]] as const)
    await refused(s.make({ slug: "other", ...args }), message);
  await refused(s.make({ slug: "other", host_ids: ["out"] }), /No such person/, 404);
  await refused(s.make(), /already used/);
  s.raw.exec("UPDATE team_members SET role = 'read_only' WHERE user_id = 'cy'");
  await refused(s.make({ slug: "other" }), /Cy can only view/);
  await refused(s.call(s.ava, "create_event_type", { slug: "mine", title: "X", minutes: 30, mode: "collective" }), /only for a team/);
  await refused(s.call(s.ava, "create_single_use_link", { event_type_id: et.id }), /No such event/, 404);

  // It's the team's, not one of Ava's own, and it never clashes with hers.
  assert.deepEqual(await s.call(s.ava, "list_event_types"), []);
  await s.call(s.ava, "create_event_type", { slug: "intro", title: "My intro", minutes: 30 });
  assert.match((await s.web("/ava/intro")).text, /My intro/);
  assert.equal((await s.web(`/ava/intro~${s.t.id}`)).status, 404);
  const [team] = await s.call(s.bo, "list_team_events");
  assert.deepEqual([team.role, team.path, team.event_types[0].slug, team.event_types[0].hosts.map((h: any) => h.name)], ["member", "/team/studio-one", "intro", ["Ava", "Bo"]], "Cy can only view, so doesn't host");
  assert.equal((await s.call(s.bo, "get_embed_code", { event_type_id: et.id })).path, "/team/studio-one/intro");
  await refused(s.call(s.out, "get_embed_code", { event_type_id: et.id }), /No such team/, 404);
});

test("someone who leaves stops hosting right away, and keeps the bookings they have", async () => {
  const s = await setup();
  await s.make({ host_ids: ["bo", "ava"] });
  const at = (await s.slots())[0], r = await s.reserve(at);
  assert.equal(hostOf(s, r.json.id), "bo");
  await s.call(s.ava, "remove_member", { team_id: s.t.id, member_id: "bo", ...OK });
  assert.equal((await s.call(s.ava, "list_team_events"))[0].event_types[0].hosts.length, 1);
  assert.equal(hostOf(s, (await s.reserve(at)).json.id), "ava");
  assert.equal((await s.reserve(at)).status, 400, "only Ava is left");
  assert.equal((await s.call(s.bo, "list_bookings")).length, 1);
  assert.equal((await s.web("/manage/" + r.json.manage_url.split("/").pop())).status, 200);
});

test("pages show the team and its hosts, and an address belongs to one team", async () => {
  const s = await setup();
  await s.make();
  await s.make({ slug: "kickoff", title: "Kickoff", mode: "collective", host_ids: ["ava", "bo"] });
  await s.make({ slug: "secret", title: "Secret", hidden: true });
  const page = await s.web("/team/studio-one");
  assert.match(page.text, /Studio One[\s\S]*Intro[\s\S]*Kickoff/);
  assert.match(page.text, /<h1>Book time with Studio One\.<\/h1>/);
  assert.doesNotMatch(page.text, /Secret/);
  assert.match((await s.web("/team/studio-one/intro")).text, /You&#39;ll meet one of Ava, Bo and Cy/);
  assert.match((await s.web("/team/studio-one/kickoff")).text, /With Ava and Bo/);
  assert.match((await s.web("/team/studio-one/intro?embed=1")).text, /booking-embed:height/);
  for (const p of ["/team/nope", "/team/studio-one/nope", "/team"]) assert.equal((await s.web(p)).status, 404);

  // A second team with the same name gets its own address.
  const two = await s.call(s.bo, "create_team", { name: "Studio One" });
  const other = await s.call(s.bo, "create_event_type", { team_id: two.id, slug: "intro", title: "B", minutes: 30, host_ids: ["bo"] });
  assert.match(other.path, /^\/team\/studio-one-[0-9a-f]{4}\/intro$/);
  await refused(s.call(s.bo, "set_team_address", { team_id: two.id, handle: "studio-one", ...OK }), /taken/, 409);
  await refused(s.call(s.bo, "set_team_address", { team_id: two.id, handle: "login", ...OK }), /reserved/);
  assert.equal((await s.call(s.ava, "set_team_address", { handle: "studio" })).links_stop, true);
  await s.call(s.ava, "set_team_address", { handle: "studio", ...OK });
  assert.equal((await s.web("/team/studio")).status, 200);
  assert.equal((await s.web("/team/studio-one")).status, 404);
  await refused(s.call(s.bo, "set_team_address", { team_id: two.id, handle: "studio-one", ...OK }), /taken/, 409);

  const look = await s.call(s.ava, "delete_team", {});
  assert.equal(look.booking_links_that_stop, 3);
  await s.call(s.ava, "delete_team", OK);
  assert.equal((await s.web("/team/studio")).status, 404);
});

test("everyone who joins is emailed, and the guest hears all their names", async () => {
  const s = await setup({ RESEND_API_KEY: "re_test", EMAIL_FROM: "Book <book@example.com>" });
  globalThis.fetch = (async () => Response.json({ id: "x" })) as any;
  await s.make({ mode: "collective", host_ids: ["ava", "bo"] });
  const r = await s.reserve((await s.slots())[0]);
  const mails = () => s.raw.prepare("SELECT id, to_addr, mail FROM emails ORDER BY rowid").all().map((m: any) => ({ ...m, mail: JSON.parse(m.mail) })) as any[];
  assert.deepEqual(mails().map((m) => m.to_addr), ["guest1@example.com", "ava@example.com", "bo@example.com"]);
  assert.match(mails()[0].mail.subject, /with Ava and Bo is booked/);
  await s.call(s.ava, "cancel_booking", { id: r.json.id, ...OK });
  const [guest, , bo] = mails().slice(3);
  assert.match(bo.mail.text, /Ava cancelled Intro/);
  assert.match(guest.mail.text, /\/team\/studio-one\/intro/, "they book again on the team's link");
});

test("deleting an account leaves everyone else's bookings standing", async () => {
  const s = await setup();
  await s.make({ host_ids: ["bo", "cy"] });
  const at = (await s.slots())[0], first = await s.reserve(at);
  await s.make({ slug: "kickoff", title: "Kickoff", mode: "collective", host_ids: ["ava", "bo"] });
  await s.web("/api/book", { handle: "team/studio-one", slug: "kickoff", start: at + 2 * H, name: "G", email: "g@example.com" });
  assert.equal(((await exportData(s.env, s.bo)) as any).team_bookings_joined.length, 1);
  await deleteAccount(s.env, s.cy);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM event_type_hosts WHERE user_id = 'cy'"), 0);
  await s.call(s.ava, "remove_member", { team_id: s.t.id, member_id: "bo", ...OK });
  await deleteAccount(s.env, s.ava);
  assert.equal(hostOf(s, first.json.id), "bo");
  assert.equal((await s.call(s.bo, "list_bookings"))[0].event_title, "Intro");
  await deleteAccount(s.env, s.bo);
  for (const t of ["event_types", "event_type_hosts", "booking_hosts", "team_pages"]) assert.equal(s.n(`SELECT COUNT(*) AS n FROM ${t}`), 0, t);
});

test("on the hosted app the account service says who's in the team, and an outage doesn't stop bookings", async () => {
  const s = await setup({ ACCOUNT_URL: "https://account.test", PLATFORM: platformFake("https://account.test"), ACCOUNT_CLIENT_ID: "booking", ACCOUNT_CLIENT_SECRET: "x" });
  let members = ["ava", "bo"], down = false, asked = 0;
  globalThis.fetch = (async (u: string) => {
    if (down) throw new Error("down");
    const path = new URL(u).pathname;
    if (path === "/memberships") return Response.json({ teams: [{ id: "t_hosted", name: "Studio One", role: "admin", owner_sub: "sub_ava" }] });
    if (path === "/teams/members") { asked++; return Response.json({ members: members.map((m, i) => ({ sub: "sub_" + m, name: m, email: "", role: i ? "member" : "admin" })), invites: [] }); }
    return Response.json({ plan: null, limits: {}, upgrade_url: null });
  }) as any;
  await refused(s.make({ host_ids: ["sub_ava", "sub_new"] }), /No such person/, 404);
  await s.make({ host_ids: ["sub_bo", "sub_ava"] });
  asked = 0;
  const at = (await s.slots())[0];
  await s.slots();
  assert.equal(asked, 0, "the answer is kept for a minute");
  const age = (ms: number) => s.raw.prepare("UPDATE team_pages SET asked_at = asked_at - ?, answered_at = answered_at - ?").run(ms, ms);
  down = true; age(60_000);
  assert.equal(hostOf(s, (await s.reserve(at)).json.id), "bo");
  down = false; members = ["ava"]; age(60_000);
  assert.equal(hostOf(s, (await s.reserve(at)).json.id), "ava", "Bo left");
  assert.equal((await s.reserve(at)).status, 400);
  down = true; age(25 * H);
  assert.deepEqual(await s.slots(), [], "after a day without an answer nobody is offered");
});

const mailsOf = (s: any, from = 0) => (s.raw.prepare("SELECT to_addr, mail FROM emails ORDER BY rowid").all() as any[]).slice(from).map((m) => ({ to: m.to_addr, ...JSON.parse(m.mail) }));
const EMAIL = { RESEND_API_KEY: "re_test", EMAIL_FROM: "Book <book@example.com>" };

test("an admin moves, cancels, approves and declines anyone's team booking, and a member only their own", async () => {
  const s = await setup(EMAIL);
  globalThis.fetch = (async () => Response.json({ id: "x" })) as any;
  await s.make({ host_ids: ["bo"], requires_approval: true });
  s.raw.exec("INSERT INTO webhooks (id, user_id, url, secret, events, created_at) VALUES ('w', 'bo', 'https://hooks.example.com/x', 's', '[\"cancelled\"]', 0)");
  const at = (await s.slots())[0], ids: string[] = [];
  for (const i of [0, 1, 2]) ids.push((await s.reserve(at + i * H)).json.id);
  await s.call(s.bo, "create_event_type", { slug: "own", title: "Own", minutes: 60 });
  const own = await s.call(s.bo, "book", { slug: "own", start: at + 5 * H, name: "X", email: "x@example.com", ...OK });

  // A member who doesn't host it, and someone outside, can't touch it. Nor can an admin touch a teammate's own booking.
  for (const who of [s.cy, s.out]) {
    await refused(s.call(who, "cancel_booking", { id: ids[0], ...OK }), /No open booking/);
    await refused(s.call(who, "approve_booking", { id: ids[0], ...OK }), /No waiting request/);
  }
  await refused(s.call(s.ava, "cancel_booking", { id: own.id, ...OK }), /No open booking/);
  await refused(s.call(s.cy, "list_bookings", { team_id: s.t.id }), /Only an admin/, 403);
  await refused(s.call(s.out, "list_bookings", { team_id: s.t.id }), /No such team/, 404);

  const seen = await s.call(s.ava, "list_bookings", { team_id: s.t.id });
  assert.deepEqual(seen.map((b: any) => b.id), ids, "the team's, and not Bo's own");
  assert.deepEqual([seen[0].host, seen[0].can_change, (await s.call(s.ava, "list_bookings")).length], [{ name: "Bo", you: false }, true, 0]);

  const before = mailsOf(s).length;
  assert.equal((await s.call(s.ava, "approve_booking", { id: ids[0] })).host, "Bo", "it says whose booking it is before doing anything");
  await s.call(s.ava, "approve_booking", { id: ids[0], ...OK });
  await s.call(s.ava, "decline_booking", { id: ids[1], reason: "Away", ...OK });
  await s.call(s.ava, "approve_booking", { id: ids[2], ...OK });
  const open = await s.call(s.ava, "find_slots", { slug: "intro", exclude_booking: ids[2], from: new Date(day(2)).toISOString(), days: 1 });
  assert.ok(open.includes(new Date(at + 3 * H).toISOString()));
  await s.call(s.ava, "reschedule_booking", { id: ids[2], start: at + 3 * H, ...OK });
  await s.call(s.ava, "cancel_booking", { id: ids[2], ...OK });
  const bos = mailsOf(s, before).filter((m) => m.to === "bo@example.com").map((m) => m.text);
  for (const said of [/Ava declined Intro/, /Ava moved Intro/, /Ava cancelled Intro/]) assert.ok(bos.some((t) => said.test(t)), String(said));
  const hook = JSON.parse((s.raw.prepare("SELECT payload FROM webhook_deliveries").get() as any).payload);
  assert.deepEqual([hook.event, hook.booking.team, hook.booking.host], ["cancelled", { id: s.t.id, name: "Studio One" }, { name: "Bo", email: "bo@example.com" }]);

  // Private notes stay with the host.
  s.raw.exec(`UPDATE bookings SET start_utc = 1, end_utc = 2 WHERE id = '${ids[0]}'`);
  await s.call(s.bo, "add_meeting_note", { booking_id: ids[0], text: "Private" });
  await refused(s.call(s.ava, "list_meeting_notes", { booking_id: ids[0] }), /No booking/, 404);
  const [old] = await s.call(s.ava, "list_bookings", { team_id: s.t.id, past: true });
  assert.equal(old.id, ids[0]);
});

test("a moved booking stays with its host when they're free, and goes to another when they aren't", async () => {
  const s = await setup(EMAIL);
  globalThis.fetch = (async () => Response.json({ id: "x" })) as any;
  s.raw.exec("INSERT INTO webhooks (id, user_id, url, secret, events, created_at) VALUES ('w1', 'bo', 'https://hooks.example.com/x', 's', '[\"rescheduled\"]', 0), ('w2', 'cy', 'https://hooks.example.com/y', 's', '[\"rescheduled\"]', 0)");
  await s.make({ host_ids: ["bo", "cy"] });
  await s.call(s.bo, "create_event_type", { slug: "own", title: "Own", minutes: 60 });
  const at = (await s.slots())[0], r = await s.reserve(at), token = r.json.manage_url.split("/").pop();
  assert.equal(hostOf(s, r.json.id), "bo");
  await s.call(s.bo, "add_meeting_note", { booking_id: r.json.id, text: "Private" });
  const move = (start: number) => s.web(`/api/manage/${token}/reschedule`, { start });
  assert.equal((await move(at + H)).json.host, undefined);
  assert.equal(hostOf(s, r.json.id), "bo", "Bo is free, so keeps it");

  await s.call(s.bo, "book", { slug: "own", start: at + 3 * H, name: "X", email: "x@example.com", ...OK });
  assert.match((await s.web(`/manage/${token}/reschedule`)).text, /You&#39;ll meet one of Bo and Cy/);
  assert.ok((await s.web(`/api/manage/${token}/slots?days=1&from=${new Date(day(2)).toISOString()}`)).json.slots.includes(at + 3 * H), "Cy is free then");
  const before = mailsOf(s).length;
  assert.equal((await move(at + 3 * H)).json.host, "Cy");
  assert.equal(hostOf(s, r.json.id), "cy");
  const sent = mailsOf(s, before), to = (a: string) => sent.filter((m) => m.to === a);
  assert.match(to("guest1@example.com")[0].text, /now with Cy/);
  assert.match(to("cy@example.com")[0].subject, /New booking from Guest/);
  assert.match(to("bo@example.com")[0].text, /Cy has it now/);
  assert.equal(to("bo@example.com")[0].ics.method, "CANCEL");
  assert.equal(sent.length, 3);
  assert.deepEqual(s.raw.prepare("SELECT user_id FROM webhook_deliveries ORDER BY rowid").all().map((x: any) => x.user_id), ["bo", "cy", "bo"], "both hosts' tools hear about it");

  // Bo no longer has it, and Cy never sees what Bo wrote.
  await refused(s.call(s.bo, "cancel_booking", { id: r.json.id, ...OK }), /No open booking/);
  assert.deepEqual(await s.call(s.cy, "list_meeting_notes", { booking_id: r.json.id }), []);
  // Cy's calendar doesn't answer, which says nothing about whether Cy is free.
  Object.assign(s.env, { GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: "g", TOKEN_KEY: "k" });
  s.raw.exec("INSERT INTO calendar_connections (user_id, refresh_token_enc, created_at) VALUES ('cy', 'r', 0)");
  const up = globalThis.fetch;
  globalThis.fetch = (async () => new Response("down", { status: 500 })) as any;
  assert.deepEqual([(await move(at + 6 * H)).status, hostOf(s, r.json.id)], [503, "cy"]);
  globalThis.fetch = up; s.raw.exec("DELETE FROM calendar_connections");
  // Nobody is free, so it stays where it is.
  await s.call(s.cy, "create_event_type", { slug: "own", title: "Own", minutes: 60 });
  for (const u of [s.bo, s.cy]) await s.call(u, "book", { slug: "own", start: at + 5 * H, name: "X", email: "x@example.com", ...OK });
  assert.equal((await move(at + 5 * H)).status, 400);
  assert.deepEqual([hostOf(s, r.json.id), (s.raw.prepare("SELECT start_utc FROM bookings WHERE id = ?").get(r.json.id) as any).start_utc], ["cy", at + 3 * H]);
  // Whoever has it now can still delete their account, notes and all.
  await deleteAccount(s.env, s.cy);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM meeting_notes"), 0);
});

test("a new host gets a meeting of their own, and the old host's is taken down on the account that holds it", async () => {
  const s = await setup();
  await s.make({ host_ids: ["bo", "cy"], location: { kind: "link", url: "https://meet.example.com/room" } });
  const { id } = (await s.reserve((await s.slots())[0])).json, start = day(3) + 10 * H, did: unknown[] = [];
  s.raw.prepare("UPDATE bookings SET calendar_event_id = 'old', calendar_connection = 'gc_2', location = ?, meet_url = 'https://zoom.example.com/1' WHERE id = ?").run(JSON.stringify({ kind: "zoom", meeting_id: "z1", join_url: "https://zoom.example.com/1" }), id);
  const cal = { busy: async () => [], moveEvent: async () => { did.push("moved"); },
    createEvent: async (u: any, _: any, b: any) => { did.push(["event", u.id, b.meet_url]); return { id: "new", connection: "gc_9", meetUrl: null }; }, deleteEvent: async (u: any, e: string, _: any, c: string) => { did.push(["gone", u.id, e, c]); },
    zoom: { create: async (u: any) => { did.push(["zoom", u.id]); return { id: "z2", url: "https://zoom.example.com/2" }; }, move: async () => { did.push("moved"); }, remove: async (u: any, z: string) => { did.push(["zoom gone", u.id, z]); } } } as unknown as Calendar;
  await rescheduleBooking(s.env.DB, cal, s.bo, id, start, "guest", { user: s.cy });
  assert.deepEqual(did, [["gone", "bo", "old", "gc_2"], ["zoom gone", "bo", "z1"], ["zoom", "cy"], ["event", "cy", "https://zoom.example.com/2"]]);
  const b = s.raw.prepare("SELECT * FROM bookings WHERE id = ?").get(id) as any;
  assert.deepEqual([b.user_id, b.calendar_event_id, b.calendar_connection, b.meet_url, JSON.parse(b.location).meeting_id], ["cy", "new", "gc_9", "https://zoom.example.com/2", "z2"]);
  // A host whose plan is full for the month can't be handed one.
  await assert.rejects(rescheduleBooking(s.env.DB, cal, s.cy, id, start + H, "guest", { user: s.bo, room: { max: 0, full: new Error() as any } }), /just taken/);
});
