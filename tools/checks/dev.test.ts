import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Runs the real tools/dev.mjs with stand-ins for Vite and Wrangler. The server starts a process of its own, as Wrangler does. */
function dev(watch: string, server: string) {
  const dir = mkdtempSync(join(tmpdir(), "calvio-dev-"));
  const put = (name: string, code: string) => {
    mkdirSync(join(dir, "node_modules", name), { recursive: true });
    writeFileSync(join(dir, "node_modules", name, "package.json"), JSON.stringify({ name, type: "module", exports: "./index.js" }));
    writeFileSync(join(dir, "node_modules", name, "index.js"), code);
  };
  try {
    cpSync("tools/dev.mjs", join(dir, "tools/dev.mjs"));
    put("vite", `import { existsSync } from "node:fs";
      export async function build(o) {
        process.env.NODE_ENV = "production";
        if (!o?.build?.watch) return;
        while (!existsSync("started.json")) await new Promise((r) => setTimeout(r, 20));
        ${watch}
      }`);
    put("wrangler", `import { spawn } from "node:child_process"; import { renameSync, writeFileSync } from "node:fs";
      const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], { stdio: "ignore" });
      process.on("SIGTERM", () => { child.kill(); process.exit(0); });
      writeFileSync("part.json", JSON.stringify({ pids: [process.pid, child.pid], args: process.argv.slice(2), mode: process.env.NODE_ENV ?? null }));
      renameSync("part.json", "started.json");
      ${server}
      setTimeout(() => {}, 20000);`);
    const env = { ...process.env };
    delete env.NODE_ENV;
    const run = spawnSync(process.execPath, ["tools/dev.mjs", "--port", "8799"], { cwd: dir, env, encoding: "utf8", timeout: 15000 });
    return { status: run.status, err: run.stderr, ...JSON.parse(readFileSync(join(dir, "started.json"), "utf8")) as { pids: number[]; args: string[]; mode: string | null } };
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}
const running = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** A stopped process can take a moment to go. */
async function gone(pids: number[]) {
  for (let i = 0; i < 50 && pids.some(running); i++) await new Promise((r) => setTimeout(r, 100));
  return !pids.some(running);
}

test("npm run dev ends when the server ends, with the server's own exit code", async () => {
  const r = dev("", "child.kill(); child.on('exit', () => process.exit(3));");
  assert.equal(r.status, 3, r.err);
  assert.deepEqual(r.args, ["dev", "--test-scheduled", "--port", "8799"]);
  assert.equal(r.mode, null, "Vite's production mode reached the server");
  assert.ok(await gone(r.pids));
});

test("npm run dev stops the server, and what the server started, when the watcher fails", async () => {
  const r = dev("throw new Error('watcher broke');", "");
  assert.match(r.err, /watcher broke/);
  assert.notEqual(r.status, 0);
  assert.ok(await gone(r.pids), "something is still running");
});
