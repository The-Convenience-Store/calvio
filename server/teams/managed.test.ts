import { test, afterEach } from "node:test";
import { platformFake } from "../test/platform.fake.ts";
import assert from "node:assert/strict";
import { deleteAccount, exportData } from "../account/account.ts";
import { checkTeams } from "./team-events.ts";
import { day, refused, setup } from "../test/team.fake.ts";

const OK = { confirm: true }, H = 3_600_000, realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

async function shared(over: Record<string, any> = {}) {
  const s = await setup(over);
  const give = (args: Record<string, unknown> = {}) => s.call(s.ava, "create_event_type", { team_id: s.t.id, mode: "each", slug: "demo", title: "Product demo", minutes: 30, host_ids: ["bo", "cy"], ...args });
  const mine = async (u: any) => (await s.call(u, "list_event_types")) as any[];
  const change = (id: string, args: Record<string, unknown>) => s.call(s.ava, "update_event_type", { id, ...args });
  const reserve = async (handle: string, slug = "demo") => {
    const slots = (await s.web(`/api/slots?handle=${handle}&slug=${slug}&days=1&from=${new Date(day(2)).toISOString()}`)).json?.slots;
    return s.web("/api/book", { handle, slug, start: slots?.[0] ?? day(2) + 10 * H, name: "Guest", email: "guest@example.com" });
  };
  return { ...s, give, mine, change, reserve };
}

test("everyone gets their own copy once, and a taken link gets a number", async () => {
  const s = await shared();
  await s.call(s.cy, "create_event_type", { slug: "demo", title: "Mine", minutes: 15 });
  const et = await s.give();
  assert.deepEqual(et.hosts.map((h: any) => [h.id, h.path, h.needs]), [["bo", "/bo/demo", undefined], ["cy", "/cy/demo-2", undefined]]);
  await s.change(et.id, { host_ids: ["bo", "cy", "ava"] });
  await s.change(et.id, { host_ids: ["bo", "cy", "ava"] });
  assert.deepEqual([(await s.mine(s.bo)).length, (await s.mine(s.cy)).length, (await s.mine(s.ava)).length], [1, 2, 1]);
  assert.deepEqual((await s.mine(s.bo))[0].managed, { team: "Studio One", locked: ["title", "minutes"], needs: [], places: null });
  assert.equal((await s.reserve("bo")).status, 201);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM bookings WHERE user_id = 'bo'"), 1);
  // The shared one itself is never on a page or bookable.
  assert.equal((await s.web("/team/studio-one/demo")).status, 404);
  assert.doesNotMatch((await s.web("/team/studio-one")).text, /Product demo/);
  assert.match((await s.web("/bo")).text, /Product demo/);
  await refused(s.call(s.ava, "create_single_use_link", { event_type_id: et.id }), /./, 404);
});

test("a copy whose ending is its member's own handle gets a number, and privacy and terms are refused for everyone", async () => {
  const s = await shared();
  for (const slug of ["privacy", "terms"]) await refused(s.give({ slug }), /^Pick another ending for this link/, 400);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM managed_types"), 0);
  const et = await s.give({ slug: "bo" });
  assert.deepEqual(et.hosts.map((h: any) => h.path), ["/bo/bo-2", "/cy/bo"]);
  await refused(s.change(et.id, { slug: "terms" }), /^Pick another ending for this link/, 400);
  // One shared before these were refused still saves, and people added later get a link that opens.
  s.raw.prepare("UPDATE managed_types SET fields = json_set(fields, '$.slug', 'terms')").run();
  await s.change(et.id, { slug: "terms", title: "Demo", host_ids: ["bo", "cy", "ava"] });
  assert.equal((await s.mine(s.ava))[0].slug, "terms-2");
  // A team's own link opens on this server's address only, so its ending is free.
  assert.equal((await s.call(s.ava, "create_event_type", { team_id: s.t.id, slug: "terms", title: "Terms talk", minutes: 30, host_ids: ["bo"] })).slug, "terms");
});

test("what's locked follows the admin at once, and the rest is the member's to change", async () => {
  const s = await shared(), et = await s.give({ locked: ["title", "minutes", "questions", "limits"], questions: [{ kind: "short", label: "Company" }], description: "Ours" });
  const [bo] = await s.mine(s.bo);
  await s.call(s.bo, "update_event_type", { id: bo.id, description: "Bo's own", slug: "see-it" });
  // Sending a locked one back as it is changes nothing, so it's fine.
  await s.call(s.bo, "update_event_type", { id: bo.id, title: bo.title, minutes: bo.minutes, questions: bo.questions, buffer_before: 0 });
  for (const a of [{ title: "No" }, { minutes: 45 }, { questions: [] }, { daily_cap: 2 }])
    await refused(s.call(s.bo, "update_event_type", { id: bo.id, ...a, description: "x" }), /Locked by your team admin/, 403);
  await refused(s.call(s.bo, "delete_event_type", { id: bo.id, ...OK }), /Your team admin manages/, 403);
  assert.equal((await s.mine(s.bo))[0].description, "Bo's own");

  await s.change(et.id, { title: "Demo", minutes: 60, description: "New words", min_notice: 60 });
  const now = async (u: any) => { const [e] = await s.mine(u); return [e.title, e.minutes, e.description, e.slug, e.min_notice]; };
  assert.deepEqual(await now(s.bo), ["Demo", 60, "Bo's own", "see-it", 60]);
  assert.deepEqual(await now(s.cy), ["Demo", 60, "Ours", "demo", 60], "an unlocked one is only copied when it's given");
  // Locking one later brings everyone in line, and unlocking lets go.
  await s.change(et.id, { locked: ["description"] });
  assert.equal((await now(s.bo))[2], "New words");
  await s.call(s.bo, "update_event_type", { id: bo.id, title: "Bo's demo" });
  // Approval the admin locks wins over what the member had.
  await s.change(et.id, { requires_approval: true, locked: ["approval"] });
  assert.equal((await s.mine(s.bo))[0].requires_approval, 1);
  await refused(s.call(s.bo, "update_event_type", { id: bo.id, requires_approval: false }), /Locked by your team admin/, 403);
  await refused(s.change(et.id, { locked: ["slug"] }), /locked is a list/);
  await refused(s.change(et.id, { mode: "collective" }), /can't become a shared link/);
});

test("only an admin of the team gives, changes and takes back", async () => {
  const s = await shared(), et = await s.give();
  await refused(s.call(s.bo, "create_event_type", { team_id: s.t.id, mode: "each", slug: "x", title: "X", minutes: 30, host_ids: ["cy"] }), /Only an admin/, 403);
  for (const [who, status] of [[s.bo, 403], [s.out, 404]] as const) {
    await refused(s.call(who, "update_event_type", { id: et.id, title: "X" }), /./, status);
    await refused(s.call(who, "delete_event_type", { id: et.id, ...OK }), /./, status);
  }
  assert.deepEqual((await s.call(s.bo, "list_team_events"))[0].event_types, [], "members only see their copy");
  await refused(s.give({ slug: "y", host_ids: ["out"] }), /No such person in the team/, 404);
  await refused(s.give({ slug: "y", write_calendar: null, host_ids: [] }), /Choose at least one/);
  await refused(s.call(s.bo, "create_event_type", { slug: "y", title: "Y", minutes: 30, locked: ["title"] }), /mode each/);
});

test("taking it back asks first, keeps bookings and frees the link", async () => {
  const s = await shared(), et = await s.give({ host_ids: ["ava", "bo", "cy"] });
  await s.reserve("bo");
  const ask = await s.change(et.id, { host_ids: ["ava", "cy"], title: "Changed" });
  assert.deepEqual([ask.takes_away_from, (await s.mine(s.bo)).length, (await s.mine(s.cy))[0].title], [["Bo"], 1, "Product demo"], "asking changes nothing");
  await s.change(et.id, { host_ids: ["ava", "cy"], ...OK });
  assert.deepEqual([(await s.mine(s.bo)).length, (await s.call(s.bo, "list_bookings")).length], [0, 1]);
  assert.equal((await s.web("/bo/demo")).status, 404);
  await s.call(s.bo, "create_event_type", { slug: "demo", title: "Bo's", minutes: 30 });

  // Leaving the team does the same.
  await s.call(s.ava, "remove_member", { team_id: s.t.id, member_id: "cy", ...OK });
  assert.equal((await s.mine(s.cy)).length, 0);
  assert.deepEqual((await s.call(s.ava, "delete_event_type", { id: et.id })).takes_away_from, ["Ava"]);
  assert.equal((await s.mine(s.ava)).length, 1);
  await s.call(s.ava, "delete_event_type", { id: et.id, ...OK });
  assert.deepEqual([(await s.mine(s.ava)).length, s.n("SELECT COUNT(*) AS n FROM managed_types"), (await s.call(s.bo, "list_bookings")).length], [0, 0, 1]);
});

test("deleting the team or its owner's account takes copies back", async () => {
  const s = await shared();
  await s.give();
  const given = (await exportData(s.env, s.ava)).team_events_given as any[];
  assert.deepEqual([given.length, given[0].fields.title], [1, "Product demo"]);
  await s.call(s.ava, "delete_team", { team_id: s.t.id, ...OK });
  assert.deepEqual([(await s.mine(s.bo)).length, (await s.mine(s.cy)).length], [0, 0]);

  const o = await shared();
  await o.give({ host_ids: ["ava", "bo"] });
  await o.reserve("bo");
  o.raw.exec("DELETE FROM team_members WHERE user_id <> 'ava'");
  await deleteAccount(o.env, o.ava);
  assert.deepEqual([(await o.mine(o.bo)).length, (await o.call(o.bo, "list_bookings")).length, o.n("SELECT COUNT(*) AS n FROM managed_types")], [0, 1, 0]);
});

test("someone who can't host it yet gets it hidden, and shows it once they've connected", async () => {
  const s = await shared({ ZOOM_CLIENT_ID: "z", ZOOM_CLIENT_SECRET: "z", TOKEN_KEY: "k" });
  s.raw.exec("INSERT INTO zoom_connections (user_id, refresh_token_enc, created_at) VALUES ('bo', 'x', 0)");
  const et = await s.give({ location: { kind: "zoom" }, locked: ["location"] });
  assert.deepEqual(et.hosts.map((h: any) => [h.name, h.needs, h.hidden]), [["Bo", undefined, undefined], ["Cy", ["Zoom"], true]]);
  const [cy] = await s.mine(s.cy);
  assert.deepEqual([cy.hidden, cy.managed.needs], [1, ["Zoom"]]);
  assert.doesNotMatch((await s.web("/cy")).text, /Product demo/);
  await refused(s.call(s.cy, "update_event_type", { id: cy.id, hidden: false }), /Connect Zoom first/);
  await refused(s.call(s.cy, "update_event_type", { id: cy.id, location: { kind: "phone", caller: "owner" } }), /Locked by your team admin: location/, 403);
  s.raw.exec("INSERT INTO zoom_connections (user_id, refresh_token_enc, created_at) VALUES ('cy', 'x', 0)");
  await s.call(s.cy, "update_event_type", { id: cy.id, hidden: false });
  assert.match((await s.web("/cy")).text, /Product demo/);
  // A new locked place hides it again for whoever can't use it.
  s.raw.exec("DELETE FROM zoom_connections WHERE user_id = 'bo'");
  await s.change(et.id, { location: { kind: "phone", caller: "owner" } });
  await s.change(et.id, { location: { kind: "zoom" } });
  assert.deepEqual([(await s.mine(s.bo))[0].hidden, (await s.mine(s.cy))[0].hidden], [1, 0]);
});

test("a copy doesn't use up the member's plan, and the shared one counts for the team's owner", async () => {
  const who = (sub: string, role = "member") => ({ sub, name: sub, email: sub + "@example.com", role });
  let people = [who("sub_ava", "admin"), who("sub_bo"), who("sub_cy")];
  const s = await shared({ ACCOUNT_URL: "https://account.test", PLATFORM: platformFake("https://account.test"), ACCOUNT_CLIENT_ID: "a", ACCOUNT_CLIENT_SECRET: "b" });
  globalThis.fetch = (async (u: any, init: any) => {
    const path = new URL(String(u)).pathname, sub = new URLSearchParams(String(init?.body)).get("sub");
    if (path === "/entitlements") return Response.json({ plan: { name: "Made up" }, limits: { event_types: sub === "sub_ava" ? 2 : 1 }, upgrade_url: null });
    if (path === "/memberships") return Response.json({ teams: people.filter((p) => p.sub === sub).map((p) => ({ id: "t_hosted", name: "Studio One", role: p.role, owner_sub: "sub_ava" })) });
    if (path === "/teams/members") return Response.json({ members: people, invites: [] });
    throw new Error("unexpected " + path);
  }) as any;
  await s.call(s.bo, "create_event_type", { slug: "own", title: "Own", minutes: 30 });
  const both = { host_ids: ["sub_ava", "sub_bo", "sub_cy"] };
  await s.give(both);
  const bo = await s.mine(s.bo);
  assert.deepEqual([bo.length, bo.filter((e) => e.paused).length], [2, 0], "neither is paused");
  assert.equal((await s.reserve("bo")).status, 201);
  await refused(s.call(s.bo, "create_event_type", { slug: "two", title: "Two", minutes: 30 }), /Your plan allows 1/, 402);
  const used = async (u: any) => (await s.call(u, "get_plan")).meters.find((m: any) => m.meter === "event_types");
  assert.deepEqual([(await used(s.ava)).used, (await used(s.bo)).used, (await used(s.bo)).paused], [1, 1, 0]);
  await s.give({ ...both, slug: "second" });
  await refused(s.give({ ...both, slug: "third" }), /Your plan allows 2/, 402);

  // Someone removed on the account service's own page loses theirs at the next look, even if nobody opens the team here.
  people = people.filter((p) => p.sub !== "sub_cy");
  s.raw.exec("UPDATE team_pages SET asked_at = 0");
  await checkTeams(s.env);
  assert.deepEqual([(await s.mine(s.cy)).length, (await s.mine(s.bo)).length], [0, 3]);
});

test("a member's change never undoes one the admin makes at the same moment", async () => {
  const s = await shared(), et = await s.give(), [bo] = await s.mine(s.bo);
  const prepare = s.env.DB.prepare;
  let once = true;
  // The admin's change lands between the member's read and write.
  s.env.DB.prepare = (sql: string) => {
    if (once && sql.startsWith("UPDATE event_types SET slug = ?")) { once = false; const at = Date.now() + 5;
      s.raw.prepare("UPDATE event_types SET minutes = 60 WHERE managed_id = ?").run(et.id); s.raw.prepare("UPDATE managed_types SET updated_at = ? WHERE id = ?").run(at, et.id); }
    return prepare(sql);
  };
  await refused(s.call(s.bo, "update_event_type", { id: bo.id, description: "Mine" }), /just changed this event type/, 409);
  s.env.DB.prepare = prepare;
  assert.equal((await s.mine(s.bo))[0].minutes, 60);
});

test("locking the limits also locks whether guests can add colleagues", async () => {
  const s = await shared(), et = await s.give({ locked: ["limits"], guests_off: true }), [mine] = await s.mine(s.bo);
  await refused(s.call(s.bo, "update_event_type", { id: mine.id, guests_off: false }), /Locked by your team admin: booking limits/, 403);
  await s.change(et.id, { guests_off: false });
  assert.equal(s.n("SELECT SUM(guests_off) AS n FROM event_types"), 0);
});

test("the admin's guest switch reaches the copies when it's changed, and not on other saves", async () => {
  const s = await shared(), et = await s.give({ seats: 3 });
  const hidden = async () => [(await s.mine(s.bo))[0].hide_guests, (await s.mine(s.cy))[0].hide_guests];
  await s.change(et.id, { hide_guests: true });
  assert.deepEqual(await hidden(), [true, true]);
  // A member's own choice stays until the admin moves the switch again.
  await s.call(s.bo, "update_event_type", { id: (await s.mine(s.bo))[0].id, hide_guests: false });
  await s.change(et.id, { hide_guests: true, description: "New words" });
  assert.deepEqual(await hidden(), [false, true]);
  await s.change(et.id, { hide_guests: false });
  assert.deepEqual(await hidden(), [false, false]);
});
