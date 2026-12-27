// One time, one guest: whoever asks at the same moment, and whatever else holds it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, HOUR, MIN, setup } from "../test/owner.fake.ts";

/** Ava with event types by link, and guests who book from an address of their own. */
async function open(types: Record<string, Record<string, unknown>>) {
  const s = setup(), ava = s.owner("ava");
  for (const [slug, t] of Object.entries(types)) await s.call(ava, "create_event_type", { slug, title: slug, minutes: 30, ...t });
  const at = Math.ceil(Date.now() / DAY) * DAY + DAY + 12 * HOUR;
  let n = 0;
  const post = async (path: string, body: object) => {
    const r = await s.req(path, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": `10.3.0.${++n}` }, body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };
  const book = (slug: string, start = at) => post("/api/book", { handle: "ava", slug, start, name: "Gia", email: `g${n}@example.com` });
  const free = async (slug: string, start = at) => ((await (await s.req(`/api/slots?handle=ava&slug=${slug}&from=${new Date(at - DAY).toISOString()}&days=3`)).json()) as any).slots.includes(start);
  const held = () => (s.raw.prepare("SELECT COUNT(*) AS n FROM bookings WHERE status IN ('confirmed', 'pending')").get() as any).n;
  return { ...s, ava, at, post, book, free, held };
}
const won = (rs: { status: number }[]) => rs.filter((r) => r.status === 201).length;

test("guests asking for one time at the same moment: one gets it", async () => {
  const s = await open({ chat: {} });
  const all = await Promise.all([1, 2, 3, 4].map(() => s.book("chat")));
  assert.deepEqual([won(all), s.held()], [1, 1], JSON.stringify(all));
  assert.equal(await s.free("chat"), false);
});

test("two event types asked for at once never overlap, buffers included", async () => {
  const s = await open({ long: { minutes: 60, buffer_after: 30 }, chat: {} });
  // The chat would start inside the long one's buffer.
  assert.equal(won(await Promise.all([s.book("long"), s.book("chat", s.at + HOUR)])), 1);
  const t = await open({ long: { minutes: 60, buffer_after: 30 }, chat: {} });
  assert.equal(won(await Promise.all([t.book("long"), t.book("chat", t.at + 90 * MIN)])), 2, "right after the buffer is free");
});

test("a waiting request holds its time against everyone, also at the same moment", async () => {
  const s = await open({ ask: { requires_approval: true }, chat: {} });
  assert.equal(won(await Promise.all([s.book("ask"), s.book("ask"), s.book("chat")])), 1);
  const t = await open({ ask: { requires_approval: true }, chat: {} });
  assert.equal((await t.book("ask")).body.pending, true);
  assert.deepEqual([await t.free("chat"), (await t.book("chat")).status >= 400, t.held()], [false, true, 1]);
});

test("a full group meeting takes nobody else, from its own link or another", async () => {
  const s = await open({ group: { seats: 2 }, chat: {} });
  assert.equal(won(await Promise.all([1, 2, 3, 4].map(() => s.book("group")))), 2);
  assert.deepEqual([(await s.book("group")).status >= 400, (await s.book("chat")).status >= 400, s.held()], [true, true, 2]);
});

test("a cancelled or declined time can be booked again at once", async () => {
  const s = await open({ ask: { requires_approval: true }, chat: {} });
  const first = await s.book("chat");
  assert.equal((await s.post(`/api/manage/${first.body.manage_url.split("/").pop()}/cancel`, {})).status, 200);
  assert.equal(await s.free("chat"), true);
  const second = await s.book("ask");
  assert.equal(second.status, 201);
  await s.call(s.ava, "decline_booking", { id: second.body.id, confirm: true });
  assert.equal((await s.book("chat")).status, 201);
});
