import { test } from "node:test";
import assert from "node:assert/strict";
import { editorSwitch, pollSwitch, showsInvitees, writesTo } from "../../web/events/guests.ts";

const at = (seats: number, provider?: string, team = false, listed = true) => editorSwitch({ seats, team, listed, provider });

test("the guest switch shows from 2 guests on, and only once the calendars are read", () => {
  assert.deepEqual([at(0, "google"), at(1, "google"), at(2, "google"), at(2, "outlook")], [null, null, "switch", "switch"]);
  assert.deepEqual([at(8, undefined, false, false), at(8, undefined, true, false)], [null, "switch"]);
});

test("an Apple calendar, or none, gets the line instead of the switch", () => {
  assert.deepEqual([at(8, "caldav"), at(8, undefined), showsInvitees("caldav")], ["line", "line", false]);
});

test("an event type that hides guests locks the poll's switch to hidden", () => {
  assert.deepEqual(pollSwitch(true, false), { hide: true, locked: true });
  assert.deepEqual([pollSwitch(false, false), pollSwitch(false, true)], [{ hide: false, locked: false }, { hide: true, locked: false }]);
});

test("the invite comes from the type's own calendar, or the one new bookings go to", () => {
  const list = [{ connection_id: "a", gets_new_bookings: false }, { connection_id: "b", gets_new_bookings: true }];
  assert.deepEqual([writesTo(list, "a")?.connection_id, writesTo(list)?.connection_id], ["a", "b"]);
});

test("a Meet or Teams place sends the invite to an account that can make it, as the server does", () => {
  const account = (connection_id: string, provider: string, gets_new_bookings = false, teams_ready?: boolean) => ({ connection_id, provider, gets_new_bookings, teams_ready, new_events_calendar: "cal" });
  const list = [account("g", "google"), account("o", "outlook", false, true), account("a", "caldav", true)];
  assert.equal(writesTo(list, undefined, "google_meet")?.connection_id, "g");
  assert.equal(writesTo(list, "a", "google_meet")?.connection_id, "g");
  assert.equal(writesTo(list, undefined, "teams")?.connection_id, "o");
  assert.equal(writesTo(list, undefined, "in_person")?.connection_id, "a");
  assert.equal(writesTo([account("o", "outlook", false, false), list[2]], undefined, "teams")?.connection_id, "a");
});
