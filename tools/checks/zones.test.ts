// The timezone search: today's city names, countries from the browser, and a saved id that is never swapped for another.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cityOf, sameZone, search, zoneName } from "../../web/ui/zones.ts";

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
