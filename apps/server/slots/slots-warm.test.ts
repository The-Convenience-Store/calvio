// The first date formatter of a process is dear, so loading the slot maths has to have paid for it.
// Its own file: nothing else may have loaded the module first.
import { test } from "node:test";
import assert from "node:assert/strict";

test("loading the slot maths has already built and used a formatter for a named zone", async () => {
  const Real = Intl.DateTimeFormat, used: string[] = [];
  Intl.DateTimeFormat = class extends Real {
    formatToParts(date?: Date | number) { used.push(this.resolvedOptions().timeZone); return super.formatToParts(date); }
  } as typeof Intl.DateTimeFormat;
  try { await import("./slots.ts"); } finally { Intl.DateTimeFormat = Real; }
  // UTC needs no zone data, so it wouldn't count.
  assert.ok(used.some((zone) => zone !== "UTC"), `formatted: ${used.join() || "nothing"}`);
});
