import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const toml = readFileSync(new URL("../../wrangler.toml", import.meta.url), "utf8");
const workflow = readFileSync(new URL("../../.github/workflows/booking-deploy.yml", import.meta.url), "utf8");

/** The shell script of the step whose name starts with this. */
const scriptOf = (name: string) => {
  const step = workflow.slice(workflow.indexOf("- name: " + name) + 1).split("\n      - ")[0];
  return step.slice(step.indexOf("run: |\n") + 7);
};

test("only staging and main can deploy, even when run by hand", () => {
  assert.match(workflow, /^ {4}if: github\.ref_name == 'staging' \|\| github\.ref_name == 'main'$/m);
});

test("deploys to the same target wait for each other", () => {
  assert.match(workflow, /group: booking-deploy-\$\{\{ github\.ref_name == 'main' && 'production' \|\| 'staging' \}\}/);
});

test("the Cloudflare token reaches only the check and the wrangler steps, and actions are pinned", () => {
  const steps = workflow.slice(workflow.indexOf("    steps:")).split(/\n {6}- /);
  for (const s of steps) if (s.includes("secrets.CLOUDFLARE_API_TOKEN")) assert.match(s, /id: ready|npx wrangler/);
  assert.ok(!workflow.slice(0, workflow.indexOf("    steps:")).includes("secrets."));
  for (const [, ref] of workflow.matchAll(/uses: \S+@(\S+)/g)) assert.match(ref, /^[0-9a-f]{40}$/);
});

test("staging isn't deployed without its own address, and production keeps the one it has", () => {
  const script = scriptOf("Fill in the database id");
  const fill = (TARGET: string, APP_URL: string, ACCOUNT_URL = "https://account.example") => {
    const cwd = mkdtempSync(join(tmpdir(), "deploy-"));
    copyFileSync(new URL("../../wrangler.toml", import.meta.url), join(cwd, "wrangler.toml"));
    execFileSync("sh", ["-ec", script], { cwd, env: { PATH: process.env.PATH, TARGET, APP_URL, D1_DATABASE_ID: "db1", ACCOUNT_URL }, stdio: "pipe" });
    return [...readFileSync(join(cwd, "wrangler.deploy.toml"), "utf8").matchAll(/^(?:ACCOUNT|APP)_URL = "(.*)"$/gm)].map((m) => m[1]);
  };
  const [account, staging, realAccount, production] = fill("staging", "https://book.example");
  assert.deepEqual([account, staging], ["https://account.example", "https://book.example"]);
  for (const url of [realAccount, production]) assert.match(url, /^https:/);
  const says = (words: string) => (e: { stdout: Buffer }) => e.stdout.includes(words);
  for (const bad of ["", "book.example", "see https://book.example", "http://book.example", "https://book.example/", "https://book.example.", "https://.", "https://book.example\nhttps://other.example"]) {
    assert.throws(() => fill("staging", bad), says("Set the APP_URL secret"), bad);
    assert.throws(() => fill("staging", "https://book.example", bad), says("Set the ACCOUNT_URL secret"), bad);
  }
  assert.throws(() => fill("staging", "https://account.example"), says("are the same"));
  assert.throws(() => fill("staging", production), says("production's address"));
  assert.throws(() => fill("staging", "https://book.example", realAccount), says("production's address"));
  for (const any of ["", "https://a|b", "https://book.example\n"]) assert.deepEqual(fill("production", any, any).slice(2), [realAccount, production], any);
});

test("the server runs beside the database only where whoever deploys says so", () => {
  const fill = (TARGET: string, PLACEMENT_REGION?: string) => {
    const cwd = mkdtempSync(join(tmpdir(), "deploy-"));
    copyFileSync(new URL("../../wrangler.toml", import.meta.url), join(cwd, "wrangler.toml"));
    execFileSync("sh", ["-ec", scriptOf("Fill in the database id")], { cwd, stdio: "pipe",
      env: { PATH: process.env.PATH, TARGET, APP_URL: "https://book.example", ACCOUNT_URL: "https://account.example", D1_DATABASE_ID: "db1", ...(PLACEMENT_REGION !== undefined && { PLACEMENT_REGION }) } });
    return readFileSync(join(cwd, "wrangler.deploy.toml"), "utf8");
  };
  assert.doesNotMatch(toml, /^\[.*placement\]|^region = /m);
  for (const none of [undefined, ""]) assert.doesNotMatch(fill("staging", none), /placement\]/);
  for (const target of ["staging", "production"]) assert.ok(fill(target, "aws:eu-west-1").endsWith(`\n[env.${target}.placement]\nregion = "aws:eu-west-1"\n`), target);
  for (const bad of ["Europe", "aws:", "aws:eu west", 'aws:x"\nname = "y', "aws:x\naws:y"]) assert.throws(() => fill("staging", bad), (e: { stdout: Buffer }) => e.stdout.includes("PLACEMENT_REGION"), bad);
});

test("nothing changes before the database, Platform's keys and both secrets are right", () => {
  assert.ok(workflow.indexOf("- name: Check the database and the keys") < workflow.indexOf("d1 migrations apply"));
  const cwd = mkdtempSync(join(tmpdir(), "deploy-")), key = { kty: "EC", crv: "P-256", kid: "k", x: "x", y: "y" };
  copyFileSync(new URL("../../wrangler.toml", import.meta.url), join(cwd, "wrangler.deploy.toml"));
  // Stands in for wrangler: an account with both databases, and the secrets in $HAS, or no Worker yet when it is empty.
  writeFileSync(join(cwd, "npx"), `#!/bin/sh\ncase "$*" in *"d1 list"*) echo '[{"uuid":"s1","name":"booking-staging"},{"uuid":"p1","name":"booking"}]' ;; *"secret list"*) [ -n "$HAS" ] || exit 1; echo "$HAS" ;; esac\n`, { mode: 0o755 });
  const check = (TARGET: string, D1_DATABASE_ID: string, over: Record<string, string> = {}) =>
    execFileSync("sh", ["-ec", scriptOf("Check the database and the keys")], { cwd, stdio: "pipe", env: { PATH: cwd + ":" + process.env.PATH, TARGET, D1_DATABASE_ID, PLATFORM_JWKS: JSON.stringify({ keys: [key] }), HAS: '[{"name":"TOKEN_KEY"},{"name":"LINK_KEY"}]', ...over } });
  const says = (words: string) => (e: { stdout: Buffer }) => e.stdout.includes(words);
  check("staging", "s1"); check("production", "p1");
  for (const [target, id] of [["staging", "p1"], ["production", "s1"], ["staging", "SET_BY_DEPLOY"], ["staging", "local"]]) assert.throws(() => check(target, id), says("isn't the id of the booking"), target + " " + id);
  const good = JSON.stringify({ keys: [key] });
  for (const bad of ["{}", "", '{"keys":[]}', "keys", good + good, JSON.stringify({ keys: { a: key } }), JSON.stringify({ keys: [key, { kty: "oct", kid: "s", k: "secret" }] }), JSON.stringify({ keys: [{ ...key, kty: "RSA" }] }), JSON.stringify({ keys: [{ ...key, crv: "P-384" }] }), JSON.stringify({ keys: [{ ...key, x: undefined }] }), JSON.stringify({ keys: [{ ...key, kid: undefined }] }), JSON.stringify({ keys: [{ ...key, d: "private" }] })]) assert.throws(() => check("staging", "s1", { PLATFORM_JWKS: bad }), says("PLATFORM_JWKS must be"), bad);
  for (const name of ["TOKEN_KEY", "LINK_KEY"]) assert.throws(() => check("staging", "s1", { HAS: `[{"name":"${name}"}]` }), says(`Set the ${name === "TOKEN_KEY" ? "LINK_KEY" : "TOKEN_KEY"} secret`));
  assert.throws(() => check("staging", "s1", { HAS: "" }), says("Set the TOKEN_KEY secret"), "a first deploy");
  assert.throws(() => check("staging", "s1", { HAS: '[{"name":"OLD_TOKEN_KEY"},{"name":"LINK_KEY"}]' }), says("Set the TOKEN_KEY secret"));
});

test("the last check asks the target's own addresses, production's too", () => {
  const cwd = mkdtempSync(join(tmpdir(), "deploy-"));
  copyFileSync(new URL("../../wrangler.toml", import.meta.url), join(cwd, "wrangler.deploy.toml"));
  mkdirSync(join(cwd, "tools")); writeFileSync(join(cwd, "tools/check-app.sh"), 'echo "$1 $2"');
  const asked = (TARGET: string) => execFileSync("sh", ["-ec", scriptOf("Check the app answers")], { cwd, env: { PATH: process.env.PATH, TARGET }, encoding: "utf8" }).trim();
  assert.equal(asked("staging"), "SET_BY_DEPLOY SET_BY_DEPLOY");
  assert.match(asked("production"), /^https:\S+ https:\/\/account\.\S+$/);
});

// Platform's entry has these same values. If one changes here alone, nobody can sign in.
test("each hosted copy gives Platform the ids it knows, whatever the app is called", () => {
  const hosted = toml.slice(toml.indexOf("[env.staging]"));
  const all = (key: string) => [...hosted.matchAll(new RegExp(`^${key} = .*"(.+)"`, "gm"))].map((m) => m[1]);
  assert.deepEqual([all("APP_ID"), all("props")], [["booking", "booking"], ["booking", "booking"]]);
  assert.deepEqual(all("APP_AUDIENCE"), Array(2).fill("https://booking.theconveniencestore.ai"));
  assert.deepEqual(all("ACCOUNT_CLIENT_ID"), ["booking-web-staging", "booking-web"]);
  assert.deepEqual(all("name"), ["booking-api-staging", "booking-api"]);
  assert.deepEqual(all("service"), ["platform-metering-staging", "platform-metering"]);
});

test("the code doesn't go on when the database lacks a trigger the migrations create", () => {
  const step = "Check the database has every trigger", at = (words: string) => workflow.indexOf(words);
  assert.ok(at("d1 migrations apply") < at("- name: " + step) && at("- name: " + step) < at("run: npx wrangler deploy"));
  const root = new URL("../..", import.meta.url), cwd = mkdtempSync(join(tmpdir(), "deploy-"));
  cpSync(new URL("tools/check-triggers.mjs", root), join(cwd, "tools/check-triggers.mjs"));
  cpSync(new URL("apps/server/migrations", root), join(cwd, "apps/server/migrations"), { recursive: true });
  // Stands in for wrangler, answering with the triggers named in $HAS, or failing when it is unset.
  writeFileSync(join(cwd, "npx"), `#!/bin/sh\n[ -n "$HAS" ] || exit 1\necho "$HAS"\n`, { mode: 0o755 });
  const has = (...names: string[]) => JSON.stringify([{ results: names.map((name) => ({ name })), success: true }]);
  const check = (HAS: string) => execFileSync("sh", ["-ec", scriptOf(step)], { cwd, stdio: "pipe", env: { PATH: cwd + ":" + process.env.PATH, TARGET: "production", HAS } });
  const says = (words: string) => (e: { stdout: Buffer }) => e.stdout.includes(words);
  const all = ["booking_hosts_joined", "booking_hosts_moved"];
  check(has(...all, "one_made_by_hand"));
  for (const gone of all) assert.throws(() => check(has(...all.filter((n) => n !== gone))), says(`lacks the trigger ${gone}.`), gone);
  assert.throws(() => check(has()), says("booking_hosts_joined, booking_hosts_moved"));
  for (const unread of ["", "not an answer", "[]", "{}"]) assert.throws(() => check(unread), undefined, unread);
  // A later step that drops one, or the table it's on, takes it off the list; one that adds puts it on.
  writeFileSync(join(cwd, "apps/server/migrations/9001_later.sql"), "-- DROP TRIGGER booking_hosts_moved;\nDROP TRIGGER booking_hosts_joined;\nCREATE TABLE t (a);\nCREATE TRIGGER t_new AFTER INSERT ON t BEGIN SELECT 1; END;\n");
  check(has("booking_hosts_moved", "t_new"));
  assert.throws(() => check(has("booking_hosts_moved")), says("lacks the trigger t_new."));
  writeFileSync(join(cwd, "apps/server/migrations/9002_later.sql"), "DROP TABLE t;\n");
  check(has("booking_hosts_moved"));
});
