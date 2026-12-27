// Owners open all day on a server of their own, and requests to it.
import { changed } from "./d1.fake.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import worker from "../index.ts";
import { runTool } from "../assistant/mcp.ts";

export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

/** Emails are accepted and go nowhere. */
export function setup(over: Record<string, unknown> = {}) {
  const raw = new DatabaseSync(":memory:"), dir = join(import.meta.dirname, "../../migrations");
  for (const f of readdirSync(dir).sort()) raw.exec(readFileSync(join(dir, f), "utf8"));
  const stmt = (sql: string, args: unknown[] = []): any => {
    const first = () => (raw.prepare(sql).get as Function)(...args) ?? null;
    const all = () => ({ results: (raw.prepare(sql).all as Function)(...args) });
    const run = () => ({ meta: { changes: changed(raw, sql, args) } });
    return { bind: (...a: unknown[]) => stmt(sql, a), first: async () => first(), all: async () => all(), run: async () => run(), now: () => (/^\s*SELECT/i.test(sql) ? all() : run()) };
  };
  // A batch is one transaction, with nothing else in between, as D1's is.
  const env: any = { DB: { prepare: (sql: string) => stmt(sql), batch: async (s: any[]) => { raw.exec("BEGIN"); try { const out = s.map((x) => x.now()); raw.exec("COMMIT"); return out; } catch (e) { raw.exec("ROLLBACK"); throw e; } } }, APP_NAME: "booking", LINK_KEY: "link-key", RESEND_API_KEY: "re_test", EMAIL_FROM: "Booking <hi@example.com>", ...over };
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => (new URL(String(input)).origin === "https://api.resend.com" ? Response.json({ id: "e" }) : before(input, init))) as typeof fetch;
  const insert = (table: string, row: Record<string, any>) => raw.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => "?")})`).run(...Object.values(row));
  const owner = (id: string) => {
    insert("users", { id, handle: id, name: "Ava Lee", email: id + "@example.com", timezone: "UTC" });
    for (let weekday = 0; weekday < 7; weekday++) insert("availability", { user_id: id, weekday, start_min: 0, end_min: 1440 });
    insert("webhooks", { id: "wh_" + id, user_id: id, url: "https://hooks.example.com/x", secret: "s", created_at: 0, events: JSON.stringify(["no_show", "guest_deleted"]) });
    return raw.prepare("SELECT * FROM users WHERE id = ?").get(id) as any;
  };
  const ctx = { waitUntil() {} } as any;
  const req = (path: string, init?: RequestInit) => worker.fetch(new Request("https://book.test" + path, { redirect: "manual", ...init }), env, ctx);
  const call = (u: any, tool: string, args: Record<string, unknown> = {}) => runTool(env, u, tool, args, false) as Promise<any>;
  const mails = (id: string, kind: string) => (raw.prepare("SELECT to_addr, mail FROM emails WHERE booking_id = ? AND id LIKE ? ORDER BY to_addr").all(id, kind + ":%") as any[]).map((m) => [m.to_addr, JSON.parse(m.mail).text] as const);
  return { raw, env, owner, req, call, mails, insert };
}
export const refused = (p: Promise<unknown>, message: RegExp, status = 409) => assert.rejects(p, (e: any) => { assert.match(e.message, message); assert.equal(e.status, status); return true; });
