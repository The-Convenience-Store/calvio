// The dashboard deletes a guest with many bookings a part at a time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eraseInParts, type ByHand, type Gone } from "../../web/account/erase-parts.ts";

const part = (title: string, remaining: number): Gone => ({ deleted: true, bookings: 10, cancelled: 0, poll_answers: 0, form_answers: 0, elsewhere: ["Zoom's meeting reports"], remaining,
  by_hand: [{ start: "2027-01-04T10:00:00.000Z", event_title: title, where: "Zoom" }] });

test("what to remove by hand is kept when a later part stops", async () => {
  for (const stop of [() => Promise.reject(new Error("no answer")), () => Promise.resolve({ deleted: false as const })]) {
    const kept: ByHand[] = [];
    let calls = 0;
    await eraseInParts(() => (calls++ ? stop() : Promise.resolve(part("First", 10))), 20, (list) => kept.push(...list)).catch(() => {});
    assert.deepEqual(kept.map((m) => m.event_title), ["First"]);
  }
});

test("the parts add up, and each one's list is given once", async () => {
  const kept: ByHand[] = [], asked: number[] = [];
  const r = await eraseInParts(async (left) => { asked.push(left); return part(`Left ${left}`, left - 10); }, 20, (list) => kept.push(...list));
  assert.ok(r.deleted);
  assert.deepEqual([asked, r.bookings, r.elsewhere, kept.map((m) => m.event_title)], [[20, 10], 20, ["Zoom's meeting reports"], ["Left 20", "Left 10"]]);
});
