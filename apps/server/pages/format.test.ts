import { test } from "node:test";
import assert from "node:assert/strict";
import { copyText, reloadForNewBuild, sentLocation } from "../../web/format.ts";

test("saving a team's in-person place keeps its area", () => {
  assert.deepEqual(sentLocation({ kind: "in_person", address: "12 Sample Street", area: "Kolkata", url: "x" }), { kind: "in_person", address: "12 Sample Street", area: "Kolkata" });
});

test("copyText says when the browser refused the copy", async () => {
  const put = (writeText: (t: string) => Promise<void>) => Object.defineProperty(globalThis, "navigator", { value: { clipboard: { writeText } }, configurable: true });
  const had = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  try {
    let got = "";
    put(async (t) => { got = t; });
    assert.equal(await copyText("https://x/once/abc"), true);
    assert.equal(got, "https://x/once/abc");
    put(() => Promise.reject(new DOMException("no user activation", "NotAllowedError")));
    assert.equal(await copyText("https://x/once/abc"), false);
  } finally { if (had) Object.defineProperty(globalThis, "navigator", had); }
});

test("a screen that fails to load after a deploy reloads the page once, and never loops on a broken build", () => {
  const kept = new Map<string, string>();
  const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
  let reloads = 0;
  const reload = () => { reloads++; };
  assert.equal(reloadForNewBuild(store, reload, 1_000_000), true);
  assert.equal(reloadForNewBuild(store, reload, 1_000_000 + 5_000), false);
  assert.equal(reloads, 1);
  assert.equal(reloadForNewBuild(store, reload, 1_000_000 + 61_000), true);
  assert.equal(reloads, 2);
});
