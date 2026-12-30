// Real failures whose error text quotes a guest or a key, then everything the server wrote is read back.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../index.ts";
import { DAY, setup } from "../test/owner.fake.ts";
import { Refused, refusal } from "../calendar/connections.ts";
import { resend } from "../mail/email.ts";
import { ask } from "../teams/teams.ts";
import "./quiet.ts";

const realFetch = globalThis.fetch, realOut = process.stdout.write, realErr = process.stderr.write;
afterEach(() => { globalThis.fetch = realFetch; process.stdout.write = realOut; process.stderr.write = realErr; });

const NAME = "Zed Quillfeather", EMAIL = "zed.quill@example.com", KEY = ["sk", "live", "4f9a8b7c6d5e4f3a2b1c0d9e"].join("_");
const ECHO = `${NAME} <${EMAIL}> ${KEY}\n    at ${NAME} (${EMAIL}:1:1)`;

test("no guest name, email or key reaches a log line", async () => {
  const s = setup({ RESEND_API_KEY: "re_x", EMAIL_FROM: "a@example.com" }), ava = s.owner("ava");
  let logged = "";
  const take = ((chunk: unknown) => { logged += String(chunk); return true; }) as typeof process.stdout.write;
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(input));
    if (u.host === "api.resend.com") return new Response(ECHO, { status: 422 });
    return before(input, init);
  }) as typeof fetch;

  const waiting: Promise<unknown>[] = [], ctx = { waitUntil: (p: Promise<unknown>) => { waiting.push(p); } } as any;
  const post = async (path: string, body: object) => { const r = await worker.fetch(new Request("https://book.test" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), s.env, ctx); await Promise.allSettled(waiting.splice(0)); return r; };
  process.stdout.write = process.stderr.write = take;
  await s.call(ava, "create_event_type", { slug: "free", title: "Chat", minutes: 30 });
  const from = new Date(Date.now() + DAY).toISOString(), { slots } = (await (await s.req(`/api/slots?handle=ava&slug=free&from=${from}&days=2`)).json()) as any;
  const book = (start: number) => post("/api/book", { handle: "ava", slug: "free", start, name: NAME, email: EMAIL });
  // The email service refuses the first booking's emails, and the database the second one's, both quoting the guest.
  await book(slots[0]);
  const prepare = s.env.DB.prepare;
  s.env.DB.prepare = (sql: string) => { if (/INTO emails/.test(sql)) throw new Error("D1_ERROR near " + ECHO); return prepare(sql); };
  await book(slots[1]);
  process.stdout.write = realOut; process.stderr.write = realErr;

  for (const line of ["email not sent", "emails not queued"]) assert.ok(logged.includes(line), `"${line}" was never logged:\n${logged}`);
  for (const secret of [NAME, EMAIL, KEY, "Quillfeather"]) assert.ok(!logged.includes(secret), `${secret} was logged:\n${logged}`);
});

test("ids stay readable, and the hosted entry turns this on", () => {
  let logged = "";
  process.stderr.write = ((c: unknown) => { logged += String(c); return true; }) as typeof process.stderr.write;
  console.error("teams refused", "bk_1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed", 502, "no seat for zed@example.com " + KEY, { email: EMAIL });
  process.stderr.write = realErr;
  assert.match(logged, /bk_1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed 502 no seat for \[email\] \[key\] object/);
  assert.match(readFileSync(new URL("../hosted.ts", import.meta.url), "utf8"), /import "\.\/shared\/quiet\.ts"/);
});

const written = (...args: unknown[]) => {
  let logged = "";
  process.stderr.write = ((c: unknown) => { logged += String(c); return true; }) as typeof process.stderr.write;
  console.error(...args);
  process.stderr.write = realErr;
  return logged;
};

test("enough is kept to find a fault: the kind, what's behind it, a database constraint", () => {
  assert.match(written(new DOMException(NAME, "TimeoutError")), /DOMException TimeoutError/);
  assert.match(written(new Error(`D1_ERROR: UNIQUE constraint failed: emails.id: SQLITE_CONSTRAINT ${NAME}`)), /^Error UNIQUE constraint failed: emails\.id\n/);
  const nested = written(new AggregateError([new TypeError(NAME), NAME], NAME, { cause: new RangeError(EMAIL) }));
  for (const kept of [/AggregateError/, /from RangeError/, /from TypeError/, /from string/]) assert.match(nested, kept);
  assert.ok(!nested.includes("Quillfeather") && !nested.includes(EMAIL), nested);
  assert.match(written(true, undefined, null, { email: EMAIL }), /^true undefined null object$/m);
  // A reply that only quotes the same words, or an error named by someone else's text, adds nothing.
  const odd = Object.assign(new Error(`Zoom 400 UNIQUE constraint failed: zed.quill`), { name: NAME });
  assert.doesNotMatch(written(odd), /zed|Quill/);
  assert.match(readFileSync(new URL("../../../wrangler.toml", import.meta.url), "utf8"), /^upload_source_maps = true$/m);
});

test("what the account service says is logged only when it reads as a code", async () => {
  const env: any = { ACCOUNT_CLIENT_SECRET: "x", ACCOUNT_URL: "https://account.test", DB: { prepare: () => ({ bind: () => ({ first: async () => ({ account_sub: "s" }) }) }) } };
  let logged = "";
  for (const error of ["seat_taken", `${NAME} +44 7700 900123`]) {
    globalThis.fetch = (async () => Response.json({ error }, { status: 500 })) as typeof fetch;
    process.stderr.write = ((c: unknown) => { logged += String(c); return true; }) as typeof process.stderr.write;
    await assert.rejects(ask(env, { id: "u" } as any, "/teams/x", {}));
    process.stderr.write = realErr;
  }
  assert.match(logged, /500 seat_taken/);
  assert.match(logged, /500 unreadable/);
  assert.doesNotMatch(logged, /Quill|7700/);
});

test("an outside service's refusal keeps its status and code, never the reply", async () => {
  const said = `Invalid guest ${NAME} <${EMAIL}>`, reply = (body: unknown, status = 400) => Response.json(body, { status });
  const google = await refusal("Google Calendar error", reply({ error: { message: said, errors: [{ reason: "invalid", message: said }] } }), (j) => j.error.errors[0].reason, Refused);
  assert.ok(google instanceof Refused);
  assert.equal(google.message, "Google Calendar error 400 invalid");
  assert.match(written(google), /^Refused 400\n/);
  for (const odd of [reply({ code: said }), reply({}), reply(null), new Response(said, { status: 400 })]) assert.equal((await refusal("Zoom error", odd, (j) => j.code)).message, "Zoom error 400");
  assert.equal((await refusal("Zoom error", reply({ code: 4711 }), (j) => j.code)).message, "Zoom error 400 4711");
  try {
    globalThis.fetch = (async () => reply({ name: "validation_error", message: said }, 422)) as typeof fetch;
    await assert.rejects(resend({ RESEND_API_KEY: "x", EMAIL_FROM: "a@example.com" } as any)({ to: EMAIL, subject: "s", text: "t", html: "h" } as any, "k"), { message: "Resend 422 validation_error" });
  } finally { globalThis.fetch = realFetch; }
});
