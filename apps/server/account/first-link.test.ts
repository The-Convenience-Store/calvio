// Two tabs can ask for the first link at once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runTool } from "../assistant/mcp.ts";
import { setup } from "../test/owner.fake.ts";

test("asking for the first link twice at once makes one, and neither asking fails", async () => {
  const s = setup();
  s.raw.exec("INSERT INTO users (id, handle, name, email) VALUES ('new', 'new', 'New', 'new@example.com')");
  const ava = s.raw.prepare("SELECT * FROM users WHERE id = 'new'").get() as any;
  const make = () => runTool(s.env, ava, "quick_start", { handle: "new", timezone: "UTC" }) as Promise<any>;
  const [a, b] = await Promise.all([make(), make()]);
  assert.equal(a.link, b.link);
  assert.equal((s.raw.prepare("SELECT COUNT(*) AS n FROM event_types").get() as any).n, 1);
  assert.equal((s.raw.prepare("SELECT COUNT(*) AS n FROM availability WHERE user_id = 'new'").get() as any).n, 5, "Monday to Friday, once");
});

test("someone who picks 30min as their handle still gets a first link that opens", async () => {
  const { owner, call } = setup();
  const made = await call({ ...owner("ava"), setup_step: 0 }, "quick_start", { handle: "30min" });
  assert.match(made.link, /\/30min\/meeting$/);
});
