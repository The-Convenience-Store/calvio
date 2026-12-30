import { test, afterEach } from "node:test";
import { platformFake } from "../test/platform.fake.ts";
import assert from "node:assert/strict";
import worker from "../index.ts";
import { deleteAccount, exportData } from "../account/account.ts";
import { ownerFor } from "../auth/auth.ts";
import { deleteUser } from "../platform/hooks.ts";
import { tools } from "../assistant/mcp.ts";
import { LOGGED, tidyTeamLog } from "./team-log.ts";
import { day, ORIGIN, refused, setup } from "../test/team.fake.ts";

const OK = { confirm: true }, H = 3_600_000, realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const log = async (s: any, args: Record<string, unknown> = {}) => (await s.call(s.ava, "list_team_log", args)).entries as any[];
const said = async (s: any) => (await log(s)).map((e) => `${e.who}. ${e.what}`);

test("suspending stops someone's team work at once, and bringing them back restores it", async () => {
  const s = await setup();
  const own = await s.call(s.bo, "create_event_type", { slug: "own", title: "Own", minutes: 30 });
  await s.make({ host_ids: ["bo", "cy"] });
  await s.call(s.ava, "create_event_type", { team_id: s.t.id, mode: "each", slug: "demo", title: "Demo", minutes: 30, host_ids: ["bo", "cy"] });
  const at = day(2) + 10 * H;
  assert.equal((await s.reserve(at)).status, 201);
  const had = (await s.call(s.bo, "list_bookings"))[0];
  assert.equal((await s.call(s.ava, "suspend_member", { member_id: "bo" })).suspend, "Bo", "asks first");
  assert.equal((await s.call(s.bo, "list_team_events")).length, 1);
  await s.call(s.ava, "suspend_member", { member_id: "bo", ...OK });

  // No new team bookings, by the shared link or by the copy the team gave.
  assert.equal((await s.reserve(at)).status, 201);
  assert.notEqual((await s.reserve(at)).status, 201, "only Cy is left");
  const copy = (await s.call(s.bo, "list_event_types")).find((e: any) => e.managed);
  assert.deepEqual([copy.paused, copy.managed.suspended], [true, true]);
  assert.equal((await s.web("/bo/demo")).status, 404);
  assert.notEqual((await s.web("/api/book", { handle: "bo", slug: "demo", start: at + 3 * H, name: "G", email: "g@example.com" })).status, 201);
  await refused(s.call(s.bo, "book", { slug: "demo", start: new Date(at + 3 * H).toISOString(), name: "G", email: "g@example.com", ...OK }), /suspended from the team/, 403);
  // Nothing of the team can be seen or changed. They can still leave.
  assert.deepEqual(await s.call(s.bo, "list_team_events"), []);
  const [seen] = await s.call(s.bo, "list_teams");
  assert.deepEqual([seen.suspended, seen.members.map((m: any) => m.id)], [true, ["bo"]]);
  await refused(s.call(s.bo, "book", { team: "studio-one", slug: "intro", start: new Date(at + H).toISOString(), name: "G", email: "g@example.com", ...OK }), /suspended from this team/, 403);
  await refused(s.make({ slug: "two", host_ids: ["bo"] }), /Bo is suspended/);
  // Their own page, and the bookings they have, stay theirs.
  assert.equal((await s.web("/bo/own")).status, 200);
  assert.equal((await s.web("/api/book", { handle: "bo", slug: "own", start: at + 4 * H, name: "G", email: "g@example.com" })).status, 201);
  await s.call(s.bo, "update_event_type", { id: own.id, title: "Still mine" });
  await s.call(s.bo, "cancel_booking", { id: had.id, ...OK });

  // An admin saving the hosts meanwhile doesn't drop them.
  const shared = (await s.call(s.ava, "list_team_events"))[0].event_types.find((e: any) => e.slug === "intro");
  await s.call(s.ava, "update_event_type", { id: shared.id, host_ids: shared.hosts.map((h: any) => h.id), title: "Hello" });
  await s.call(s.ava, "reactivate_member", { member_id: "bo", ...OK });
  assert.deepEqual((await s.call(s.bo, "list_team_events"))[0].event_types[0].hosts.map((h: any) => h.name).sort(), ["Bo", "Cy"]);
  assert.equal((await s.web("/bo/demo")).status, 200);
});

test("only an admin suspends, never the owner, and only the owner touches another admin", async () => {
  const s = await setup();
  await refused(s.call(s.bo, "suspend_member", { member_id: "cy", ...OK }), /Only an admin/, 403);
  await refused(s.call(s.bo, "list_team_log"), /Only an admin/, 403);
  await refused(s.call(s.out, "suspend_member", { team_id: s.t.id, member_id: "cy", ...OK }), /No such team/, 404);
  await refused(s.call(s.out, "list_team_log", { team_id: s.t.id }), /No such team/, 404);
  for (const id of ["bo", "cy"]) await s.call(s.ava, "set_member_role", { member_id: id, role: "admin", ...OK });
  await refused(s.call(s.bo, "suspend_member", { member_id: "ava", ...OK }), /owner always stays/, 409);
  for (const [tool, more] of [["suspend_member", {}], ["remove_member", {}], ["set_member_role", { role: "member" }]] as const)
    await refused(s.call(s.bo, tool, { member_id: "cy", ...more, ...OK }), /Only the team's owner/, 403);
  await refused(s.call(s.bo, "suspend_member", { member_id: "bo", ...OK }), /can't suspend yourself/);
  // A suspended admin has no say, and their invites stop.
  const { url } = await s.call(s.bo, "invite_member", OK);
  await s.call(s.ava, "suspend_member", { member_id: "bo", ...OK });
  await refused(s.call(s.bo, "reactivate_member", { member_id: "bo", ...OK }), /suspended from this team/, 403);
  await refused(s.call(s.bo, "remove_member", { member_id: "cy", ...OK }), /suspended|No such/, 404);
  await refused(s.call(s.out, "join_team", { invite: url, ...OK }), /doesn't work any more/, 404);
  await s.call(s.bo, "remove_member", { member_id: "bo", ...OK });
  assert.equal(s.n("SELECT COUNT(*) AS n FROM team_suspended"), 0);
});

test("every change to the team is written down once, with who and how, and never the guest", async () => {
  const s = await setup();
  await s.make({ host_ids: ["bo"] });
  const [t] = await s.call(s.ava, "list_team_events"), id = t.event_types[0].id, before = (await log(s)).length;
  assert.deepEqual(await said(s), ["Ava. Added Intro", "Ava. Made the team"]);
  // Reading, asking and being refused write nothing.
  await s.call(s.ava, "suspend_member", { member_id: "bo" });
  await refused(s.call(s.bo, "update_event_type", { id, title: "No" }), /Only an admin/, 403);
  assert.equal((await log(s)).length, before);

  await s.call({ ...s.ava, token_name: "Claude" }, "update_event_type", { id, minutes: 30, title: "Hello" });
  const at = new Date(day(2) + 10 * H).toISOString();
  await s.call(s.bo, "book", { team: "studio-one", slug: "intro", start: at, name: "Secret Guest", email: "secret@example.com", ...OK });
  const [b] = await s.call(s.bo, "list_bookings");
  await s.call(s.ava, "reschedule_booking", { id: b.id, start: new Date(day(3) + 10 * H).toISOString(), ...OK });
  await s.call(s.bo, "cancel_booking", { id: b.id, ...OK });
  await s.call(s.ava, "set_member_role", { member_id: "cy", role: "read_only", ...OK });
  await s.call(s.ava, "invite_member", { email: "private@example.com", ...OK });
  await s.call(s.cy, "remove_member", { member_id: "cy", ...OK });
  // A form sends everything back. Only what's different is written down, and nothing at all when nothing is.
  const n = (await log(s)).length;
  await s.call(s.ava, "update_event_type", { id, title: "Hello", minutes: 30, buffer_before: 0 });
  assert.equal((await log(s)).length, n);
  const each = await s.call(s.ava, "create_event_type", { team_id: s.t.id, mode: "each", slug: "demo", title: "Demo", minutes: 30, host_ids: ["bo"] });
  await s.call(s.ava, "update_event_type", { id: each.id, title: "Demo", minutes: 45, host_ids: ["bo", "ava"], locked: ["title"] });
  assert.equal((await log(s))[0].what, "Changed Demo (length, what's locked, members)");
  s.raw.exec("DELETE FROM team_log WHERE target = 'Demo'");
  // Someone's own work isn't the team's business.
  await s.call(s.bo, "create_event_type", { slug: "own", title: "Own", minutes: 30 });
  const all = await log(s);
  assert.deepEqual(all.slice(0, -2).map((e) => `${e.who}. ${e.what}`), ["Cy. Left the team", "Ava. Invited someone as a member", "Ava. Made Cy view only", "Bo. Cancelled a booking of Hello", "Ava. Moved Bo's booking of Hello",
    "Bo. Booked Hello for a guest", "Ava. Changed Hello (title, length)"].map((x) => x.replace("Changed Hello", "Changed Intro")));
  assert.deepEqual([all[6].with_ai, all[5].with_ai, all[4].meeting], ["Claude", undefined, new Date(day(3) + 10 * H).toISOString()]);
  assert.doesNotMatch(JSON.stringify(s.raw.prepare("SELECT * FROM team_log").all()), /secret|private@/i);
  assert.deepEqual((await log(s, { member_id: "bo" })).length, 2);
  assert.equal(((await exportData(s.env, s.bo)).team_changes as any[]).length, 2);
});

test("the dashboard's changes are logged as the person's, in pages of 50, for a year", async () => {
  const s = await setup();
  const { hashToken } = await import("../bookings/booking.ts");
  s.raw.prepare("INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (?, 'ava', ?)").run(await hashToken("tok"), Date.now() + H);
  const res = await worker.fetch(new Request(ORIGIN + "/api/action", { method: "POST", headers: { "content-type": "application/json", cookie: "owner_session=tok" }, body: JSON.stringify({ tool: "suspend_member", args: { member_id: "cy" } }) }), s.env, { waitUntil() {} } as any);
  assert.equal(res.status, 200);
  assert.deepEqual((({ who, with_ai, what }) => [who, with_ai, what])((await log(s))[0]), ["Ava", undefined, "Suspended Cy"]);
  for (let i = 0; i < 60; i++) s.raw.prepare("INSERT INTO team_log (team_id, actor_id, action, target, at) VALUES (?, 'bo', 'create_event_type', ?, ?)").run(s.t.id, "E" + i, Date.now() - 366 * 24 * H);
  const one = await s.call(s.ava, "list_team_log"), two = await s.call(s.ava, "list_team_log", { before: one.older });
  assert.deepEqual([one.entries.length, two.entries.length, two.older], [50, 12, undefined]);
  await tidyTeamLog(s.env);
  assert.deepEqual(await said(s), ["Ava. Suspended Cy", "Ava. Made the team"]);
  // A deleted account keeps its lines without the name, and a deleted team keeps nothing.
  await s.call(s.bo, "remove_member", { member_id: "bo", ...OK });
  await deleteAccount(s.env, s.bo);
  assert.equal((await log(s))[0].who, "A deleted account");
  await s.call(s.ava, "delete_team", OK);
  assert.deepEqual([s.n("SELECT COUNT(*) AS n FROM team_log"), s.n("SELECT COUNT(*) AS n FROM team_suspended")], [0, 0]);
});

test("a change that was made is never reported as failed because the log couldn't be written", async () => {
  const s = await setup();
  s.raw.exec("DROP TABLE team_log");
  const say = console.error; console.error = () => {};
  try { assert.equal((await s.call(s.ava, "suspend_member", { member_id: "cy", ...OK })).suspended, true); } finally { console.error = say; }
});

test("a team's owner can delete their account, log and all", async () => {
  const s = await setup();
  await s.make();
  await s.call(s.ava, "suspend_member", { member_id: "cy", ...OK });
  s.raw.exec("DELETE FROM team_members WHERE user_id <> 'ava'");
  await deleteAccount(s.env, s.ava);
  assert.deepEqual([s.n("SELECT COUNT(*) AS n FROM team_log"), s.n("SELECT COUNT(*) AS n FROM team_suspended")], [0, 0]);
});

test("on the hosted app suspending goes by account id, and the service still hears who's asking", async () => {
  const s = await setup({ ACCOUNT_URL: "https://account.test", PLATFORM: platformFake("https://account.test"), ACCOUNT_CLIENT_ID: "a", ACCOUNT_CLIENT_SECRET: "b" });
  const people = [["sub_ava", "admin"], ["sub_bo", "member"], ["sub_cy", "member"]].map(([sub, role]) => ({ sub, name: sub, email: sub + "@example.com", role }));
  globalThis.fetch = (async (u: any, init: any) => {
    const path = new URL(String(u)).pathname, sub = new URLSearchParams(String(init?.body)).get("sub");
    if (path === "/entitlements") return Response.json({ plan: { name: "Made up" }, limits: {}, upgrade_url: null });
    if (path === "/memberships") return Response.json({ teams: people.filter((p) => p.sub === sub).map((p) => ({ id: "t_hosted", name: "Studio One", role: p.role, owner_sub: "sub_ava" })) });
    if (path === "/teams/members") return Response.json({ members: people, invites: [] });
    throw new Error("unexpected " + path);
  }) as any;
  await s.make({ host_ids: ["sub_bo", "sub_cy"] });
  await s.call(s.ava, "create_event_type", { team_id: "t_hosted", mode: "each", slug: "demo", title: "Demo", minutes: 30, host_ids: ["sub_bo"] });
  await s.call(s.ava, "suspend_member", { member_id: "sub_bo", ...OK });
  assert.deepEqual((await s.call(s.ava, "list_team_events"))[0].event_types[0].hosts.map((h: any) => h.name), ["Cy"]);
  assert.equal((await s.web("/bo/demo")).status, 404);
  await refused(s.call(s.bo, "book", { team: "studio-one", slug: "intro", start: new Date(day(2) + 10 * H).toISOString(), name: "G", email: "g@example.com", ...OK }), /suspended/, 403);
  // Being suspended isn't being over the plan.
  assert.equal((await s.call(s.bo, "get_plan")).meters.find((m: any) => m.meter === "event_types").paused, 0);
  assert.equal((await said(s))[0], "Ava. Suspended Bo");
  // Deleting their Calvio data and signing in again doesn't bring them back. Only deleting the whole store account forgets it.
  await deleteAccount(s.env, s.bo);
  const again = (await ownerFor(s.env, { sub: "sub_bo", name: "Bo", email: "bo@example.com" } as never))!;
  assert.notEqual(again.id, s.bo.id);
  assert.equal((await s.call(again, "list_teams"))[0].suspended, true);
  assert.deepEqual({ ...s.raw.prepare("SELECT team_id, member FROM team_suspended").get() as object }, { team_id: "t_hosted", member: "sub_bo" });
  // Nor does the team's owner deleting theirs: the team goes on, with its rules.
  s.raw.exec("INSERT INTO team_rules (team_id, keep_days) VALUES ('t_hosted', 30)");
  await deleteAccount(s.env, s.ava);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM team_pages"), 0);
  assert.equal((await s.call(again, "list_teams"))[0].suspended, true);
  assert.equal(s.n("SELECT keep_days AS n FROM team_rules WHERE team_id = 't_hosted'"), 30);
  await deleteUser(s.env, "sub_bo");
  assert.equal(s.n("SELECT COUNT(*) AS n FROM team_suspended"), 0);
});

test("a hosted team's log outlives its owner's account, without their name", async () => {
  const s = await setup({ ACCOUNT_URL: "https://account.test", PLATFORM: platformFake("https://account.test"), ACCOUNT_CLIENT_ID: "a", ACCOUNT_CLIENT_SECRET: "b" });
  s.raw.exec("UPDATE users SET name = 'Zoë Al-Ray', handle = 'zoe' WHERE id = 'ava'");
  const ava = s.raw.prepare("SELECT * FROM users WHERE id = 'ava'").get() as any;
  s.raw.exec("INSERT INTO team_pages (team_id, handle, name, owner_id) VALUES ('t_hosted', 'zoes-studio', 'Studio One', 'ava')");
  const add = (actor: string, action: string, target: string | null, member: string | null, detail: string | null, via: string | null = null) =>
    s.raw.prepare("INSERT INTO team_log (team_id, actor_id, via, action, target, member, detail, at) VALUES ('t_hosted', ?, ?, ?, ?, ?, ?, ?)").run(actor, via, action, target, member, detail, Date.now());
  add("ava", "create_team", null, null, "Zoe's Studio");
  add("ava", "set_team_address", null, null, "zoes-studio", "Zoë's laptop");
  add("bo", "set_member_role", null, "sub_ava", "admin");
  add("bo", "create_event_type", "Coffee with ZOE", null, null);
  add("bo", "update_event_type", "Ask Al", null, "price");
  add("bo", "cancel_booking", "Sales call", "ava", "2027-01-01T10:00:00.000Z");
  add("bo", "set_member_role", null, "sub_cy", "member");
  await deleteAccount(s.env, ava);
  assert.doesNotMatch(JSON.stringify(s.raw.prepare("SELECT via, target, member, detail FROM team_log").all()).normalize("NFKD"), /zo|\bal\b|ava/i);
  // Signing in again is a new account, and brings no name back either.
  s.raw.exec("INSERT INTO users (id, handle, name, email, timezone, account_sub) VALUES ('new', 'new', 'Zoë Al-Ray', 'zoe@example.com', 'UTC', 'sub_ava')");
  const people = [["sub_ava", "Zoë", "member"], ["sub_bo", "Bo", "admin"]];
  globalThis.fetch = (async (u: any, init: any) => {
    const sub = new URLSearchParams(String(init?.body)).get("sub");
    return Response.json({ plan: { name: "Made up" }, limits: {}, upgrade_url: null, teams: people.filter((p) => p[0] === sub).map((p) => ({ id: "t_hosted", name: "Studio One", role: p[2], owner_sub: "sub_bo" })) });
  }) as any;
  assert.deepEqual((await s.call(s.bo, "list_team_log")).entries.map((e: any) => `${e.who}. ${e.what}`), ["Bo. Made Cy a member", "Bo. Cancelled a booking of Sales call", "Bo. Changed an event type (price)",
    "Bo. Added an event type", "Bo. Made someone an admin", "A deleted account. Changed the team's address", "A deleted account. Made the team"]);
});

test("every tool is sorted into team work or someone's own", () => {
  // Their own page, calendar, notes and guests, or something that can't be a team's.
  const own = ["add_hours", "rename_hours", "remove_hours", "block_guest", "unblock_guest", "remove_from_waitlist", "cancel_series", "update_profile", "set_availability", "set_date_override", "remove_date_override", "create_single_use_link", "revoke_single_use_link", "create_poll", "update_poll", "close_poll", "confirm_poll", "create_form", "update_form", "delete_form",
    "test_form", "add_webhook", "update_webhook", "roll_webhook_secret", "remove_webhook", "add_workflow", "update_workflow", "remove_workflow", "test_workflow",
    "set_custom_domain", "remove_custom_domain", "connect_twilio", "set_text_setup", "disconnect_twilio", "set_default_calendar", "set_calendars", "disconnect_calendar", "set_outlook_calendars", "disconnect_outlook", "connect_caldav", "set_caldav_calendars", "disconnect_caldav",
    "disconnect_zoom", "revoke_agent_token", "sign_out_all_devices", "quick_start", "finish_setup", "mark_link_shared", "getting_started", "add_meeting_note", "delete_meeting_note", "prepare_meeting",
    "delete_guest_data", "delete_account", "delete_team"];
  const changes = tools.map((t) => t.name).filter((n) => !/^(get|list|find|export)_|_status$/.test(n));
  assert.deepEqual(changes.filter((n) => !Object.hasOwn(LOGGED, n) && !own.includes(n)), []);
  assert.deepEqual(Object.keys(LOGGED).filter((n) => !changes.includes(n)), []);
});

test("someone who was only given an event type leaves no name in the team's log either", async () => {
  const s = await setup();
  await s.make({ mode: "each", slug: "coffee", title: "Coffee with Bo", host_ids: ["bo"] });
  const rows = () => s.n("SELECT COUNT(*) AS n FROM team_log WHERE target = 'Coffee with Bo'");
  // On the hosted app, who is in the team isn't kept here.
  s.raw.exec("DELETE FROM team_members WHERE user_id = 'bo'");
  s.raw.prepare("INSERT INTO team_log (team_id, actor_id, action, target, at) VALUES (?, 'ava', 'create_event_type', 'Coffee with Bo', ?)").run(s.t.id, Date.now());
  assert.ok(rows() > 0 && s.n("SELECT COUNT(*) AS n FROM event_types WHERE user_id = 'bo' AND managed_id IS NOT NULL") === 1);
  await deleteAccount(s.env, s.bo);
  assert.equal(rows(), 0);
});

test("a name written another way goes from the team's log too", async () => {
  const s = await setup();
  s.raw.exec("UPDATE users SET name = 'Zoë O''Brien' WHERE id = 'bo'");
  const add = (target: string) => s.raw.prepare("INSERT INTO team_log (team_id, actor_id, action, target, at) VALUES (?, 'ava', 'create_event_type', ?, ?)").run(s.t.id, target, Date.now());
  for (const t of ["Zoes intro", "Call with O\u2019Brien", "Zoneless", "Intro"]) add(t);
  await deleteAccount(s.env, { ...s.bo, name: "Zoë O'Brien" });
  assert.deepEqual(s.raw.prepare("SELECT target FROM team_log WHERE target IS NOT NULL ORDER BY target").all().map((r: any) => r.target), ["Intro", "Zoneless"]);
});

for (const [name, theirs] of [["Łukasz Sørensen", ["Chat with Lukasz", "SORENSEN intro"]], ["Jan Weiß", ["Weiss and Intro"]], ["Ann.Lee", ["Coffee with Lee", "Ann's review"]], ["李 J", ["李的会议"]]] as const)
  test(`the team's log forgets ${name} however it was typed`, async () => {
    const s = await setup(), kept = ["Annual plan", "Plan J", "Sleep study"];
    for (const t of [...theirs, ...kept]) s.raw.prepare("INSERT INTO team_log (team_id, actor_id, action, target, at) VALUES (?, 'ava', 'create_event_type', ?, 1)").run(s.t.id, t);
    await deleteAccount(s.env, { ...s.bo, name });
    assert.deepEqual(s.raw.prepare("SELECT target FROM team_log WHERE target IS NOT NULL ORDER BY target").all().map((r: any) => r.target), kept);
  });

for (const [how, link] of [["hosting an event type", "INSERT INTO event_type_hosts (event_type_id, user_id, position) VALUES ($et, 'bo', 9)"],
  ["a booking of theirs", "UPDATE bookings SET user_id = 'bo'"], ["joining someone's booking", "INSERT INTO booking_hosts (booking_id, user_id) VALUES ('b1', 'bo')"]])
  test(`a team known only through ${how} forgets the name as well`, async () => {
    const s = await setup(), et = await s.make({ host_ids: ["ava"] });
    s.raw.exec("DELETE FROM team_members WHERE user_id = 'bo'");
    s.raw.prepare("INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, status, created_at, answers) VALUES ('b1', ?, 'ava', 1, 2, 'G', 'g@example.com', 'confirmed', 1, '[]')").run(et.id);
    s.raw.exec(link.replace("$et", `'${et.id}'`));
    s.raw.prepare("INSERT INTO team_log (team_id, actor_id, action, target, at) VALUES (?, 'ava', 'create_event_type', 'Coffee with Bo', 1)").run(s.t.id);
    await deleteAccount(s.env, s.bo);
    assert.equal(s.n("SELECT COUNT(*) AS n FROM team_log WHERE target = 'Coffee with Bo'"), 0);
  });
