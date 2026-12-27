// Puts Calvio on the user's own Cloudflare account, or gives a server its Google client.
//   npm run setup:cloud              first run sets everything up; later runs update the same server
//   npm run setup:google [-- --local]
// Settings it makes are kept in wrangler.deploy.toml and .cloud.json, both git-ignored.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const CONFIG = "wrangler.deploy.toml";
const STATE = ".cloud.json";
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const env = () => (state.accountId ? { ...process.env, CLOUDFLARE_ACCOUNT_ID: state.accountId } : process.env);
const wrangler = (args, opts = {}) => execFileSync(npx, ["wrangler", ...args], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], env: env(), ...opts });
const run = (cmd, args) => { const r = spawnSync(cmd, args, { stdio: "inherit", env: env() }); if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed`); };
const say = (s) => console.log(s);

function ask(question, { hidden = false, fallback = "" } = {}) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  // Hidden: print the question once and nothing after it, since readline redraws the whole line on every edit key.
  if (hidden) { process.stdout.write(question); rl._writeToOutput = () => {}; }
  return new Promise((done) => rl.question(hidden ? "" : question, (a) => { rl.close(); if (hidden) say(""); done(a.trim() || fallback); }));
}

const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
const save = () => { writeFileSync(STATE, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 }); chmodSync(STATE, 0o600); };

/** wrangler.toml without the store's own hosted copies, pointed at this account's database, bucket and address. */
export function deployConfig(base, { name, databaseId, bucket, appUrl }) {
  let t = base.split(/\n# The store's hosted copies/)[0];
  t = t.replace(/^name = ".*"$/m, `name = "${name}"`)
    .replace(/database_name = ".*"/, `database_name = "${name}"`)
    .replace(/database_id = ".*"/, `database_id = "${databaseId}"`);
  t = bucket ? t.replace(/bucket_name = ".*"/, `bucket_name = "${bucket}"`) : t.replace(/\n# Owner photos[^\n]*\n\[\[r2_buckets\]\]\n[^\n]*\n[^\n]*\n/, "\n");
  if (appUrl) t = t.replace(/\[vars\]\n/, `[vars]\nAPP_URL = "${appUrl}"\n`);
  return t;
}

async function cloud() {
  let who = "";
  try { who = wrangler(["whoami"]); if (/not authenticated/i.test(who)) throw 0; }
  catch { say("Sign in to Cloudflare in the browser window that opens."); run(npx, ["wrangler", "login"]); who = wrangler(["whoami"]); }
  // One Cloudflare login can reach several accounts: pick one once and keep it.
  const accounts = [...who.matchAll(/│\s*([^│\n]+?)\s*│\s*([0-9a-f]{32})\s*│/g)].map((m) => ({ name: m[1], id: m[2] }));
  if (!state.accountId && !process.env.CLOUDFLARE_ACCOUNT_ID && accounts.length > 1) {
    accounts.forEach((a, i) => say(`  ${i + 1}. ${a.name}`));
    const pick = accounts[Number(await ask("Which Cloudflare account? [1]: ", { fallback: "1" })) - 1];
    if (!pick) throw new Error("Pick one of the numbers shown.");
    state.accountId = pick.id; save();
  }

  if (!state.name) {
    const name = (await ask("Name for your server [calvio]: ", { fallback: "calvio" })).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(name)) throw new Error("Use lowercase letters, digits and dashes.");
    state.name = name;
  }
  const { name } = state;

  const find = () => JSON.parse(wrangler(["d1", "list", "--json"])).find((d) => d.name === name);
  if (!find()) { say(`Making the database ${name}…`); wrangler(["d1", "create", name]); }
  state.databaseId = find().uuid;

  if (!state.bucket) {
    try { wrangler(["r2", "bucket", "create", `${name}-photos`]); state.bucket = `${name}-photos`; }
    catch (e) {
      if (/already exists|already own/i.test(String(e.stderr))) state.bucket = `${name}-photos`;
      else { state.bucket = null; say("Photo storage (R2) isn't turned on for this Cloudflare account, so profile photos stay off. Turn on R2 in the Cloudflare dashboard and run this again to add them."); }
    }
  }
  save();

  const write = () => writeFileSync(CONFIG, deployConfig(readFileSync("wrangler.toml", "utf8"), { ...state, appUrl: state.url }));
  write();
  say("Building the app…");
  run(npx, ["vite", "build", "--logLevel", "warn"]);
  say("Setting up the database…");
  wrangler(["d1", "migrations", "apply", "DB", "--remote", "--config", CONFIG], { input: "y\n" });
  const deploy = () => wrangler(["deploy", "--config", CONFIG]);
  const out = deploy();
  const url = out.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/)?.[0];
  if (!url) throw new Error("Deployed, but couldn't read the address. Find it in the Cloudflare dashboard under Workers.");
  if (state.url !== url) { state.url = url; save(); write(); deploy(); }

  if (!state.secretsSet) {
    const handle = (await ask("Your link name, like sam for /sam/intro: ")).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(handle)) throw new Error("A link name is 3 to 30 lowercase letters, digits or dashes, not starting or ending with a dash.");
    const secrets = { OWNER_TOKEN: randomBytes(32).toString("base64url"), TOKEN_KEY: randomBytes(32).toString("hex"), LINK_KEY: randomBytes(32).toString("base64url") };
    secrets.OWNER_HANDLE = handle;
    putSecrets(secrets);
    state.setupCode = secrets.OWNER_TOKEN; state.secretsSet = true; save();
  }

  say(`\nYour server is live at ${state.url}`);
  say(`Open it and enter the setup code once: ${state.setupCode}`);
  say(`(The code is also kept in ${STATE}.) Run this again any time to update the server.`);
  say("For Google Calendar and Meet, run: npm run setup:google");
}

function putSecrets(secrets) {
  const dir = mkdtempSync(join(tmpdir(), "calvio-"));
  const file = join(dir, "secrets.json");
  try { writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 }); wrangler(["secret", "bulk", file, "--config", CONFIG]); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

async function google() {
  const local = process.argv.includes("--local");
  if (!local && !existsSync(CONFIG)) throw new Error("Run npm run setup:cloud first, or add --local for the server on this computer.");
  const id = await ask("Google client ID: ");
  const secret = await ask("Google client secret (hidden): ", { hidden: true });
  if (!/\.apps\.googleusercontent\.com$/.test(id) || !secret) throw new Error("That doesn't look like a Google web client ID and secret.");
  if (local) {
    const file = ".dev.vars";
    if (!existsSync(file)) throw new Error("Copy .dev.vars.example to .dev.vars first.");
    const kept = readFileSync(file, "utf8").split("\n").filter((l) => !/^GOOGLE_CLIENT_(ID|SECRET)=/.test(l));
    if (!kept.some((l) => l.startsWith("TOKEN_KEY="))) kept.push(`TOKEN_KEY=${randomBytes(32).toString("hex")}`);
    writeFileSync(file, [...kept.filter(Boolean), `GOOGLE_CLIENT_ID=${id}`, `GOOGLE_CLIENT_SECRET=${secret}`].join("\n") + "\n");
    chmodSync(file, 0o600);
    say("Saved. Restart the local server, then connect Google Calendar from the dashboard.");
  } else {
    putSecrets({ GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret });
    say(`Saved. Open ${state.url ?? "your server"} and connect Google Calendar.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const task = { cloud, google }[process.argv[2]];
  if (!task) { say("Use: npm run setup:cloud or npm run setup:google"); process.exit(1); }
  task().catch((e) => { console.error(String(e.stderr || e.message || e).trim()); process.exit(1); });
}
