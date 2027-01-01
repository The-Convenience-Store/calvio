import { test } from "node:test";
import assert from "node:assert/strict";
import { limitBroken, slots, tzOffset, zonedToUtc } from "./slots.ts";

const iso = (ms: number) => new Date(ms).toISOString();

test("Kolkata 9 to 11 on Monday, minus a busy half hour", () => {
  // Monday 2026-12-14
  const from = Date.UTC(2026, 11, 14), to = Date.UTC(2026, 11, 15);
  const busy = [{ start: Date.UTC(2026, 11, 14, 4, 0), end: Date.UTC(2026, 11, 14, 4, 30) }]; // 9:30 IST
  const got = slots({
    windows: [{ weekday: 1, startMin: 540, endMin: 660 }], tz: "Asia/Kolkata", minutes: 30,
    fromMs: from, toMs: to, nowMs: 0, busy,
  }).map(iso);
  assert.deepEqual(got, ["2026-12-14T03:30:00.000Z", "2026-12-14T04:30:00.000Z", "2026-12-14T05:00:00.000Z"]);
});

test("past slots and other weekdays are skipped", () => {
  const from = Date.UTC(2026, 11, 14), to = Date.UTC(2026, 11, 16);
  const got = slots({
    windows: [{ weekday: 2, startMin: 600, endMin: 660 }], tz: "UTC", minutes: 60,
    fromMs: from, toMs: to, nowMs: Date.UTC(2026, 11, 15, 10, 0), busy: [],
  });
  assert.deepEqual(got, []);
});

test("New York wall time is right on both sides of the March DST change", () => {
  assert.equal(iso(zonedToUtc(Date.UTC(2027, 2, 13, 9), "America/New_York")), "2027-03-13T14:00:00.000Z");
  assert.equal(iso(zonedToUtc(Date.UTC(2027, 2, 15, 9), "America/New_York")), "2027-03-15T13:00:00.000Z");
});

test("a midnight skipped by Santiago's clock change starts that day, not the day before", () => {
  assert.equal(iso(zonedToUtc(Date.UTC(2027, 8, 5), "America/Santiago")), "2027-09-05T04:00:00.000Z");
});

// Booking limits. UTC owner, Mon 2026-12-14, 9:00 to 12:00 in 30 minute slots unless noted.
const L = { bufferBefore: 0, bufferAfter: 0, minNotice: 0, maxDaysAhead: 0 };
const morning = { windows: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMin: 540, endMin: 720 })), tz: "UTC", minutes: 30 };
const hhmm = (ms: number) => iso(ms).slice(5, 16);

test("buffers keep free time around other meetings", () => {
  const got = slots({ ...morning, fromMs: Date.UTC(2026, 11, 14), toMs: Date.UTC(2026, 11, 15), nowMs: 0,
    busy: [{ start: Date.UTC(2026, 11, 14, 10), end: Date.UTC(2026, 11, 14, 10, 30) }],
    limits: { ...L, bufferBefore: 15, bufferAfter: 15 } }).map(hhmm);
  assert.deepEqual(got, ["12-14T09:00", "12-14T11:00", "12-14T11:30"]);
});

test("minimum notice hides times that start too soon", () => {
  const got = slots({ ...morning, fromMs: Date.UTC(2026, 11, 14), toMs: Date.UTC(2026, 11, 15), nowMs: Date.UTC(2026, 11, 14, 9, 10),
    busy: [], limits: { ...L, minNotice: 60 } }).map(hhmm);
  assert.deepEqual(got, ["12-14T10:30", "12-14T11:00", "12-14T11:30"]);
});

test("days ahead stops at the last allowed date", () => {
  const got = slots({ ...morning, minutes: 180, fromMs: Date.UTC(2026, 11, 14), toMs: Date.UTC(2026, 11, 18), nowMs: Date.UTC(2026, 11, 14, 8),
    busy: [], limits: { ...L, maxDaysAhead: 1 } }).map(hhmm);
  assert.deepEqual(got, ["12-14T09:00", "12-15T09:00"]);
});

test("limitBroken names the limit a booking breaks", () => {
  const now = Date.UTC(2026, 11, 14, 9);
  assert.equal(limitBroken(Date.UTC(2026, 11, 14, 9, 30), now, "UTC", { ...L, minNotice: 60 }), "notice");
  assert.equal(limitBroken(Date.UTC(2026, 11, 20, 9), now, "UTC", { ...L, maxDaysAhead: 5 }), "ahead");
  assert.equal(limitBroken(Date.UTC(2026, 11, 15, 9), now, "UTC", L), null);
});

// Date overrides
test("a day off removes the date, other days keep their weekly hours", () => {
  const got = slots({ ...morning, minutes: 180, fromMs: Date.UTC(2026, 11, 14), toMs: Date.UTC(2026, 11, 17), nowMs: 0, busy: [],
    overrides: new Map([["2026-12-15", []]]) }).map(hhmm);
  assert.deepEqual(got, ["12-14T09:00", "12-16T09:00"]);
});

test("special hours replace the weekly hours, even on a day that is normally off", () => {
  const got = slots({ ...morning, minutes: 60, fromMs: Date.UTC(2026, 11, 14), toMs: Date.UTC(2026, 11, 21), nowMs: 0, busy: [],
    overrides: new Map([["2026-12-14", [{ startMin: 780, endMin: 900 }]], ["2026-12-19", [{ startMin: 600, endMin: 660 }]]]) })
    .map(hhmm).filter((t) => t.startsWith("12-14") || t.startsWith("12-19"));
  assert.deepEqual(got, ["12-14T13:00", "12-14T14:00", "12-19T10:00"]);
});

test("special hours on the New York DST change date use that day's offset", () => {
  // Sunday 2027-03-14: clocks jump at 2am, so 9:00 is UTC-4, not UTC-5.
  const got = slots({ windows: [], tz: "America/New_York", minutes: 60, fromMs: Date.UTC(2027, 2, 14), toMs: Date.UTC(2027, 2, 15, 12), nowMs: 0, busy: [],
    overrides: new Map([["2027-03-14", [{ startMin: 60, endMin: 240 }, { startMin: 540, endMin: 660 }]]]) }).map(iso);
  // 1:00 is still EST (06:00Z); 2:00 does not exist and resolves to 3:00 EDT (07:00Z), same as the 3:00 slot; 9:00 and 10:00 are EDT.
  assert.deepEqual(got, ["2027-03-14T06:00:00.000Z", "2027-03-14T07:00:00.000Z", "2027-03-14T13:00:00.000Z", "2027-03-14T14:00:00.000Z"]);
});

test("CalDAV busy times go through the engine with the platform's own timezones, and unreadable events hold their time", async () => {
  const { calendarBusy } = await import("./slots.ts");
  const cal = (...ev: string[][]) => ev.map((l) => ["BEGIN:VEVENT", ...l, "END:VEVENT"].join("\r\n")).join("\r\n");
  const all = [Date.UTC(2027, 0, 1), Date.UTC(2028, 0, 1)] as const;
  const iso = (b: { start: number; end: number }) => [new Date(b.start).toISOString(), new Date(b.end).toISOString()];
  const got = calendarBusy(cal(
    ["DTSTART;TZID=America/New_York:20270315T090000", "DTEND;TZID=America/New_York:20270315T100000"],
    ["DTSTART;VALUE=DATE:20270316", "DTEND;VALUE=DATE:20270317"],
    ["DTSTART;TZID=Europe/London:20270322T090000", "DURATION:PT1H", "RRULE:FREQ=WEEKLY;COUNT=2"],
  ), "Asia/Kolkata", ...all);
  assert.equal(got.held, 0);
  assert.deepEqual(got.busy.map(iso), [
    ["2027-03-15T13:00:00.000Z", "2027-03-15T14:00:00.000Z"], // New York, after its clocks went forward
    ["2027-03-15T18:30:00.000Z", "2027-03-16T18:30:00.000Z"], // a whole day in the owner's timezone
    ["2027-03-22T09:00:00.000Z", "2027-03-22T10:00:00.000Z"], // London still on GMT
    ["2027-03-29T08:00:00.000Z", "2027-03-29T09:00:00.000Z"], // and the repeat a week later is on BST, still 9:00 there
  ]);
  // What can't be read exactly holds all the time it may cover: from a repeat's start on, or the whole range without a readable start.
  const odd = calendarBusy(cal(["DTSTART:20270104T090000Z", "DURATION:PT1H", "RRULE:FREQ=MONTHLY;BYSETPOS=-1;BYDAY=MO"], ["DTSTART:20270230T090000Z"]), "UTC", ...all);
  assert.deepEqual(odd, { busy: [{ start: all[0], end: all[1] }, { start: Date.UTC(2027, 0, 3, 19), end: all[1] }], held: 2 });
  // Text bigger than any seen before makes the engine grow its memory while taking it.
  const big = calendarBusy(cal(["DTSTART:20270104T090000Z", "DURATION:PT1H", "DESCRIPTION:" + "x".repeat(4 << 20)]), "UTC", ...all).busy.map(iso);
  assert.deepEqual(big, [["2027-01-04T09:00:00.000Z", "2027-01-04T10:00:00.000Z"]]);
});

test("an event far past the platform's date range doesn't break the engine for later calls", async () => {
  const { calendarBusy } = await import("./slots.ts");
  const ev = ["BEGIN:VEVENT", "DTSTART:20270104T090000", "DURATION:P999999999W", "END:VEVENT"].join("\r\n");
  const all = [Date.UTC(2027, 0, 1), Date.UTC(2028, 0, 1)] as const;
  try { calendarBusy(ev, "Asia/Kolkata", ...all); } catch { /* either answer is fine, as long as the next call works */ }
  // Lengths that add up past the largest number hold time instead of losing the meeting.
  const long = ["BEGIN:VEVENT", "DTSTART:20270104T090000Z", "DURATION:P" + "999999999W".repeat(16), "END:VEVENT"].join("\r\n");
  assert.deepEqual(calendarBusy(long, "UTC", ...all), { busy: [{ start: Date.UTC(2027, 0, 3, 19), end: all[1] }], held: 1 });
  assert.deepEqual(calendarBusy("", "UTC", ...all), { busy: [], held: 0 });
  assert.equal(slots({ windows: [{ weekday: 1, startMin: 540, endMin: 600 }], tz: "UTC", minutes: 30, fromMs: Date.UTC(2027, 0, 4), toMs: Date.UTC(2027, 0, 5), nowMs: 0, busy: [] }).length, 2);
});

test("Outlook whole-day events are held in the owner's timezone", async () => {
  const { busyOf } = await import("../calendar/outlook.ts");
  const iso = (b: { start: number; end: number }) => [new Date(b.start).toISOString(), new Date(b.end).toISOString()];
  // Microsoft may give a whole day at midnight, or shifted by the organiser's zone; either way it's that date for the owner.
  for (const [s, e] of [["2027-03-16T00:00:00.0000000", "2027-03-17T00:00:00.0000000"], ["2027-03-15T18:30:00.0000000", "2027-03-16T18:30:00.0000000"]])
    assert.deepEqual(busyOf([{ start: { dateTime: s }, end: { dateTime: e }, isAllDay: true }], "America/New_York").map(iso),
      [["2027-03-16T04:00:00.000Z", "2027-03-17T04:00:00.000Z"]]);
});

test("the kept offset is the platform's own at every quarter hour of a year, clock changes and odd zones included", () => {
  const YEAR = Date.UTC(2027, 0, 1), QUARTER = 900_000;
  for (const tz of ["America/New_York", "Europe/London", "Australia/Lord_Howe", "America/Santiago", "Africa/Casablanca", "Asia/Kathmandu", "Pacific/Chatham", "Pacific/Kiritimati", "UTC"]) {
    const f = new Intl.DateTimeFormat("sv-SE", { timeZone: tz, dateStyle: "short", timeStyle: "medium" });
    for (let ms = YEAR; ms < YEAR + 365 * 86_400_000; ms += QUARTER)
      if (tzOffset(ms, tz) !== Date.parse(f.format(ms).replace(" ", "T") + "Z") - ms) assert.fail(`${tz} at ${new Date(ms).toISOString()}`);
  }
});

test("free times for a month read the timezone a few times a day, not once a slot", (t) => {
  const read = t.mock.method(Intl.DateTimeFormat.prototype, "formatToParts");
  const from = Date.UTC(2029, 5, 1);
  const open = slots({ windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 540, endMin: 1080 })), tz: "Asia/Tokyo", minutes: 15, fromMs: from, toMs: from + 30 * 86_400_000, nowMs: from, busy: [] });
  assert.ok(open.length > 500, `${open.length} slots`);
  assert.ok(read.mock.callCount() < 100, `${read.mock.callCount()} reads`);
});

test("a timezone spelt in endless ways doesn't fill the memory", () => {
  const Real = Intl.DateTimeFormat, spelt = (n: number) => [..."america/new_york"].map((c, i) => n >> i & 1 ? c.toUpperCase() : c).join("");
  let made = 0;
  Intl.DateTimeFormat = new Proxy(Real, { construct: (T, a) => { made++; return new T(...a as []); } });
  try {
    const july = Date.UTC(2026, 6, 1, 12), again = () => { made = 0; tzOffset(july + 86_400_000 * ++day, spelt(1)); return made; };
    let day = 0;
    again();
    assert.equal(again(), 0, "a clock is kept");
    for (let n = 2; n < 1500; n++) assert.equal(tzOffset(july, spelt(n)), -4 * 3_600_000);
    assert.equal(again(), 1, "and let go once there are too many");
  } finally { Intl.DateTimeFormat = Real; }
});

test("the same zone and day asked again and again is looked up once", (t) => {
  const get = t.mock.method(Map.prototype, "get");
  for (let half = 0; half < 48; half++) tzOffset(Date.UTC(2031, 8, 1) + half * 1_800_000, "Europe/Madrid");
  assert.ok(get.mock.callCount() < 5, `${get.mock.callCount()} lookups`);
});
