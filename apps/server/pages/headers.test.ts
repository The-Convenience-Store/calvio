// The headers every answer from the Worker carries.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../index.ts";
import { setup } from "../test/owner.fake.ts";

const OURS = "https://book.test";

async function desk(over: Record<string, unknown> = {}) {
  const s = setup({ APP_URL: OURS, ...over }), ava = s.owner("ava");
  await s.call(ava, "create_event_type", { title: "Chat", slug: "chat", minutes: 30 });
  let ip = 0;
  return (url: string, body?: object) => worker.fetch(new Request(url, { method: body ? "POST" : "GET", body: body && JSON.stringify(body), headers: { "cf-connecting-ip": "10.9.0." + ++ip, ...(body ? { "content-type": "application/json" } : {}) } }), s.env, { waitUntil: () => {} } as unknown as ExecutionContext);
}
const three = (r: Response) => [r.headers.get("x-content-type-options"), r.headers.get("referrer-policy"), r.headers.get("strict-transport-security")];
const ALL = ["nosniff", "strict-origin-when-cross-origin", "max-age=31536000"];

test("pages on our own host carry all three, errors and redirects too", async () => {
  const get = await desk();
  for (const path of ["/ava", "/ava/chat", "/nobody", "/", "/privacy"]) assert.deepEqual(three(await get(OURS + path)), ALL, path);
});

test("a page that asks for no referrer keeps that", async () => {
  const get = await desk();
  const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const made = await (await get(OURS + "/api/book", { handle: "ava", slug: "chat", start: day + "T10:00:00Z", name: "Gia", email: "gia@example.com", timezone: "UTC" })).json() as { manage_url: string };
  const page = await get(made.manage_url);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("referrer-policy"), "no-referrer");
});

test("only our own host says to stay on https: not an owner's address, a local run or a server with no APP_URL", async () => {
  const get = await desk(), none = (r: Response) => assert.equal(r.headers.get("strict-transport-security"), null, r.url);
  none(await get("https://meet.ava.example/ava/chat"));
  none(await get("http://book.test/ava/chat"));
  none(await (await desk({ APP_URL: "http://localhost:8787" }))("http://localhost:8787/ava/chat"));
  none(await (await desk({ APP_URL: undefined }))(OURS + "/ava/chat"));
  assert.equal((await get("https://meet.ava.example/ava/chat")).headers.get("x-content-type-options"), "nosniff");
});

test("a booking page can still be embedded", async () => {
  const r = await (await desk())(OURS + "/ava/chat?embed=1");
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("x-frame-options"), null);
  assert.match(r.headers.get("content-security-policy")!, /frame-ancestors \*/);
  assert.deepEqual(three(r), ALL);
});
