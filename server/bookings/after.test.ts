import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAfter } from "../mail/address.ts";
import { checkUrl } from "../hooks/webhooks.ts";
import { nextUrl } from "./after.ts";

const env = { origin: "https://book.test", ACCOUNT_URL: "https://account.test" };
const start = Date.UTC(2027, 0, 15, 10), et = { slug: "intro", minutes: 30 };

test("only public https pages can be where guests go, and the same holds for a message's links", () => {
  const bad: [string, RegExp][] = [["http://example.com", /https/], ["javascript:alert(1)", /https/], ["https://10.0.0.1/x", /IP address/], ["https://[::1]/", /IP address/], ["https://2130706433/", /IP address/], ["https://localhost/x", /public internet/],
    ["https://book.test/x", /this service/], ["https://account.test/", /this service/], ["https://sam:secret@example.com/", /username or password/], ["https://example.com:8443/", /port/], ["example.com", /full address/], ["https://example.com/" + "a".repeat(500), /500/]];
  for (const [url, why] of bad) {
    assert.throws(() => checkAfter({ kind: "redirect", url }, env), why, url);
    assert.throws(() => checkAfter({ kind: "message", text: "Hi", links: [{ label: "x", url }] }, env), why, url);
  }
  assert.throws(() => checkUrl("https://sam:secret@example.com/", env), /username or password/);
  assert.equal((checkAfter({ kind: "redirect", url: "https://sample-q7x.workers.dev/hi" }, env) as any).url, "https://sample-q7x.workers.dev/hi");
});

test("nothing about the guest can be passed on, and messages have limits", () => {
  for (const pass of [["email"], ["event", "name"], ["id"], ["manage_url"], "event"]) assert.throws(() => checkAfter({ kind: "redirect", url: "https://example.com", pass }, env), /Nothing about the guest/);
  const link = { label: "Form", url: "https://example.com/form" };
  assert.throws(() => checkAfter({ kind: "message", text: " " }, env), /1000/);
  assert.throws(() => checkAfter({ kind: "message", text: "a".repeat(1001) }, env), /1000/);
  assert.throws(() => checkAfter({ kind: "message", text: "a", links: [link, link, link, link] }, env), /3 links/);
  assert.throws(() => checkAfter({ kind: "message", text: "a", links: [{ url: link.url }] }, env), /name/);
  assert.throws(() => checkAfter({ kind: "page" }, env), /message, a redirect/);
  assert.deepEqual(checkAfter({ kind: "message", text: " Hi ", links: [link], extra: 1 }, env), { kind: "message", text: "Hi", links: [link] });
  assert.equal(checkAfter(null, env), null);
});

test("the address keeps its own query and #part, and gets only what was picked", () => {
  const go = (url: string, ...pass: string[]) => nextUrl({ url, pass }, et, start);
  assert.equal(go("https://example.com/thanks?a=b%20c#next"), "https://example.com/thanks?a=b%20c#next");
  assert.equal(go("https://example.com/thanks?a=b%20c#next", "minutes", "event"), "https://example.com/thanks?a=b%20c&event=intro&minutes=30#next");
  assert.equal(go("https://example.com/", "start"), "https://example.com/?start=2027-01-15T10%3A00%3A00.000Z");
  assert.equal(nextUrl({ url: "https://example.com/", pass: ["event"] }, { slug: "intro~1a2b3c4d", minutes: 30 }, start), "https://example.com/?event=intro");
});
