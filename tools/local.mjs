// What the local runs share: an empty folder, no Cloudflare login, a free port, and one line for each check.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const app = resolve(process.argv[2] ?? join(import.meta.dirname, ".."));
export const wrangler = join(app, "node_modules/.bin/wrangler");
if (!existsSync(wrangler)) throw new Error(`No wrangler in ${app}/node_modules`);
mkdirSync(join(app, "apps/web/dist"), { recursive: true }); // the config names it; a build isn't needed to book

export const dir = mkdtempSync(join(tmpdir(), "calvio-run-"));
// Polling: two local servers find each other through a folder they watch, and a busy Mac drops its change notices.
export const env = { ...process.env, HOME: dir, WRANGLER_SEND_METRICS: "false", CI: "true", CHOKIDAR_USEPOLLING: "1" };
for (const k of Object.keys(env)) if (k.startsWith("CLOUDFLARE_") || k.startsWith("CF_")) delete env[k];
export const freePort = () => new Promise((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => done(p)); }); });

let failed = 0;
const servers = [];
export const logs = [];
export const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  got " + JSON.stringify(got)?.slice(0, 600)}`); if (!ok) failed++; };

/** Starts wrangler dev and waits until `url` answers. Another Worker keeps its own files: two servers on the same ones lock each other out. */
export async function serve(args, cwd, url) {
  const server = spawn(wrangler, ["dev", "--ip", "127.0.0.1", "--inspector-port", "0", "--persist-to", cwd === app ? dir : cwd, ...args], { cwd, env, detached: true });
  servers.push(server);
  for (const out of [server.stdout, server.stderr]) out.on("data", (d) => logs.push(String(d)));
  for (let i = 0; ; i++) {
    try { return await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(2000) }); }
    catch (e) { if (i > 80 || server.exitCode !== null) throw new Error("The server didn't start", { cause: e }); await new Promise((r) => setTimeout(r, 500)); }
  }
}

/** Stops what was started and removes the folder. */
async function stop() {
  for (const s of servers) if (s.pid && s.exitCode === null && s.signalCode === null) { process.kill(-s.pid, "SIGTERM"); await new Promise((r) => s.once("exit", r)); }
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
// The servers are detached, so they'd outlive a run that's cut off.
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => stop().finally(() => process.exit(1)));

/** Runs the checks, stops what was started, and exits 1 if any failed. */
export async function run(name, checks) {
  try { await checks(); } catch (e) { check(e.message, false, logs.join("").slice(-600)); }
  await stop();
  console.log(failed ? `${name}: ${failed} failed` : `${name}: passed`);
  process.exit(failed ? 1 : 0);
}
