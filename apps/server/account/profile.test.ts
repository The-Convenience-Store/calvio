import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MAX_PHOTO, checkHandle, checkPhoto, checkTimezone, sniffImage, updateProfile } from "./profile.ts";
import { setup } from "../test/owner.fake.ts";

test("handles are 3 to 30 lowercase letters, digits or dashes, and reserved words are refused", () => {
  assert.equal(checkHandle("  Sam-Lee  "), "sam-lee");
  assert.equal(checkHandle("abc"), "abc");
  assert.equal(checkHandle("a".repeat(30)), "a".repeat(30));
  for (const bad of ["ab", "a".repeat(31), "-sam", "sam-", "sam lee", "sam_lee", "sám"]) assert.throws(() => checkHandle(bad), /3 to 30/, bad);
  for (const word of ["login", "dashboard", "api", "oauth", "mcp", "photos"]) assert.throws(() => checkHandle(word), /reserved/, word);
});

test("every first path part the app routes is a reserved handle", () => {
  const src = ["index.ts", "auth/sign-in-pages.ts", "domains/own-address.ts", "pages/bot-check.ts"].map((f) => readFileSync(new URL("../" + f, import.meta.url), "utf8")).join("\n");
  const words = new Set([...src.matchAll(/parts\[0\] === "([a-z0-9-]+)"|path(?: ===|\.startsWith\() "\/([a-z0-9-]+)/g)].map((m) => m[1] ?? m[2]));
  assert.ok(words.has("poll") && words.has("embed"), [...words].join());
  // Nobody should get an official-looking page at our own address.
  for (const word of ["pay", "stripe", "paypal", "billing"]) words.add(word);
  for (const word of words) if (word.length >= 3) assert.throws(() => checkHandle(word), /reserved/, word);
});

test("timezones must be real IANA names", () => {
  assert.equal(checkTimezone("America/New_York"), "America/New_York");
  assert.throws(() => checkTimezone("Mars/Base"), /Unknown timezone/);
});

test("photos are recognised by their bytes, not their name", () => {
  const bytes = (...b: number[]) => new Uint8Array([...b, ...Array(16).fill(0)]);
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
  assert.equal(sniffImage(bytes(0xff, 0xd8, 0xff, 0xe0)), "image/jpeg");
  assert.equal(sniffImage(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a)), "image/png");
  assert.equal(sniffImage(bytes(...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP"))), "image/webp");
  assert.equal(sniffImage(bytes(...ascii("GIF89a"))), null);
  assert.equal(sniffImage(bytes(...ascii("<svg onload=alert(1)>"))), null);
});

test("an oversized photo is refused by its length, before it's decoded", () => {
  const atob = globalThis.atob;
  globalThis.atob = () => assert.fail("decoded a photo that was too long");
  try {
    assert.throws(() => checkPhoto({} as any, "A".repeat(Math.ceil(MAX_PHOTO * 4 / 3) + 101)), /up to 2 MB/);
  } finally {
    globalThis.atob = atob;
  }
});

test("an owner whose handle became reserved can still save their profile, but can't move to a reserved one", async () => {
  const { raw, env, owner } = setup(), old = owner("team");
  await updateProfile(env, old, { handle: "team", name: "Ava B" });
  assert.equal((raw.prepare("SELECT name FROM users WHERE id = 'team'").get() as { name: string }).name, "Ava B");
  await assert.rejects(updateProfile(env, old, { handle: "admin" }), /reserved/);
});

test("where strangers can sign up, an owner's email must be one they've proven, and elsewhere it can be any", async () => {
  for (const [vars, free] of [[{ SIGNUP: " Open " }, false], [{ ACCOUNT_URL: "https://accounts.example" }, false], [{ SIGNUP: "allowlist" }, true]] as const) {
    const { raw, env, owner } = setup(vars), eve = owner("eve");
    const move = (email: string) => updateProfile(env, eve, { email });
    if (free) { assert.equal((await move("work@else.example")).email, "work@else.example"); continue; }
    await assert.rejects(move("work@else.example"), /you sign in with/);
    raw.prepare("INSERT INTO identities (provider, subject, user_id, email, email_verified, created_at) VALUES ('password', 'p', 'eve', 'work@else.example', 0, 0)").run();
    await assert.rejects(move("work@else.example"), /you sign in with/, "typed, but not proven");
    raw.exec("UPDATE identities SET email_verified = 1, email = 'Work@else.example' WHERE subject = 'p'");
    assert.equal((await move("work@else.example")).email, "work@else.example");
    assert.equal((await move("")).email, "", "and it can always be taken out");
    assert.equal((await updateProfile(env, eve, { name: "Eve B" })).name, "Eve B", "the one she has isn't asked about");
    assert.equal((await updateProfile(env, { ...eve, email: "Eve.B@example.com" }, { name: "Eve C", email: "Eve.B@example.com" })).name, "Eve C", "however it's written");
  }
});
