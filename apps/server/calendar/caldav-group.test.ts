import { test } from "node:test";
import assert from "node:assert/strict";
import { caldavAccount } from "./caldav.ts";
import { seal } from "./google.ts";

for (const [what, location] of [["video call", { kind: "google_meet" }], ["phone call the owner makes", { kind: "phone", caller: "owner", guest_phone: "+1 555 0100" }]] as const) {
  test(`apple: a ${what} for several from the start never writes the first guest's words`, async () => {
    const env = { TOKEN_KEY: "01".repeat(32), APP_NAME: "booking" } as never, real = globalThis.fetch;
    let file = "";
    globalThis.fetch = (async (_url: unknown, init: RequestInit) => { if (init.method === "PUT") file = String(init.body); return new Response(null, { status: 201 }); }) as typeof fetch;
    const row = { username: "u", password_enc: await seal(env, "p"), calendars: "[]" } as never;
    const b = { id: "bk_1", start_utc: Date.UTC(2027, 0, 12, 10), end_utc: Date.UTC(2027, 0, 12, 11), guest_name: "Gustavo", guest_email: "gustavo@example.com",
      answers: [{ question: "Topic", answer: "a private reason" }], location } as never;
    try { await caldavAccount(env, row).createEvent({ name: "Ava" } as never, { title: "Talk", description: "About the talk", seats: 3 } as never, b, "https://dav.test/cal/"); }
    finally { globalThis.fetch = real; }
    assert.match(file, /SUMMARY:Talk/);
    assert.doesNotMatch(file.replace(/\r\n /g, ""), /Gustavo|private reason|555 0100/i);
  });
}
