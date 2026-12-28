import test from "node:test";
import assert from "node:assert/strict";
import * as format from "../../web/format.ts";

const eventType = (start_every: 15 | 30 | null) => ({
  id: "intro", slug: "intro", title: "Intro call", minutes: 30, description: "", location: null, questions: [],
  repeats: null, buffer_before: 0, buffer_after: 0, min_notice: 0, max_days_ahead: 30, daily_cap: 0,
  week_cap: 0, month_cap: 0, change_hours: null, requires_approval: 0, hidden: 0, seats: 1,
  confirm_hours: null, release_hours: null, after_booking: null, start_every,
});

test("Used by line for none, one and two event types", () => {
  assert.equal(format.usedByLine([]), "");
  assert.equal(format.usedByLine(["Dinner call"]), "Used by Dinner call.");
  assert.equal(format.usedByLine(["Design review", "Intro call"]), "Used by Design review and Intro call.");
});

test("Date row line for in all, here only and no other sets", () => {
  assert.equal(format.dateRowLine({ day_off: true, in_all_hours: true, open_in: [] }), "Day off in all your hours");
  assert.equal(
    format.dateRowLine({ day_off: true, in_all_hours: false, open_in: ["Evenings"] }),
    "Day off here only. Guests can still book you in Evenings.",
  );
  assert.equal(
    format.dateRowLine({ day_off: true, in_all_hours: false, open_in: ["Design review", "Intro call"] }),
    "Day off here only. Guests can still book you in Design review and Intro call.",
  );
  assert.equal(format.dateRowLine({ day_off: true, in_all_hours: false, open_in: [] }), "Day off");
});

test("Delete hours dialog wording for none, one and two types", () => {
  assert.deepEqual(format.deleteHoursWords([]), { sentence: "", select: "", action: "Delete" });
  assert.deepEqual(format.deleteHoursWords(["Dinner call"]), {
    sentence: "Dinner call uses these hours. Bookings you already have stay.",
    select: "Dinner call moves to",
    action: "Move it and delete",
  });
  assert.deepEqual(format.deleteHoursWords(["Dinner call", "Design review"]), {
    sentence: "Dinner call and Design review use these hours. Bookings you already have stay.",
    select: "They move to",
    action: "Move them and delete",
  });
});

test("limitText places start_every after days ahead", () => {
  assert.equal(format.limitText(eventType(15)), "up to 30 days ahead, starts every 15 minutes");
  assert.equal(format.limitText(eventType(30)), "up to 30 days ahead, starts every 30 minutes");
  assert.equal(format.limitText(eventType(null)), "up to 30 days ahead");
});

test("Start times choices and their hints", () => {
  assert.deepEqual(
    format.START_TIME_CHOICES.map((c: { value: string; label: string }) => [c.value, c.label]),
    [["length", "Same as the meeting's length"], ["30", "Every 30 minutes"], ["15", "Every 15 minutes"]],
  );
  assert.equal(format.startTimeHint("30"), "10:00, 10:30, 11:00 and so on.");
  assert.equal(format.startTimeHint("15"), "10:00, 10:15, 10:30 and so on.");
  assert.equal(format.startTimeHint("length"), "");
});
