import { test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../test/team.fake.ts";
import { handleMcp } from "./mcp.ts";

test("an assistant is never asked for a password or key, and one it sends is not used", async (t) => {
  const s = await setup(), { ava } = s, realFetch = globalThis.fetch, called: string[] = [];
  t.after(() => { globalThis.fetch = realFetch; });
  globalThis.fetch = (async (to: unknown) => { called.push(String(to)); return new Response(); }) as typeof fetch;
  const rpc = async (method: string, params?: object) => (await handleMcp(new Request("https://book.test/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), s.env, ava)).text();
  const listed = JSON.parse(await rpc("tools/list")).result.tools as { name: string; inputSchema: { properties: Record<string, unknown> } }[];
  for (const [name, page] of [["connect_caldav", "hours"], ["connect_twilio", "settings"]]) {
    assert.deepEqual(listed.find((t) => t.name === name)?.inputSchema.properties, {}, name);
    const said = await rpc("tools/call", { name, arguments: { server_url: "https://dav.test", username: "u", password: "hunter2", account_sid: "AC1", auth_token: "hunter2", sender: "+14155550123", confirm: true } });
    assert.ok(said.includes("https://book.test/dashboard#" + page), said);
    assert.ok(!said.includes("hunter2"), said);
  }
  assert.deepEqual(called, []);
});
