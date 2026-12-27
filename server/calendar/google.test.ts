import { test } from "node:test";
import assert from "node:assert/strict";
import { open, seal } from "./google.ts";

const env = { TOKEN_KEY: "11".repeat(32) } as any;

test("sealed tokens round-trip and never contain the plain text", async () => {
  const s = await seal(env, "refresh-token-123");
  assert.ok(!s.includes("refresh-token-123"));
  assert.equal(await open(env, s), "refresh-token-123");
  assert.notEqual(await seal(env, "refresh-token-123"), s); // fresh IV each time
});

test("a tampered or wrongly keyed token is rejected", async () => {
  const s = await seal(env, "secret");
  await assert.rejects(open({ TOKEN_KEY: "22".repeat(32) } as any, s));
  const bytes = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  bytes[bytes.length - 1] ^= 1;
  await assert.rejects(open(env, btoa(String.fromCharCode(...bytes))));
});

test("a missing or malformed TOKEN_KEY fails loudly", async () => {
  await assert.rejects(seal({ TOKEN_KEY: "short" } as any, "x"), /TOKEN_KEY/);
});
