import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error plain JS script
import { deployConfig } from "../../../tools/setup.mjs";

const base = readFileSync(new URL("../../../wrangler.toml", import.meta.url), "utf8");

test("setup:cloud config points at the account's own database and drops the store's hosted copies", () => {
  const t = deployConfig(base, { name: "sam-cal", databaseId: "abc-123", bucket: "sam-cal-photos", appUrl: "https://sam-cal.sample-q7x.workers.dev" });
  assert.match(t, /^name = "sam-cal"$/m);
  assert.match(t, /database_id = "abc-123"/);
  assert.match(t, /bucket_name = "sam-cal-photos"/);
  assert.match(t, /APP_URL = "https:\/\/sam-cal\.sample-q7x\.workers\.dev"/);
  assert.doesNotMatch(t, /env\.staging|ACCOUNT_URL/);
});

test("setup:cloud config runs without photos when R2 is off", () => {
  const t = deployConfig(base, { name: "a", databaseId: "d", bucket: null });
  assert.doesNotMatch(t, /r2_buckets/);
  assert.match(t, /\[assets\]/);
  assert.doesNotMatch(t, /APP_URL/);
});
