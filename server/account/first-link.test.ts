// Two tabs can ask for the first link at once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runTool } from "../assistant/mcp.ts";
import { setup } from "../test/owner.fake.ts";

test("asking for the first link twice at once makes one, and neither asking fails", async () => {
  const s = setup(), ava = s.owner("ava");
  const make = () => runTool(s.env, ava, "quick_start", { handle: "ava", timezone: "UTC" }) as Promise<any>;
  const [a, b] = await Promise.all([make(), make()]);
  assert.equal(a.link, b.link);
  assert.equal((s.raw.prepare("SELECT COUNT(*) AS n FROM event_types").get() as any).n, 1);
});
