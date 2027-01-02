// The five-minute timer must not walk every upcoming booking to find that nothing is due.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../test/owner.fake.ts";
import { queueMissed } from "./email.ts";
import { releaseUnconfirmed } from "../bookings/release.ts";
import { linkZoomMeetings } from "../bookings/zoom-links.ts";

test("the queries for missed emails, unconfirmed bookings and Zoom links don't start from every confirmed booking", async () => {
  const s = setup(), asked: string[] = [], real = s.env.DB.prepare.bind(s.env.DB);
  Object.assign(s.env, { RESEND_API_KEY: "k", EMAIL_FROM: "a@example.com", LINK_KEY: "secret" });
  s.env.DB.prepare = ((sql: string) => { asked.push(sql); return real(sql); }) as typeof real;
  await queueMissed(s.env);
  await releaseUnconfirmed(s.env);
  await linkZoomMeetings(s.env.DB, { zoom: {} } as never);
  const plans = asked.filter((q) => /(FROM|JOIN) bookings b\b/.test(q)).map((q) =>
    (s.raw.prepare("EXPLAIN QUERY PLAN " + q).all(...Array(Math.max(0, ...[...q.matchAll(/\?(\d+)/g)].map((m) => Number(m[1]))) || q.split("?").length - 1).fill(0)) as { detail: string }[]).map((r) => r.detail).join("; "));
  assert.equal(plans.length, 3);
  // Cancelled and freed bookings keep their deadline, so the passed ones must be left behind too.
  assert.match(plans[1], /bookings_release \(release_at>\? AND release_at<\?\)/);
  for (const p of plans) assert.doesNotMatch(p, /bookings_status_time|SCAN b\b/);
});
