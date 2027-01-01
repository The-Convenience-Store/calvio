import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { trialEnds } from "../../apps/web/account/trial.ts";

test("the trial card starts 3 days before the end, counted in the host's timezone", () => {
  const end = "2027-01-11T02:00:00.000Z"; // 10 January in New York, 11 January in Kolkata
  const at = (now: string, tz: string) => trialEnds({ status: "trialing", period_end: end }, tz, Date.parse(now));
  assert.equal(at("2027-01-06T12:00:00Z", "America/New_York"), null);
  assert.equal(at("2027-01-07T12:00:00Z", "America/New_York"), "in 3 days");
  assert.equal(at("2027-01-07T12:00:00Z", "Asia/Kolkata"), null);
  assert.equal(at("2027-01-08T12:00:00Z", "America/New_York"), "in 2 days");
  assert.equal(at("2027-01-09T12:00:00Z", "America/New_York"), "tomorrow");
  assert.equal(at("2027-01-10T12:00:00Z", "America/New_York"), "today");
  assert.equal(at("2027-01-11T02:00:00Z", "America/New_York"), null, "over");
});

test("no trial card with a plan, without an end date, or with a date that can't be read", () => {
  const now = Date.parse("2027-01-09T12:00:00Z"), period_end = "2027-01-10T12:00:00.000Z";
  for (const report of [{ status: "active", period_end }, { status: "trialing" }, { status: "trialing", period_end: "soon" }, { period_end }, null])
    assert.equal(trialEnds(report, "UTC", now), null, JSON.stringify(report));
});

test("the trial card's words sit in a status box that is there before them, without the buy buttons", () => {
  const card = readFileSync(new URL("../../apps/web/account/PlanCard.tsx", import.meta.url), "utf8");
  const box = card.slice(card.indexOf('<div role="status" className={end'));
  assert.ok(box.startsWith("<div"), "always drawn, so not behind a condition");
  const inside = box.slice(0, box.indexOf("</div>"));
  assert.ok(inside.includes("Your free trial ends") && !inside.includes("<a "), inside);
});
