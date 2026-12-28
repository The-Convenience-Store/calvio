import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { setup } from "../test/owner.fake.ts";
import { profilePage } from "../pages/page.ts";
import { asHost } from "../teams/team-events.ts";

const hidden = /<meta name="robots" content="noindex">/;

test("an owner's pages stay out of search engines until they copy a link", async () => {
  const s = setup(), ava = s.owner("ava");
  s.insert("event_types", { id: "et", user_id: "ava", slug: "chat", title: "Chat", minutes: 30 });
  s.insert("forms", { id: "f", user_id: "ava", slug: "ask", title: "Ask", fields: "[]", rules: "[]", fallback: '{"kind":"message","message":"Thanks"}', active: 1, created_at: 0, updated_at: 0 });
  const pages = ["/ava", "/ava/chat", "/ava/form/ask"];
  const page = async (path: string) => { const r = await s.req(path); assert.equal(r.status, 200, path); return r.text(); };
  for (const path of pages) assert.match(await page(path), hidden, path);
  await s.call(ava, "mark_link_shared");
  for (const path of pages) assert.doesNotMatch(await page(path), hidden, path);
});

test("the first copy is the one kept", async () => {
  const s = setup(), ava = s.owner("ava"), at = () => (s.raw.prepare("SELECT shared_at FROM users").get() as any).shared_at;
  s.raw.prepare("UPDATE users SET shared_at = 1").run();
  await s.call(ava, "mark_link_shared");
  assert.equal(at(), 1);
});

test("accounts from before this step count as shared, if they had a link to share", () => {
  const raw = new DatabaseSync(":memory:"), dir = join(import.meta.dirname, "../../migrations"), steps = readdirSync(dir).sort();
  const run = (f: string) => raw.exec(readFileSync(join(dir, f), "utf8")), add = (id: string, step = 0) => raw.prepare("INSERT INTO users (id, handle, name, email, timezone, setup_step) VALUES (?1, ?1, 'Ava', ?1, 'UTC', ?2)").run(id, step);
  for (const f of steps.filter((f) => f < "0007")) run(f);
  add("before", 1);
  add("by assistant"); // an event type made without the first screen
  raw.exec("INSERT INTO event_types (id, user_id, slug, title, minutes) VALUES ('et', 'by assistant', 'chat', 'Chat', 30)");
  add("never started");
  for (const f of steps.filter((f) => f >= "0007")) run(f);
  add("after");
  const rows = raw.prepare("SELECT id, shared_at IS NOT NULL AS shared FROM users ORDER BY id").all() as any[];
  assert.deepEqual(rows.map((r) => [r.id, r.shared]), [["after", 0], ["before", 1], ["by assistant", 1], ["never started", 0]]);
});

test("a team's page is listed whether or not its owner has copied a link", () => {
  const team = { handle: "studio", name: "Studio", owner: { handle: "ava", name: "Ava", welcome: "", photo_key: null, shared_at: null } } as any;
  assert.doesNotMatch(profilePage(asHost(team), [], "https://book.test"), hidden);
});

test("the export says when a link was first copied", async () => {
  const s = setup(), ava = s.owner("ava");
  assert.equal((await s.call(ava, "export_data")).link_copied_at, null);
  s.raw.prepare("UPDATE users SET shared_at = 7").run();
  assert.equal((await s.call(s.raw.prepare("SELECT * FROM users").get(), "export_data")).link_copied_at, 7);
});

/** An owner who has copied a link, so the pages anyone may be sent are listed. */
async function sharedOwner() {
  const s = setup(), ava = s.owner("ava");
  s.insert("event_types", { id: "et", user_id: "ava", slug: "chat", title: "Chat", minutes: 30 });
  await s.call(ava, "mark_link_shared");
  const page = async (path: string) => { const r = await s.req(path); assert.equal(r.status, 200, path); return r.text(); };
  return { ...s, ava, page };
}

test("the page where a guest moves a booking stays out of search engines", async () => {
  const s = await sharedOwner();
  const from = new Date(Date.now() + 86_400_000).toISOString();
  const { slots } = await (await s.req(`/api/slots?handle=ava&slug=chat&from=${from}&days=14`)).json() as { slots: number[] };
  const booked = await s.req("/api/book", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "ava", slug: "chat", start: slots[0], name: "Gia", email: "gia@example.com" }) });
  assert.equal(booked.status, 201);
  const { manage_url } = await booked.json() as { manage_url: string };
  assert.match(await s.page(new URL(manage_url).pathname + "/reschedule"), hidden);
});

test("a single-use link's page stays out of search engines", async () => {
  const s = await sharedOwner();
  const { token } = await s.call(s.ava, "create_single_use_link", { event_type_id: "et" });
  assert.match(await s.page("/once/" + token), hidden);
});
