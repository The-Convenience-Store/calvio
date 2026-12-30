import { test } from "node:test";
import assert from "node:assert/strict";
import { bookingNote, calendarWhere, checkLocation, guestDetail, locationLabel } from "./location.ts";

test("locations are checked, and Google Meet needs a connected calendar", () => {
  assert.equal(checkLocation(undefined, true), null);
  assert.equal(checkLocation({ kind: "none" }, true), null);
  assert.deepEqual(checkLocation({ kind: "google_meet" }, true), { kind: "google_meet" });
  assert.throws(() => checkLocation({ kind: "google_meet" }, false), /Connect Google Calendar/);
  assert.deepEqual(checkLocation({ kind: "phone", caller: "owner", number: "ignored" }, false), { kind: "phone", caller: "owner" });
  assert.deepEqual(checkLocation({ kind: "phone", caller: "guest", number: " +1 555 0100 " }, false), { kind: "phone", caller: "guest", number: "+1 555 0100" });
  assert.throws(() => checkLocation({ kind: "phone", caller: "guest" }, false), /phone number/);
  assert.throws(() => checkLocation({ kind: "phone" }, false), /who calls/);
  assert.deepEqual(checkLocation({ kind: "in_person", address: " 1 Main St " }, false), { kind: "in_person", address: "1 Main St" });
  assert.throws(() => checkLocation({ kind: "in_person", address: "" }, false), /address/);
  assert.deepEqual(checkLocation({ kind: "link", url: "https://example.com/room" }, false), { kind: "link", url: "https://example.com/room" });
  for (const url of ["javascript:alert(1)", "example.com/room", "data:text/html,x", ""]) assert.throws(() => checkLocation({ kind: "link", url }, false), /full web address/, url);
  assert.throws(() => checkLocation({ kind: "skype" }, true), /must be one of/);
  assert.throws(() => checkLocation({ kind: "teams" }, true, true), /Outlook/, "Teams needs an Outlook calendar that can hold it");
  assert.deepEqual(checkLocation({ kind: "teams" }, false, false, true), { kind: "teams" });
  assert.throws(() => checkLocation({ kind: "zoom" }, true), /Connect Zoom first/);
  assert.deepEqual(checkLocation({ kind: "zoom" }, false, true), { kind: "zoom" });
  assert.throws(() => checkLocation("google_meet", true), /must be one of/);
});

test("guests see the right words before and after booking, and the calendar gets the place", () => {
  const ownerCalls = { kind: "phone" as const, caller: "owner" as const, guest_phone: "+1 555 0101" };
  const guestCalls = { kind: "phone" as const, caller: "guest" as const, number: "+1 555 0100" };
  const room = { kind: "link" as const, url: "https://example.com/room" };
  assert.equal(locationLabel(ownerCalls, "Sam"), "Phone call, Sam calls you");
  assert.equal(locationLabel(guestCalls, "Sam"), "Phone call, you call Sam");
  assert.equal(locationLabel(room, "Sam"), "Video call");
  assert.equal(locationLabel(null, "Sam"), null);
  assert.equal(guestDetail(ownerCalls, "Sam"), "Sam will call you on +1 555 0101.");
  assert.equal(guestDetail(guestCalls, "Sam"), "Call Sam on +1 555 0100.");
  assert.equal(guestDetail({ kind: "google_meet" }, "Sam"), null);
  assert.equal(bookingNote(ownerCalls, "Sam", "Ana"), "Phone call, Sam calls Ana on +1 555 0101");
  assert.equal(bookingNote({ kind: "in_person", address: "1 Main St" }, "Sam", "Ana"), "In person at 1 Main St");
  assert.equal(calendarWhere(ownerCalls), "+1 555 0101");
  assert.equal(calendarWhere(room), "https://example.com/room");
  assert.equal(calendarWhere({ kind: "google_meet" }), undefined);
});
