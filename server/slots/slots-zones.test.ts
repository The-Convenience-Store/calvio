// The awkward corners of the world's clocks: the night they change, half-hour changes and the date line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { localDay, slots, zonedToUtc } from "./slots.ts";

const DAY = 86_400_000;
/** Times offered, half an hour long unless said, on that date where the owner is, open from `from` to `to` minutes past midnight. */
const offered = (tz: string, date: string, from: number, to: number, minutes = 30, step?: number) => {
  const d = Date.parse(date + "T00:00:00Z");
  return slots({ windows: [{ weekday: new Date(d).getUTCDay(), startMin: from, endMin: to }], tz, minutes, step, fromMs: d - 2 * DAY, toMs: d + 2 * DAY, nowMs: 0, busy: [] })
    .filter((s) => localDay(s, tz) === d);
};
const clock = (tz: string, ms: number[]) => ms.map((m) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(m)).join(" ");
const utc = (ms: number[]) => ms.map((m) => new Date(m).toISOString().slice(5, 16));

test("an hour the clocks skip isn't offered, and an hour they repeat is offered once", () => {
  const NY = "America/New_York";
  assert.equal(clock(NY, offered(NY, "2027-03-14", 60, 240)), "01:00 01:30 03:00 03:30");
  assert.equal(clock(NY, offered(NY, "2027-11-07", 0, 180)), "00:00 00:30 01:00 01:30 02:00 02:30");
});

test("with a start every 15 minutes, an hour's meeting still keeps clear of the skipped hour and offers the repeated one once", () => {
  const NY = "America/New_York";
  assert.equal(clock(NY, offered(NY, "2027-03-14", 60, 240, 60, 15)), "01:00 01:15 01:30 01:45 03:00");
  assert.equal(clock(NY, offered(NY, "2027-11-07", 0, 180, 60, 15)), "00:00 00:15 00:30 00:45 01:00 01:15 01:30 01:45 02:00");
});

test("a half-hour clock change on Lord Howe Island is handled the same way", () => {
  const LH = "Australia/Lord_Howe";
  assert.equal(clock(LH, offered(LH, "2027-10-03", 60, 240)), "01:00 01:30 02:30 03:00 03:30");
  assert.equal(clock(LH, offered(LH, "2027-04-04", 0, 180)), "00:00 00:30 01:00 01:30 02:00 02:30");
});

test("a date stays the owner's own either side of the date line and on 45-minute offsets", () => {
  assert.deepEqual(utc(offered("Pacific/Kiritimati", "2027-01-04", 540, 600)), ["01-03T19:00", "01-03T19:30"]);
  assert.deepEqual(utc(offered("Pacific/Pago_Pago", "2027-01-04", 540, 600)), ["01-04T20:00", "01-04T20:30"]);
  assert.deepEqual(utc(offered("Pacific/Chatham", "2027-01-04", 540, 600)), ["01-03T19:15", "01-03T19:45"]);
  // Samoa jumped the line and had no 30 December at all.
  assert.deepEqual(offered("Pacific/Apia", "2011-12-30", 540, 600), []);
});

// A weekly meeting can land on such a night: it goes to the hour after, or to the first of the two.
test("a single wall time that is skipped or repeated still means one moment", () => {
  const NY = "America/New_York";
  assert.deepEqual(utc([zonedToUtc(Date.UTC(2027, 2, 14, 2, 30), NY), zonedToUtc(Date.UTC(2027, 10, 7, 1, 30), NY)]), ["03-14T07:30", "11-07T05:30"]);
});
