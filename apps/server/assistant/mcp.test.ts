import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleMcp } from "./mcp.ts";

test("docs list every tool that asks first", async () => {
  const req = new Request("http://x/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  const { result } = (await (await handleMcp(req, {} as any, {} as any)).json()) as any;
  const gated = result.tools.filter((t: any) => t.inputSchema.properties?.confirm).map((t: any) => t.name);
  const doc = readFileSync(new URL("../../../docs/mcp.md", import.meta.url), "utf8");
  const para = doc.split("## Asking first")[1].split("\n\n")[1];
  for (const name of gated) assert.ok(para.includes(`\`${name}\``), name);
});
