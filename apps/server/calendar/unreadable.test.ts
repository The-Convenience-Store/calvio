// A calendar Google can't read is never taken as free: guests would book over real meetings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { googleAccount, seal } from "./google.ts";

test("a calendar Google can't read, or leaves out of its answer, stops the times being shown", async () => {
  const env = { TOKEN_KEY: "11".repeat(32), GOOGLE_API_URL: "https://g.test", GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b" } as any;
  const row = { id: "c", busy_ids: '["primary","work"]', write_id: "primary", access_token_enc: await seal(env, "t"), access_expires: Date.now() + 1e7 } as any;
  const real = globalThis.fetch;
  try {
    for (const work of [{ errors: [{ reason: "notFound" }], busy: [] }, undefined]) {
      globalThis.fetch = (async () => Response.json({ calendars: { primary: { busy: [] }, work } })) as typeof fetch;
      await assert.rejects(googleAccount(env, row).busy({} as any, 0, 1), /errors/);
    }
  } finally { globalThis.fetch = real; }
});
