import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, setup } from "../test/owner.fake.ts";

test("open times read the owner's hours through an index", async () => {
  const s = setup(), asked: string[] = [], prepare = s.env.DB.prepare;
  s.owner("ava");
  s.insert("event_types", { id: "et1", user_id: "ava", slug: "intro", title: "Intro", minutes: 15 });
  s.env.DB.prepare = (sql: string) => (asked.push(sql), prepare(sql));
  const res = await s.req(`/api/slots?handle=ava&slug=intro&minutes=15&days=1&from=${new Date(Date.now() + DAY).toISOString()}`);
  assert.equal(res.status, 200);

  const reads = asked.filter((sql) => /FROM availability WHERE/.test(sql));
  assert.ok(reads.length, "no hours were read");
  for (const sql of reads) {
    const plan = s.raw.prepare("EXPLAIN QUERY PLAN " + sql).all("ava", null).map((r: any) => r.detail).join("; ");
    assert.match(plan, /USING INDEX availability_user_set \(user_id=\? AND set_id=\?\)/, plan);
  }
});
