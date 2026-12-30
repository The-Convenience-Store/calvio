import { test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../test/team.fake.ts";
import { handleMcp, runTool } from "./mcp.ts";

type Listed = { name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } };

test("every tool tells an assistant whether it only reads, and whether it can destroy", async () => {
  const s = await setup(), { ava } = s;
  const res = await handleMcp(new Request("https://book.test/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }), s.env, ava);
  const tools = ((await res.json()) as { result: { tools: Listed[] } }).result.tools;
  const hint = (name: string) => tools.find((t) => t.name === name)!.annotations!;
  for (const t of tools) assert.equal(typeof t.annotations?.readOnlyHint, "boolean", t.name);
  // A connect tool that takes a secret only hands an assistant a link.
  for (const name of ["list_bookings", "find_slots", "zoom_status", "export_data", "prepare_meeting", "connect_caldav"]) assert.equal(hint(name).readOnlyHint, true, name);
  for (const name of ["create_event_type", "add_webhook", "book"]) assert.deepEqual(hint(name), { readOnlyHint: false, destructiveHint: false }, name);
  // Anything not named as only adding counts as destructive, so a new tool is careful by default.
  for (const name of ["set_availability", "remove_date_override", "cancel_booking", "delete_account"]) assert.deepEqual(hint(name), { readOnlyHint: false, destructiveHint: true }, name);
});

test("an assistant asks before it replaces the weekly hours or removes a date's hours", async () => {
  const s = await setup(), { ava } = s;
  const ask = (name: string, args: Record<string, unknown>) => runTool(s.env, ava, name, args, false) as Promise<any>;
  const hours = () => JSON.stringify([s.raw.prepare("SELECT * FROM availability WHERE user_id = ?").all(ava.id), s.raw.prepare("SELECT * FROM date_overrides WHERE user_id = ?").all(ava.id)]);
  await ask("set_date_override", { date: "2031-01-02" });
  const before = hours();
  for (const [name, args] of [["set_availability", { windows: [] }], ["remove_date_override", { date: "2031-01-02" }]] as const) {
    assert.match((await ask(name, args)).status, /^Not done yet/, name);
    assert.equal(hours(), before, name);
  }
  await ask("set_availability", { windows: [], confirm: true });
  await ask("remove_date_override", { date: "2031-01-02", confirm: true });
  assert.notEqual(hours(), before);
  assert.equal(s.raw.prepare("SELECT COUNT(*) AS n FROM date_overrides WHERE user_id = ?").get(ava.id).n, 0);
});
