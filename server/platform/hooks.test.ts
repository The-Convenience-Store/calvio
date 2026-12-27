// What Platform calls on the hosted app before and while an account is deleted.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as P from "./hooks.ts";
import { setup } from "../test/owner.fake.ts";

test("a delete from Platform that has to wait closes the pages, and asking first changes nothing", async () => {
  const s = setup({ APP_NAME: "Calvio" }), ava = s.owner("ava");
  s.owner("bo");
  s.raw.exec("UPDATE users SET account_sub = 'u_acc_1' WHERE id = 'ava'");
  await s.call(ava, "create_event_type", { slug: "coach", title: "Coaching", minutes: 30 });
  s.raw.exec("INSERT INTO teams (id, name, owner_id, created_at) VALUES ('t1', 'Studio', 'ava', 0); INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES ('t1', 'ava', 'admin', 0), ('t1', 'bo', 'member', 0)");
  const live = () => (s.raw.prepare("SELECT COUNT(*) AS n FROM event_types WHERE active = 1").get() as any).n;
  assert.equal((await P.mayDelete(s.env, "u_acc_1")).ok, false);
  assert.equal(live(), 1);
  assert.deepEqual(await P.mayDelete(s.env, "u_nobody"), { ok: true });
  s.raw.exec("INSERT INTO team_suspended (team_id, member, at) VALUES ('t_1', 'u_acc_1', 1)");
  assert.deepEqual(await P.deleteUser(s.env, "u_acc_1"), { done: false, retryAfterSeconds: 3600 });
  assert.equal((s.raw.prepare("SELECT COUNT(*) AS n FROM team_suspended").get() as any).n, 1, "a suspension holds until the account is gone");
  assert.equal(live(), 0);
});

test("an owner with nobody else in their team may delete, and asking leaves the account as it was", async () => {
  const s = setup();
  s.owner("ava");
  s.raw.exec("UPDATE users SET account_sub = 'u_acc_1'");
  assert.deepEqual(await P.mayDelete(s.env, "u_acc_1"), { ok: true });
  assert.equal((s.raw.prepare("SELECT COUNT(*) AS n FROM users WHERE account_sub = 'u_acc_1'").get() as any).n, 1);
  assert.equal((s.raw.prepare("SELECT COUNT(*) AS n FROM gone_subs").get() as any).n, 0);
});

test("the reason on Platform's delete page names the app and cuts a long name to fit 200 characters", async () => {
  const s = setup({ APP_NAME: "Calvio" });
  s.owner("ava");
  s.owner("bo");
  s.raw.exec("UPDATE users SET account_sub = 'u_acc_1' WHERE handle = 'ava'");
  const ids = s.raw.prepare("SELECT id FROM users ORDER BY handle").all().map((u: any) => u.id);
  s.raw.prepare("INSERT INTO teams (id, name, owner_id, created_at) VALUES ('t1', ?, ?, 0)").run("\u{1F600}".repeat(200), ids[0]);
  for (const id of ids) s.raw.prepare("INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES ('t1', ?, 'admin', 0)").run(id);
  const asked = await P.mayDelete(s.env, "u_acc_1"), reason = asked.ok ? "" : asked.reason;
  assert.match(reason, /^Other people are in your Calvio team \u{1F600}+\u2026\. In Calvio, remove them or delete the team first\.$/u);
  assert.ok(reason.length <= 200, String(reason.length));
});
