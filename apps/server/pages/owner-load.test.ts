import { test } from "node:test";
import assert from "node:assert/strict";
import { guestSite, loadOwner } from "../../web/format.ts";

/** Calls that answer when the test says so. */
function server() {
  const asked: Record<string, { yes: (v: unknown) => void; no: (e: Error) => void }> = {};
  const act = (name: string) => new Promise((yes, no) => { asked[name] = { yes, no }; });
  return { asked, act };
}
const turn = () => new Promise((r) => setImmediate(r));
const DOMAIN = { domain: { status: "live", url: "https://meet.example" } };

test("the web address and the profile are asked for together, and the address is set before the profile is given", async () => {
  const s = server();
  let at = "";
  const done = loadOwner(s.act).then((me) => ((at = guestSite()), me));
  await turn();
  assert.deepEqual(Object.keys(s.asked).sort(), ["get_custom_domain", "get_profile"]);
  s.asked.get_profile.yes("me");
  await turn();
  assert.equal(at, "", "the profile was given before the address");
  s.asked.get_custom_domain.yes(DOMAIN);
  assert.equal(await done, "me");
  assert.equal(at, "https://meet.example");
});

test("without the web address the profile still shows", async () => {
  const s = server(), done = loadOwner(s.act);
  s.asked.get_custom_domain.no(new Error("away"));
  await turn();
  s.asked.get_profile.yes("me");
  assert.equal(await done, "me");
});

test("without the profile the load fails", async () => {
  const s = server(), done = assert.rejects(loadOwner(s.act), /away/);
  s.asked.get_custom_domain.yes(DOMAIN);
  await turn();
  s.asked.get_profile.no(new Error("away"));
  await done;
});
