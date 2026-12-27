// What a guest's move takes and what the move page is told, for timezones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, setup } from "../test/owner.fake.ts";
import { runTool } from "../assistant/mcp.ts";

async function booked(location?: object) {
  const s = setup(), ava = s.owner("ava");
  await runTool(s.env, ava, "create_event_type", { slug: "coach", title: "Coaching", minutes: 30, location });
  const post = async (path: string, body: object) => { const r = await s.req(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { ...(await r.json() as any), status: r.status }; };
  const { slots } = await (await s.req(`/api/slots?handle=ava&slug=coach&from=${new Date(Date.now() + DAY).toISOString()}&days=21`)).json() as { slots: number[] };
  const made = await post("/api/book", { handle: "ava", slug: "coach", start: slots[0], name: "Gia", email: "gia@example.com", timezone: "Europe/Paris" });
  const at = "/manage/" + String(made.manage_url).split("/").pop();
  const zone = () => (s.raw.prepare("SELECT guest_tz FROM bookings WHERE id = ?").get(made.id) as { guest_tz: string }).guest_tz;
  return { s, slots, zone, move: (body: object) => post(`/api${at}/reschedule`, body), page: async () => (await s.req(at + "/reschedule")).text() };
}

test("a move saves the timezone the guest chose, and keeps the old one when none or an unknown one is sent", async () => {
  const { slots, zone, move } = await booked();
  assert.equal((await move({ start: slots[2] })).status, 200);
  assert.equal(zone(), "Europe/Paris");
  assert.equal((await move({ start: slots[4], timezone: "Asia/Singapore" })).status, 200);
  assert.equal(zone(), "Asia/Singapore");
  assert.equal((await move({ start: slots[6], timezone: "Nowhere/Town" })).status, 200);
  assert.equal(zone(), "Asia/Singapore");
});

test("the move page is told when the booked place is in person", async () => {
  const here = await booked({ kind: "in_person", address: "12 Sample Street" }), call = await booked();
  assert.match(await here.page(), /"inPerson":true/);
  assert.match(await call.page(), /"inPerson":false/);
});
