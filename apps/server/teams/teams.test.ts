import { changed } from "../test/d1.fake.ts";
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import worker from "../index.ts";
import { deleteAccount, exportData } from "../account/account.ts";
import { hashToken } from "../bookings/booking.ts";
import { runTool } from "../assistant/mcp.ts";
import { tidyInvites } from "./teams.ts";

const OK = { confirm: true }, ORIGIN = "https://book.test", realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function setup(over: Record<string, unknown> = {}) {
  const raw = new DatabaseSync(":memory:"), dir = join(import.meta.dirname, "../migrations");
  for (const f of readdirSync(dir).sort()) raw.exec(readFileSync(join(dir, f), "utf8"));
  raw.exec("PRAGMA foreign_keys = ON");
  const stmt = (sql: string, args: unknown[] = []): any => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async () => (raw.prepare(sql).get as Function)(...args) ?? null,
    all: async () => ({ results: (raw.prepare(sql).all as Function)(...args) }),
    run: async () => ({ meta: { changes: changed(raw, sql, args) } }),
    inBatch() { return /^\s*SELECT/i.test(sql) ? this.all() : this.run(); },
  });
  const env: any = { DB: { prepare: (sql: string) => stmt(sql), batch: async (s: any[]) => { const out = []; for (const x of s) out.push(await x.inBatch()); return out; } },
    APP_NAME: "booking", LINK_KEY: "link-key", origin: ORIGIN, ...over };
  const person = (id: string, name = id) => {
    raw.prepare("INSERT INTO users (id, handle, name, email, timezone, account_sub) VALUES (?, ?, ?, ?, 'UTC', ?)").run(id, id, name, id + "@example.com", "sub_" + id);
    return raw.prepare("SELECT * FROM users WHERE id = ?").get(id) as any;
  };
  const call = (u: any, tool: string, args: Record<string, unknown> = {}) => runTool(env, u, tool, args, false) as Promise<any>;
  const n = (sql: string, ...a: any[]) => (raw.prepare(sql).get(...a) as any).n as number;
  const cookie = async (u: any) => { const t = "t".repeat(40) + u.id.padEnd(3, "x").slice(0, 3); raw.prepare("INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (?, ?, ?)").run(await hashToken(t), u.id, Date.now() + 1e9); return t; };
  return { raw, env, person, call, n, cookie };
}
const refused = (p: Promise<unknown>, message: RegExp, status = 400) => assert.rejects(p, (e: any) => { assert.match(e.message, message); assert.equal(e.status, status); return true; });

/** A team of Ava's with Bo in it. */
async function withBo(role = "member") {
  const s = setup(), ava = s.person("ava", "Ava Lee"), bo = s.person("bo", "Bo");
  const t = await s.call(ava, "create_team", { name: "  Studio \n One " });
  const i = await s.call(ava, "invite_member", { role, ...OK });
  await s.call(bo, "join_team", { invite: i.url, ...OK });
  return { ...s, ava, bo, t };
}

test("a team is made, joined by link and listed, and the link works once", async () => {
  const s = setup(), ava = s.person("ava", "Ava Lee"), bo = s.person("bo", "Bo"), cy = s.person("cy", "Cy");
  assert.deepEqual(await s.call(ava, "list_teams"), []);
  await refused(s.call(ava, "create_team", { name: " \n " }), /Give the team a name/);
  await refused(s.call(ava, "create_team", { name: "x".repeat(61) }), /Give the team a name/);
  const t = await s.call(ava, "create_team", { name: "  Studio \n One " });
  assert.equal(t.name, "Studio One");

  const ask = await s.call(ava, "invite_member", {});
  assert.deepEqual(ask.invite, { team: "Studio One", email: null, role: "member", sends_email: false });
  assert.equal(s.n("SELECT COUNT(*) AS n FROM team_invites"), 0, "nothing is made without a yes");
  const i = await s.call(ava, "invite_member", OK);
  assert.match(i.url, /^https:\/\/book\.test\/join\/[\w-]{43}$/);
  const token = i.url.split("/").pop();
  assert.ok(!JSON.stringify(s.raw.prepare("SELECT * FROM team_invites").all()).includes(token), "only a hash is kept");

  const look = await s.call(bo, "join_team", { invite: i.url });
  assert.deepEqual([look.join, look.team, look.role, look.invited_by], [true, "Studio One", "member", "Ava Lee"]);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM team_members"), 1);
  await s.call(ava, "join_team", { invite: i.url, ...OK });
  assert.equal(s.n("SELECT COUNT(*) AS n FROM team_invites"), 1, "someone already in leaves it for whoever it was meant for");
  const both = await Promise.allSettled([s.call(bo, "join_team", { invite: i.url, ...OK }), s.call(cy, "join_team", { invite: token, ...OK })]);
  assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"], "one link never adds two people");
  // Either can get there first, so the rest follows whoever did.
  const [won, lost, name] = both[0].status === "fulfilled" ? [bo, cy, "Bo"] : [cy, bo, "Cy"];
  await refused(s.call(lost, "join_team", { invite: i.url, ...OK }), /doesn't work any more/, 404);

  const [mine] = await s.call(won, "list_teams");
  assert.deepEqual([mine.id, mine.role, mine.team_page, mine.invites], [t.id, "member", null, []]);
  assert.deepEqual(mine.members.map((m: any) => [m.name, m.role, m.owner, m.you]), [["Ava Lee", "admin", true, false], [name, "member", false, true]]);
});

test("only admins change a team, and strangers learn nothing about it", async () => {
  const s = await withBo(), cy = s.person("cy");
  for (const [tool, args] of [["invite_member", OK], ["rename_team", { name: "x" }], ["set_member_role", { member_id: "bo", role: "admin", ...OK }], ["remove_member", { member_id: "ava", ...OK }], ["revoke_invite", { id: "x" }]] as const) {
    await refused(s.call(s.bo, tool, args), /Only an admin/, 403);
    await refused(s.call(cy, tool, { team_id: s.t.id, ...args }), /No such team/, 404);
  }
  await refused(s.call(s.bo, "delete_team", OK), /Only the team's owner/);
  await refused(s.call(s.ava, "invite_member", { role: "boss", ...OK }), /role must be/);
  await refused(s.call(s.ava, "invite_member", { email: "nope", ...OK }), /full email address/);
  await refused(s.call(s.ava, "invite_member", { email: "BO@example.com", ...OK }), /already in the team/, 409);

  // The owner always stays an admin, even against another admin.
  assert.deepEqual((await s.call(s.ava, "set_member_role", { member_id: "bo", role: "admin" })).role, { from: "member", to: "admin" });
  await s.call(s.ava, "set_member_role", { member_id: "bo", role: "admin", ...OK });
  await refused(s.call(s.bo, "set_member_role", { member_id: "ava", role: "member", ...OK }), /owner always stays/, 409);
  await refused(s.call(s.bo, "remove_member", { member_id: "ava", ...OK }), /owner always stays/, 409);
  await refused(s.call(s.ava, "remove_member", { member_id: "ava", ...OK }), /owner always stays/, 409);

  // An admin who is demoted or leaves can't come back with a link they made.
  const own = await s.call(s.bo, "invite_member", OK);
  assert.equal((await s.call(s.bo, "remove_member", { member_id: "bo" })).leave, true);
  await s.call(s.bo, "remove_member", { member_id: "bo", ...OK });
  await refused(s.call(s.bo, "join_team", { invite: own.url, ...OK }), /doesn't work any more/, 404);
  assert.deepEqual(await s.call(s.bo, "list_teams"), []);
});

test("invites are stopped, replaced and run out", async () => {
  const s = await withBo(), cy = s.person("cy");
  const a = await s.call(s.ava, "invite_member", { email: "Cy@Example.com", ...OK }), b = await s.call(s.ava, "invite_member", { email: "cy@example.com", role: "read_only", ...OK });
  assert.equal(a.id, b.id, "inviting the same address again replaces its link");
  assert.equal(a.emailed, false);
  await refused(s.call(cy, "join_team", { invite: a.url, ...OK }), /doesn't work/, 404);
  assert.deepEqual((await s.call(s.ava, "list_teams"))[0].invites.map((i: any) => [i.email, i.role]), [["cy@example.com", "read_only"]]);
  await s.call(s.ava, "revoke_invite", { id: b.id });
  await refused(s.call(s.ava, "revoke_invite", { id: b.id }), /No such/, 404);
  await refused(s.call(cy, "join_team", { invite: b.url, ...OK }), /doesn't work/, 404);

  const old = await s.call(s.ava, "invite_member", OK);
  s.raw.exec("UPDATE team_invites SET expires_at = 1");
  await refused(s.call(cy, "join_team", { invite: old.url, ...OK }), /doesn't work/, 404);
  assert.deepEqual((await s.call(s.ava, "list_teams"))[0].invites, []);
  await tidyInvites(s.env);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM team_invites"), 0);
});

test("an invite with an address is emailed when emails are on, and the link works even if that fails", async () => {
  const s = setup({ RESEND_API_KEY: "k", EMAIL_FROM: "Booking <hi@book.test>", RESEND_API_URL: "https://mail.test" }), ava = s.person("ava", "Ava <b>Lee</b>");
  await s.call(ava, "create_team", { name: "Studio" });
  const sent: any[] = [];
  let down = false;
  globalThis.fetch = (async (_: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return down ? new Response("no", { status: 500 }) : Response.json({ id: "m" }); }) as typeof fetch;
  assert.equal((await s.call(ava, "invite_member", OK)).emailed, false);
  assert.equal(sent.length, 0, "a link with no address is only given back");
  const i = await s.call(ava, "invite_member", { email: "cy@example.com", ...OK });
  assert.equal(i.emailed, true);
  assert.ok(sent[0].text.includes(i.url) && sent[0].html.includes("Ava &#60;b&#62;Lee") && [sent[0].to].flat()[0] === "cy@example.com");
  down = true;
  const j = await s.call(ava, "invite_member", { email: "di@example.com", ...OK });
  assert.equal(j.emailed, false);
  assert.ok(j.url);
  down = false;
  for (let k = 0; k < 4; k++) await s.call(ava, "invite_member", { email: "cy@example.com", ...OK });
  await refused(s.call(ava, "invite_member", { email: "cy@example.com", ...OK }), /Too many invites/, 429);
});

test("someone in two teams says which one", async () => {
  const s = await withBo();
  const two = await s.call(s.ava, "create_team", { name: "Second" });
  await refused(s.call(s.ava, "invite_member", OK), /more than one team/);
  await s.call(s.ava, "rename_team", { team_id: two.id, name: "Two" });
  assert.deepEqual((await s.call(s.ava, "list_teams")).map((t: any) => t.name).sort(), ["Studio One", "Two"]);
  assert.equal((await s.call(s.ava, "delete_team", { team_id: two.id })).people, 1);
  await s.call(s.ava, "delete_team", { team_id: two.id, ...OK });
  assert.equal((await s.call(s.ava, "list_teams")).length, 1);
});

test("the invite page asks first, and survives signing in", async () => {
  const s = await withBo(), cy = s.person("cy", "Cy"), get = (path: string, headers = {}) => worker.fetch!(new Request(ORIGIN + path, { headers }) as any, s.env, {} as any) as Promise<Response>;
  await s.call(s.ava, "rename_team", { name: "A <b>team</b>" });
  const path = new URL((await s.call(s.ava, "invite_member", OK)).url).pathname, token = path.split("/").pop()!;
  const out = await get(path), html = await out.text();
  assert.equal(out.status, 200);
  assert.ok(html.includes("Sign in to join") && html.includes("A &#60;b&#62;team") && !html.includes("<b>team"));
  assert.match(out.headers.get("set-cookie")!, new RegExp(`^join_team=${token}; Path=/dashboard; HttpOnly`));
  assert.equal(out.headers.get("cache-control"), "no-store");

  const session = "owner_session=" + (await s.cookie(cy));
  const back = await get("/dashboard", { cookie: `${session}; join_team=${token}` });
  assert.deepEqual([back.status, back.headers.get("location")], [303, path]);
  assert.match(back.headers.get("set-cookie")!, /Max-Age=0/);
  assert.equal((await get("/dashboard", { cookie: "join_team=" + token })).headers.get("location"), "/login", "kept until they've signed in");

  assert.match(await (await get(path, { cookie: session })).text(), /Join the team<\/button>[^]*signed in as cy@example\.com/);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM team_members"), 2, "opening the page joins nobody");
  assert.match(await (await get(path, { cookie: "owner_session=" + (await s.cookie(s.ava)) })).text(), /already in this team/);
  assert.match(await (await get(path, { "sec-fetch-site": "cross-site" })).text(), /Opening your invite/);
  assert.equal((await get("/join/" + "x".repeat(43))).status, 404);
});

test("an account leaves its teams behind, and can't be deleted from under other people", async () => {
  const s = await withBo();
  assert.deepEqual(((await exportData(s.env, s.bo)) as any).teams.map((t: any) => [t.name, t.role]), [["Studio One", "member"]]);
  await refused(deleteAccount(s.env, s.ava), /Other people are in your team Studio One/, 409);
  await s.call(s.ava, "set_member_role", { member_id: "bo", role: "admin", ...OK });
  await s.call(s.bo, "invite_member", OK);
  await deleteAccount(s.env, s.bo);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM team_members"), 1);
  await s.call(s.ava, "invite_member", OK);
  await deleteAccount(s.env, s.ava);
  for (const t of ["teams", "team_members", "team_invites"]) assert.equal(s.n(`SELECT COUNT(*) AS n FROM ${t}`), 0, t);
});

test("on the hosted app teams live in the account service, which checks who may do what", async () => {
  const s = setup({ ACCOUNT_URL: "https://account.test", ACCOUNT_CLIENT_ID: "booking", ACCOUNT_CLIENT_SECRET: "app-secret" }), ava = s.person("ava");
  const calls: [string, Record<string, string>][] = [];
  let answer: Record<string, () => Response> = {};
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname, { client_id, client_secret, ...rest } = Object.fromEntries(new URLSearchParams(String(init.body)));
    assert.deepEqual([client_id, client_secret], ["booking", "app-secret"]);
    calls.push([path, rest]);
    return (answer[path] ?? base[path])();
  }) as typeof fetch;
  const base: Record<string, () => Response> = {
    "/memberships": () => Response.json({ teams: [{ id: "t_1", name: "Acme", role: "admin", owner_sub: "sub_ava" }] }),
    "/teams/members": () => Response.json({ members: [{ sub: "sub_ava", email: "ava@example.com", name: "", picture: "", role: "admin", joined_at: 1 }, { sub: "sub_x", email: "x@example.com", name: "Xi", picture: "", role: "member", joined_at: 2 }],
      invites: [{ id: "i_1", email: "cy@example.com", role: "member", expires_at: 1_900_000_000 }] }),
    "/teams": () => Response.json({ team: { id: "t_2", name: "New", role: "admin" } }),
    "/teams/invites": () => Response.json({ invite: { id: "i_2", email: "di@example.com", role: "member", expires_at: 1_900_000_000 } }),
    "/teams/role": () => Response.json({ sub: "sub_x", role: "admin" }),
    "/teams/remove": () => Response.json({ removed: true }),
  };
  const [t] = await s.call(ava, "list_teams");
  assert.deepEqual(calls[0], ["/memberships", { sub: "sub_ava" }]);
  assert.deepEqual(t.members.map((m: any) => [m.id, m.name, m.owner, m.you]), [["sub_ava", "ava@example.com", true, true], ["sub_x", "Xi", false, false]]);
  assert.equal(t.invites[0].expires_at, new Date(1_900_000_000_000).toISOString());
  assert.equal(t.team_page, "https://account.test/team?app=booking&team=t_1");

  await refused(s.call(ava, "invite_member", OK), /full email address/);
  const i = await s.call(ava, "invite_member", { email: "di@example.com", ...OK });
  assert.deepEqual([i.emailed, i.url], [true, undefined]);
  assert.deepEqual(calls.at(-1), ["/teams/invites", { team: "t_1", email: "di@example.com", role: "member", actor: "sub_ava" }]);
  await s.call(ava, "set_member_role", { member_id: "sub_x", role: "admin", ...OK });
  await s.call(ava, "remove_member", { member_id: "sub_x", ...OK });
  assert.deepEqual(calls.at(-1), ["/teams/remove", { team: "t_1", sub: "sub_x", actor: "sub_ava" }]);
  await refused(s.call(ava, "remove_member", { member_id: "sub_ava", ...OK }), /owner always stays/, 409);

  answer = { "/teams/invites": () => Response.json({ error: "no_seats" }, { status: 409 }), "/teams": () => Response.json({ error: "plan_required" }, { status: 403 }) };
  await refused(s.call(ava, "invite_member", { email: "di@example.com", ...OK }), /Every seat/, 409);
  await refused(s.call(ava, "create_team", { name: "New" }), /plan that comes with a team/, 402);
  answer = { "/memberships": () => Response.json({ error: "invalid_client" }, { status: 401 }) };
  await refused(s.call(ava, "list_teams"), /can't be reached right now/, 503);
  for (const tool of ["rename_team", "delete_team"]) await refused(s.call(ava, tool, { name: "x", ...OK }), /can't be .* yet/);
  await refused(s.call(ava, "join_team", { invite: "x", ...OK }), /invite email/);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM teams"), 0, "nothing is kept here");
});

test("an admin of another team can't stop this team's invite", async () => {
  const s = await withBo(), cy = s.person("cy", "Cy"), other = await s.call(cy, "create_team", { name: "Other" });
  const i = await s.call(s.ava, "invite_member", OK);
  await refused(s.call(cy, "revoke_invite", { team_id: other.id, id: i.id }), /No such/, 404);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM team_invites WHERE id = ?", i.id), 1);
});
