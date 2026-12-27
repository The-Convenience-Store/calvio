// A cutoff for late changes: after it, only the host can cancel or move.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runTool } from "../assistant/mcp.ts";
import { DAY, refused, setup } from "../test/owner.fake.ts";
import { inLang, resay, say } from "../pages/words.ts";
import { closedWords } from "./cutoff.ts";

async function host(more: object = { change_hours: 72 }) {
  const s = setup(), ava = s.owner("ava");
  const run = (tool: string, args: Record<string, unknown> = {}) => runTool(s.env, ava, tool, args) as Promise<any>;
  await run("create_event_type", { slug: "coach", title: "Coaching", minutes: 30, ...more });
  const post = async (path: string, body: object) => { const r = await s.req(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { ...(await r.json() as any), status: r.status }; };
  const slots = async () => ((await (await s.req(`/api/slots?handle=ava&slug=coach&from=${new Date(Date.now() + DAY).toISOString()}&days=21`)).json()) as { slots: number[] }).slots;
  let n = 0;
  const book = async (start: number, extra: object = {}) => {
    const r = await post("/api/book", { handle: "ava", slug: "coach", start, name: "Gia", email: `g${++n}@example.com`, ...extra });
    return { id: r.id as string, token: String(r.manage_url).split("/").pop()!, start };
  };
  /** As if it were booked for an hour from now. */
  const soon = (id: string) => s.raw.prepare("UPDATE bookings SET start_utc = ?1, end_utc = ?1 + 1800000 WHERE id = ?2").run(Date.now() + 3_600_000, id);
  const state = (id: string) => s.raw.prepare("SELECT status, change_hours FROM bookings WHERE id = ?").get(id) as { status: string; change_hours: number | null };
  return { ...s, ava, run, post, slots, book, soon, state };
}

test("before the cutoff a guest can still cancel; after it no guest route changes anything", async () => {
  const s = await host(), times = await s.slots(), early = await s.book(times.at(-1)!), late = await s.book(times[0]);
  assert.equal(s.state(late.id).change_hours, 72);
  assert.equal((await s.post(`/api/manage/${early.token}/cancel`, {})).status, 200);
  s.soon(late.id);
  for (const [path, body] of [["cancel", {}], ["cancel", { rest: true }], ["reschedule", { start: times[5] }]] as const) {
    const no = await s.post(`/api/manage/${late.token}/${path}`, body);
    assert.equal(no.status, 409);
    assert.match(no.error, /until 72 hours before\. To change it now, write to Ava Lee at ava@example\.com/);
  }
  assert.equal((await s.req(`/api/manage/${late.token}/slots`)).status, 409);
  assert.equal((await s.req(`/manage/${late.token}/reschedule`, { redirect: "manual" })).status, 303);
  const page = await (await s.req(`/manage/${late.token}`)).text();
  assert.match(page, /Changes are closed\./);
  assert.ok(!page.includes('id="cancelOpen"') && !page.includes(`/${late.token}/reschedule"`));
  assert.equal(s.state(late.id).status, "confirmed");
  // The host still can.
  await s.run("cancel_booking", { id: late.id });
  assert.equal(s.state(late.id).status, "cancelled");
});

test("a time the host moves isn't one the guest picked, so the cutoff goes", async () => {
  const s = await host(), times = await s.slots(), b = await s.book(times[0]);
  await s.run("reschedule_booking", { id: b.id, start: new Date(times.at(-1)!).toISOString() });
  assert.equal(s.state(b.id).change_hours, null);
});

test("a booking keeps the cutoff it was made under", async () => {
  const s = await host({}), b = await s.book((await s.slots())[0]);
  const { id } = s.raw.prepare("SELECT id FROM event_types WHERE slug = 'coach'").get() as { id: string };
  await s.run("update_event_type", { id, change_hours: 48 });
  assert.equal(s.state(b.id).change_hours, null);
});

test("cancelling a run leaves the meetings already inside the cutoff", async () => {
  const s = await host({ change_hours: 72, repeats: { every: [1], max: 4 } }), first = (await s.slots())[0];
  const made = await s.book(first, { repeat: { every_weeks: 1, starts: [first, first + 7 * DAY] } });
  s.soon(made.id);
  const done = await s.post(`/api/manage/${made.token}/cancel`, { rest: true });
  assert.equal(done.status, 409);
  assert.equal(s.state(made.id).status, "confirmed");
});

test("the cutoff is 1 to 720 hours, or none", async () => {
  await refused(host({ change_hours: 0 }), /1 to 720/, 400);
});

test("the closed answer is the page's sentence, for one hour and for what can't be moved, in every language", () => {
  const who = { name: "Ava Lee", email: "ava@example.com" }, one = { seats: 1, requires_approval: 0 };
  const cases = [
    [1, one, "You could move or cancel until 1 hour before. To change it now, write to {name} at {email}."],
    [24, one, "You could move or cancel until {n} hours before. To change it now, write to {name} at {email}."],
    [1, { ...one, seats: 5 }, "You could cancel until 1 hour before. To change it now, write to {name} at {email}."],
    [24, { ...one, requires_approval: 1 }, "You could cancel until {n} hours before. To change it now, write to {name} at {email}."],
  ] as const;
  for (const lang of ["en", "de", "es", "fr", "pt"] as const) for (const [n, et, key] of cases) inLang(lang, () => {
    const got = resay(closedWords({ change_hours: n }, who as never, et));
    assert.equal(got, say(key, { n, ...who } as never));
    if (lang !== "en") assert.doesNotMatch(got, /You could/);
  });
});
