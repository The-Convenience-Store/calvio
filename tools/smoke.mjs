// One real run on local D1: book, the same time twice, move, cancel. Unit tests use node:sqlite, which counts changes differently.
// npm run smoke [-- /path/to/another/calvio]   (made-up people, its own empty database, no Cloudflare login, nothing online)
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, check, dir, env, freePort, run, serve, wrangler } from "./local.mjs";

const port = await freePort(), base = `http://127.0.0.1:${port}`;
let cookie = "";
async function call(path, body) {
  const r = await fetch(base + path, { method: body ? "POST" : "GET", body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000), headers: { "content-type": "application/json", origin: base, cookie } });
  cookie ||= r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const text = await r.text();
  try { return { ...JSON.parse(text), status: r.status }; } catch { return { status: r.status }; }
}
async function must(path, body) {
  const r = await call(path, body);
  if (r.status >= 300) throw new Error(`${path} ${body?.tool ?? ""} answered ${r.status} ${r.error ?? ""}`);
  return r;
}
const tool = (name, args) => must("/api/action", { tool: name, args });

await run("SMOKE", async () => {
  // Every migration in one call: applying them one by one takes most of a minute.
  const sql = join(dir, "all.sql"), from = join(app, "apps/server/migrations");
  writeFileSync(sql, readdirSync(from).filter((f) => f.endsWith(".sql")).sort().map((f) => readFileSync(join(from, f), "utf8")).join("\n;\n"));
  execFileSync(wrangler, ["d1", "execute", "DB", "--local", "--persist-to", dir, "--file", sql, "-y"], { cwd: app, env, stdio: "ignore" });
  // The files a build puts there by copying, so this runs without one.
  cpSync(join(app, "apps/web/public"), join(app, "apps/web/dist/app"), { recursive: true }); copyFileSync(join(app, "apps/web/_headers"), join(app, "apps/web/dist/_headers"));
  await serve(["--port", String(port), "--var", "OWNER_TOKEN:smoke-setup-code", "--var", "LINK_KEY:smoke-link-key", "--var", "TOKEN_KEY:" + "11".repeat(32)], app, base + "/login");

  const file = async (path) => { const r = await fetch(base + "/app/" + path, { redirect: "manual" }); await r.arrayBuffer(); return { status: r.status, kept: r.headers.get("cache-control") }; };
  const font = await file("fonts/inter-tight-latin.woff2"), icon = await file("favicon.svg");
  check("fonts and icons are kept for a day", [font, icon].every((f) => f.status === 200 && f.kept === "public, max-age=86400"), { font, icon });
  // An open page may ask for a file an update has replaced. Were that answer kept, going back to the old version would leave it broken.
  for (const path of ["assets/gone-abc123.js", "fonts/gone.woff2"]) { const gone = await file(path); check(`a file that's gone is a 404 nobody keeps: ${path}`, gone.status === 404 && gone.kept === "no-store", gone); }
  for (const path of ["/app", "/app/", "/app/index", "/app/index.html", "/%61pp/", "//app/index.html"]) { const page = await fetch(base + path); check(`the app's page never goes out unfilled: ${path}`, !(await page.text()).includes("%CONFIG%"), page.status); }

  await must("/auth/setup", { code: "smoke-setup-code", name: "Smoke Host", email: "host@example.com", password: "smoke-only-password" });
  await tool("update_profile", { handle: "smoke" });
  await tool("create_event_type", { title: "Quick chat", slug: "chat", minutes: 30 });
  await tool("set_availability", { confirm: true, windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 540, endMin: 1020 })) });
  const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10) + "T00:00:00Z";
  const open = async () => (await must(`/api/slots?handle=smoke&slug=chat&from=${day}&days=1`)).slots;
  const [a, b, c] = (await open()).filter((_, i) => i % 3 === 0);
  const book = (start, who) => call("/api/book", { handle: "smoke", slug: "chat", start, name: who, email: who.toLowerCase() + "@example.com" });
  const held = async () => (await tool("list_bookings", {})).result.filter((x) => x.status === "confirmed").length;

  const first = await book(a, "Lina");
  check("book answers 201", first.status === 201, first);
  const again = await book(a, "Omar");
  check("the same time again is refused", again.status >= 400 && again.status < 500, again);
  const both = (await Promise.all([book(c, "Ravi"), book(c, "Meera")])).map((r) => r.status);
  check("the same time at once books one", both.filter((s) => s === 201).length === 1 && both.every((s) => s < 500), both);
  check("two bookings are saved, not more", (await held()) === 2, await held());
  const token = first.manage_url?.split("/").pop();
  const moved = await call(`/api/manage/${token}/reschedule`, { start: b });
  check("move", moved.status === 200, moved);
  check("the old time is open again", (await open()).includes(a), a);
  const cancelled = await call(`/api/manage/${token}/cancel`, {});
  check("cancel", cancelled.status === 200 && (await held()) === 1, cancelled);
  check("the cancelled time is open again", (await open()).includes(b), b);
});
