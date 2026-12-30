// The timezone search: today's city names, countries from the browser, and a saved id that is never swapped for another.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cityOf, sameZone, search, zoneName } from "../../apps/web/ui/zones.ts";

test("an old id reads as the city's name today", () => {
  assert.equal(cityOf("Asia/Calcutta"), "Kolkata");
  assert.equal(cityOf("America/Argentina/Buenos_Aires"), "Buenos Aires");
});

test("a city, a country or the zone's name finds it", () => {
  for (const q of ["kolkata", "india", "India Standard"]) assert.ok(search(q, "Europe/Berlin").some((z) => cityOf(z) === "Kolkata"), q);
  assert.equal(cityOf(search("ber", "")[0]), "Berlin");
  assert.deepEqual(search("zzzz", "Asia/Calcutta"), []);
  assert.equal(zoneName("Asia/Calcutta"), "India Standard Time");
});

test("the saved id is the one offered for its place, so choosing it again changes nothing", () => {
  for (const saved of ["Asia/Calcutta", "Asia/Kolkata"]) {
    for (const q of ["", "kolkata", "india"]) assert.deepEqual(search(q, saved).filter((z) => sameZone(z, saved)), [saved], saved + " " + q);
    assert.equal(search("", saved)[0], saved);
  }
  // One the browser's list doesn't have still shows and can be found.
  assert.equal(search("", "Etc/GMT+5")[0], "Etc/GMT+5");
  assert.deepEqual(search("gmt+5", "Etc/GMT+5"), ["Etc/GMT+5"]);
});

test("a big city leads to its zone", () => {
  const found = (q: string) => search(q, "Europe/Berlin").map(cityOf);
  for (const q of ["mumbai", "delhi", "bengaluru"]) assert.equal(found(q)[0], "Kolkata", q);
  assert.equal(found("beijing")[0], "Shanghai");
  assert.equal(found("san francisco")[0], "Los Angeles");
});

test("uk, usa and uae find their countries, and a few letters never match inside a word", () => {
  assert.equal(cityOf(search("uk", "")[0]), "London");
  assert.ok(!search("uk", "").some((z) => cityOf(z) === "Chuuk"));
  assert.ok(search("usa", "").map(cityOf).includes("New York"));
  assert.ok(!search("usa", "").map(cityOf).includes("Jerusalem"));
  assert.equal(cityOf(search("uae", "")[0]), "Dubai");
});

test("UTC can be chosen again", () => {
  assert.equal(search("utc", "Europe/Berlin")[0], "UTC");
});

test("the Hours page picks a timezone the same way", () => {
  const page = readFileSync(new URL("../../apps/web/events/Availability.tsx", import.meta.url), "utf8");
  assert.ok(page.includes("<TimezonePicker") && !page.includes('list="zones"'));
});

test("the calendar logos stay readable and are named in the notices", () => {
  const read = (p: string) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
  assert.ok(read("apps/web/ui/calendar-logos.tsx").includes("light-dark(#0f6cbd, #4ba0e8)"));
  assert.match(read("THIRD_PARTY_NOTICES.md"), /logos \|.*web\/ui\/calendar-logos\.tsx/);
  assert.ok(!/Logo \/>\}Reconnect/.test(read("apps/web/calendar/Calendars.tsx")));
});
