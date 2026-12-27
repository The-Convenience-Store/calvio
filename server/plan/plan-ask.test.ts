import { test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../test/owner.fake.ts";
import { planOf } from "./plan.ts";

// A booking page with text reminders wants the plan twice at once.
test("asked twice at once, a stale plan goes to Platform once, so a late failure can't write over the answer", async () => {
  let asked = 0;
  const allowance = async () => {
    if (++asked > 1) {
      await new Promise((r) => setTimeout(r, 20));
      throw new Error("away");
    }
    return { plan: "pro", limits: {}, status: "active" };
  };
  const s = setup({ ACCOUNT_URL: "https://account.test", APP_ID: "a", PLATFORM: { allowance } });
  const user = s.owner("ava");
  s.raw.prepare("UPDATE users SET account_sub = 's', plan_json = ?, plan_at = 0").run(JSON.stringify({ name: "Old", limits: {}, upgrade_url: null }));

  const both = await Promise.all([planOf(s.env, user), planOf(s.env, user)]);

  const kept = JSON.parse((s.raw.prepare("SELECT plan_json FROM users").get() as any).plan_json);
  assert.deepEqual([kept.name, kept.down], ["Pro", undefined]);
  assert.deepEqual(both.map((p) => p?.name), ["Pro", "Pro"]);
  assert.equal(asked, 1);
});
