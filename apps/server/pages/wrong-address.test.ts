import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../index.ts";
import { setup } from "../test/owner.fake.ts";

const open = async (path: string, accept: string) => {
  const s = setup(), ctx = { waitUntil() {} } as any;
  const r = await worker.fetch(new Request("https://book.test" + path, { headers: { accept } }), s.env, ctx);
  return { status: r.status, type: r.headers.get("content-type") ?? "", text: await r.text() };
};

test("a browser opening a wrong address gets the not-found page", async () => {
  const r = await open("/no/such/page/at/all", "text/html,application/xhtml+xml,*/*;q=0.8");
  assert.equal(r.status, 404);
  assert.match(r.type, /text\/html/);
  assert.match(r.text, /<h1/);
});

test("a program, and anything under /api, still gets JSON", async () => {
  for (const [path, accept] of [["/no/such/page/at/all", "*/*"], ["/api/no/such/thing", "text/html"]]) {
    const r = await open(path, accept);
    assert.equal(r.status, 404, path);
    assert.deepEqual(JSON.parse(r.text), { error: "Not found" }, path);
  }
});
