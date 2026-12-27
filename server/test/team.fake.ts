// A team of made-up people on an in-memory database, for the team tests.
import { changed } from "./d1.fake.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import worker from "../index.ts";
import { runTool } from "../assistant/mcp.ts";

export const ORIGIN = "https://book.test";

/** Ava's team, Studio One, with Bo and Cy. Everyone is open 9 to 17 every day, in UTC unless said. */
export async function setup({ zones = {} as Record<string, string>, ...over }: Record<string, any> = {}) {
  const raw = new DatabaseSync(":memory:"), dir = join(import.meta.dirname, "../../migrations");
  for (const f of readdirSync(dir).sort()) raw.exec(readFileSync(join(dir, f), "utf8"));
  raw.exec("PRAGMA foreign_keys = ON");
  const stmt = (sql: string, args: unknown[] = []): any => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async () => (raw.prepare(sql).get as Function)(...args) ?? null,
    all: async () => ({ results: (raw.prepare(sql).all as Function)(...args) }),
    run: async () => ({ meta: { changes: changed(raw, sql, args) } }),
    now: () => (/^\s*SELECT/i.test(sql) ? { results: (raw.prepare(sql).all as Function)(...args) } : { meta: { changes: changed(raw, sql, args) } }),
  });
  // A batch is one transaction, with nothing else in between.
  const env: any = { DB: { prepare: (sql: string) => stmt(sql), batch: async (s: any[]) => { raw.exec("BEGIN"); try { const out = s.map((x) => x.now()); raw.exec("COMMIT"); return out; } catch (e) { raw.exec("ROLLBACK"); throw e; } } },
    APP_NAME: "booking", LINK_KEY: "link-key", origin: ORIGIN, ...over };
  const person = (id: string, name: string) => {
    raw.prepare("INSERT INTO users (id, handle, name, email, timezone, account_sub) VALUES (?, ?, ?, ?, ?, ?)").run(id, id, name, id + "@example.com", zones[id] ?? "UTC", "sub_" + id);
    for (let d = 0; d < 7; d++) raw.prepare("INSERT INTO availability (user_id, weekday, start_min, end_min) VALUES (?, ?, 540, 1020)").run(id, d);
    return raw.prepare("SELECT * FROM users WHERE id = ?").get(id) as any;
  };
  const call = (u: any, tool: string, args: Record<string, unknown> = {}) => runTool(env, u, tool, tool.endsWith("_event_type") && (args.location || args.write_calendar !== undefined || args.requires_approval === false) ? { confirm: true, ...args } : args, false) as Promise<any>;
  const n = (sql: string, ...a: any[]) => (raw.prepare(sql).get(...a) as any).n as number;
  const ava = person("ava", "Ava"), bo = person("bo", "Bo"), cy = person("cy", "Cy"), out = person("out", "Olga");
  const web = async (path: string, body?: unknown) => {
    const res = await worker.fetch(new Request(ORIGIN + path, body ? { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "cf-connecting-ip": crypto.randomUUID() } } : { headers: { "cf-connecting-ip": crypto.randomUUID() } }), env, { waitUntil() {} } as any);
    const text = await res.text();
    return { status: res.status, text, json: text.startsWith("{") ? JSON.parse(text) : null };
  };
  let t = { id: "t_hosted", name: "Studio One" };
  if (!over.ACCOUNT_URL) {
    t = await call(ava, "create_team", { name: "Studio One" });
    for (const id of ["bo", "cy"]) raw.prepare("INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)").run(t.id, id, Date.now());
  }
  const make = (args: Record<string, unknown> = {}) => call(ava, "create_event_type", { team_id: t.id, slug: "intro", title: "Intro", minutes: 60, host_ids: ["ava", "bo", "cy"], ...args });
  let g = 0;
  const reserve = (start: number, more: Record<string, unknown> = {}) => web("/api/book", { handle: "team/studio-one", slug: "intro", start, name: "Guest", email: `guest${++g}@example.com`, ...more });
  const slots = async (days = 1, from = day(2)) => (await web(`/api/slots?handle=team%2Fstudio-one&slug=intro&days=${days}&from=${new Date(from).toISOString()}`)).json.slots as number[];
  return { raw, env, call, n, ava, bo, cy, out, web, t, make, reserve, slots };
}
/** Midnight UTC, some days from now. */
export const day = (d: number) => Math.floor(Date.now() / 86_400_000 + d) * 86_400_000;
export const refused = (p: Promise<unknown>, message: RegExp, status = 400) => assert.rejects(p, (e: any) => { assert.match(e.message, message); assert.equal(e.status, status); return true; });
