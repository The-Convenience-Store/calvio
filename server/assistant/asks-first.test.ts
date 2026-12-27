import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { checkAfter } from "../mail/address.ts";
import { NEEDS_OK, runTool } from "./mcp.ts";

/** A new database with one owner, and a way to call a tool as their assistant or, with person, as the dashboard. */
function owner() {
  const raw = new DatabaseSync(":memory:"), dir = join(import.meta.dirname, "../../migrations");
  for (const f of readdirSync(dir).sort()) raw.exec(readFileSync(join(dir, f), "utf8"));
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    first: async () => raw.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: raw.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(raw.prepare(sql).run(...args).changes) } }),
  });
  const env = { APP_NAME: "booking", DB: { prepare: (s: string) => stmt(s), batch: async (all: any[]) => { const r = []; for (const x of all) r.push(await x.run()); return r; } } } as any;
  raw.prepare("INSERT INTO users (id, handle, name, email, timezone) VALUES ('u', 'ava', 'Ava', 'ava@example.com', 'UTC')").run();
  const user = () => raw.prepare("SELECT * FROM users").get() as any;
  const call = (name: string, args: Record<string, unknown>, person = false) => runTool(env, user(), name, args, person) as Promise<any>;
  return { raw, user, call };
}

test("an assistant asks before changing where booking emails go", async () => {
  const { user, call } = owner();
  assert.deepEqual(await call("update_profile", { email: "new@example.com", name: "Bee" }), { status: NEEDS_OK, email: "new@example.com" });
  assert.deepEqual([user().email, user().name], ["ava@example.com", "Ava"], "nothing was saved");
  assert.equal((await call("update_profile", { email: " AVA@example.com ", name: "Bee" })).name, "Bee", "the same address isn't a change");
  assert.equal((await call("update_profile", { email: "new@example.com", confirm: true })).email, "new@example.com");
  assert.equal((await call("update_profile", { email: "dash@example.com" }, true)).email, "dash@example.com", "the dashboard doesn't ask");
});

test("an assistant asks before changing where a meeting is or what follows a booking", async () => {
  const { call } = owner(), link = { kind: "link", url: "https://meet.example.com/a" }, after = { kind: "redirect", url: "https://example.com/thanks" };
  const type = { slug: "chat", title: "Chat", minutes: 30 };
  const asked = await call("create_event_type", { ...type, location: link });
  assert.deepEqual(asked, { status: NEEDS_OK, location: link });
  const { id } = await call("create_event_type", type);
  assert.ok(id, "nothing to ask about without a place or a page");
  assert.deepEqual(await call("update_event_type", { id, title: "Talk", location: link }), { status: NEEDS_OK, location: link });
  assert.equal((await call("update_event_type", { id, location: { kind: "none" } })).location, null, "none to none isn't a change");
  assert.equal((await call("update_event_type", { id, after_booking: after })).after_booking.url, after.url);
  assert.equal((await call("list_event_types", {}))[0].after_booking, null);
  await call("update_event_type", { id, location: link, after_booking: after, confirm: true });
  assert.equal((await call("update_event_type", { id, title: "Talk", location: link, after_booking: checkAfter(after, {}) })).title, "Talk", "unchanged values don't ask");
  assert.equal((await call("update_event_type", { id, after_booking: null })).status, NEEDS_OK);
});

test("several places are asked about as a list, and only when the list changes", async () => {
  const { call } = owner(), link = { kind: "link", url: "https://meet.example.com/a" }, desk = { kind: "in_person", address: "12 Sample Street" }, id = (await call("create_event_type", { slug: "places", title: "Places", minutes: 30 })).id;
  assert.deepEqual(await call("update_event_type", { id, location: [link, desk] }), { status: NEEDS_OK, location: [link, desk] });
  assert.deepEqual((await call("update_event_type", { id, location: [link, desk], confirm: true })).places, [link, desk]);
  assert.deepEqual((await call("update_event_type", { id, location: [link, desk] })).places, [link, desk], "the same list isn't a change");
  const moved = { ...desk, address: "14 Sample Street" };
  assert.deepEqual(await call("update_event_type", { id, location: moved }), { status: NEEDS_OK, location: [link, moved] }, "one place sent alone changes only itself");
});

test("an assistant asks before a form sends visitors, or their answers, to a new outside page", async () => {
  const { call } = owner(), fields = [{ id: "q_a", kind: "short", label: "Company", required: true }];
  const url = "https://example.com/next", to = (pass_answers: boolean) => ({ kind: "url", url, pass_answers });
  const form = { slug: "ask", title: "Ask", fields, fallback: to(false) };
  assert.deepEqual(await call("create_form", form), { status: NEEDS_OK, sends_visitors_to: [{ url, pass_answers: false }] });
  assert.equal((await call("list_forms", {})).length, 0);
  const { id } = await call("create_form", { ...form, confirm: true });
  assert.equal((await call("update_form", { id, title: "Ask us", fallback: to(false) })).title, "Ask us", "the same page isn't a change");
  assert.deepEqual(await call("update_form", { id, fallback: to(true) }), { status: NEEDS_OK, sends_visitors_to: [{ url, pass_answers: true }] });
  const rules = [{ when: [{ field: "q_a", op: "is", value: "x" }], then: { kind: "url", url: "https://example.org/x" } }];
  assert.equal((await call("update_form", { id, rules })).status, NEEDS_OK);
  assert.equal((await call("update_form", { id, fallback: { kind: "message", text: "Thanks" } })).fallback.kind, "message", "staying here doesn't ask");
});

test("an address ending in two dots is refused", () => {
  assert.throws(() => checkAfter({ kind: "redirect", url: "https://example.com../thanks" }, {}), /public internet/);
  assert.ok(checkAfter({ kind: "redirect", url: "https://example.com./thanks" }, {}));
});

test("an assistant asks before blocking or unblocking a guest", async () => {
  const { call } = owner(), value = "robin@example.com";
  assert.deepEqual(await call("block_guest", { value }), { status: NEEDS_OK, block: value });
  await call("block_guest", { value, confirm: true });
  assert.deepEqual(await call("unblock_guest", { value }), { status: NEEDS_OK, unblock: value });
  assert.equal((await call("list_blocked_guests")).length, 1);
  assert.deepEqual(await call("unblock_guest", { value, confirm: true }), { unblocked: value });
});

test("an assistant asks before changing calendars, texts or switching approval off", async () => {
  const { call } = owner();
  for (const name of ["set_default_calendar", "set_calendars", "set_outlook_calendars", "set_caldav_calendars", "set_text_setup"])
    assert.equal((await call(name, { connection_id: "c", new_events_calendar: "x", countries: ["+44"] })).status, NEEDS_OK, name);
  const { id } = await call("create_event_type", { slug: "chat", title: "Chat", minutes: 30, requires_approval: true });
  for (const off of [false, 0, null]) assert.deepEqual(await call("update_event_type", { id, requires_approval: off }), { status: NEEDS_OK, requires_approval: false });
  assert.equal((await call("update_event_type", { id, requires_approval: true, title: "Talk" })).title, "Talk");
  assert.equal((await call("update_event_type", { id, write_calendar: null })).title, "Talk", "no calendar to none isn't a change");
  assert.equal((await call("update_event_type", { id, requires_approval: false, confirm: true })).requires_approval, 0);
});
