import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../index.ts";
import { insights } from "../insights/insights.ts";
import { deleteAccount } from "../account/account.ts";
import { tidyTeamGuests } from "./team-rules.ts";
import { refused, setup } from "../test/team.fake.ts";

const OK = { confirm: true }, H = 3_600_000, DAY = 24 * H;
const link = { kind: "link", url: "https://meet.example.com/a" }, phone = { kind: "phone", caller: "owner" };
type S = Awaited<ReturnType<typeof setup>>;
const rules = async (s: S, u: any = s.ava) => (await s.call(u, "list_teams"))[0].rules;
/** A past booking, as a guest left it. */
const old = (s: S, id: string, et: string, host: string, ago: number, status = "confirmed") => {
  const start = Date.now() - ago * DAY;
  s.raw.prepare("INSERT INTO bookings (id, event_type_id, user_id, start_utc, end_utc, guest_name, guest_email, answers, status, created_at) VALUES (?, ?, ?, ?, ?, 'Gia', 'gia@example.com', '[{\"q\":\"x\"}]', ?, ?)").run(id, et, host, start, start + H / 2, status, start - DAY);
  s.raw.prepare("INSERT INTO meeting_notes (id, booking_id, user_id, text, created_at) VALUES (?, ?, ?, 'Gia said yes', 0)").run("n" + id, id, host);
};
const guest = (s: S, id: string) => (s.raw.prepare("SELECT guest_name AS n FROM bookings WHERE id = ?").get(id) as any).n;

test("a team's places hold for new event types, and ones set before keep working until their place changes", async () => {
  const s = await setup();
  const was = await s.make({ location: phone, host_ids: ["bo"] });
  const each = await s.call(s.ava, "create_event_type", { team_id: s.t.id, mode: "each", slug: "demo", title: "Demo", minutes: 30, host_ids: ["bo"], location: phone });
  const own = await s.call(s.bo, "create_event_type", { slug: "own", title: "Own", minutes: 30, location: phone });
  await refused(s.call(s.bo, "set_team_rules", { places: ["link"], ...OK }), /Only an admin/, 403);
  await refused(s.call(s.ava, "set_team_rules", { places: [], ...OK }), /at least one/);
  await refused(s.call(s.ava, "set_team_rules", { places: ["none"], ...OK }), /at least one/);
  assert.deepEqual((await s.call(s.ava, "set_team_rules", { places: ["link"] })).still_elsewhere, ["Demo with Bo", "Intro"]);
  assert.equal((await rules(s)).places, null, "it only asked");
  await s.call(s.ava, "set_team_rules", { places: ["link"], ...OK });
  assert.deepEqual((await rules(s, s.bo)).places, ["link"]);

  await refused(s.make({ slug: "two", location: phone }), /only allows Video link/);
  await refused(s.make({ slug: "two" }), /only allows Video link/);
  await refused(s.call(s.ava, "create_event_type", { team_id: s.t.id, mode: "each", slug: "three", title: "T", minutes: 30, host_ids: ["bo"], location: phone }), /only allows/);
  await s.make({ slug: "two", location: link });
  // Everything else about the old ones can still be saved.
  await s.call(s.ava, "update_event_type", { id: was.id, title: "Hello", location: phone });
  await s.call(s.ava, "update_event_type", { id: each.id, title: "Demo", location: phone });
  const copy = (await s.call(s.bo, "list_event_types")).find((e: any) => e.managed);
  assert.deepEqual(copy.managed.places, ["link"]);
  await s.call(s.bo, "update_event_type", { id: copy.id, description: "Hi", location: phone });
  for (const [u, id] of [[s.ava, was.id], [s.ava, each.id], [s.bo, copy.id]] as const) {
    await refused(s.call(u, "update_event_type", { id, location: { kind: "in_person", address: "1 Road" } }), /only allows Video link/);
    await s.call(u, "update_event_type", { id, location: link });
  }
  // Their own isn't the team's business.
  await s.call(s.bo, "update_event_type", { id: own.id, location: { kind: "in_person", address: "1 Road" } });
  await s.call(s.ava, "set_team_rules", { places: null, ...OK });
  await s.make({ slug: "four", location: phone });
});

test("deleting old guest details is off until the days are given twice, and never reaches a member's own bookings", async () => {
  const s = await setup();
  const et = await s.make({ host_ids: ["bo", "cy"] });
  await s.call(s.ava, "create_event_type", { team_id: s.t.id, mode: "each", slug: "demo", title: "Demo", minutes: 30, host_ids: ["bo"] });
  const copy = (await s.call(s.bo, "list_event_types")).find((e: any) => e.managed), own = await s.call(s.bo, "create_event_type", { slug: "own", title: "Own", minutes: 30 });
  old(s, "far", et.id, "bo", 100); old(s, "gone", et.id, "cy", 100, "cancelled"); old(s, "near", et.id, "bo", 80);
  old(s, "mine", own.id, "bo", 100); old(s, "copy", copy.id, "bo", 100);
  await s.call(s.bo, "add_webhook", { url: "https://hooks.example.com/x", events: ["guest_deleted"], ...OK });
  await tidyTeamGuests(s.env);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM bookings WHERE erased_at IS NOT NULL"), 0);

  for (const keep_days of [29, 3651, 90.5, "90"]) await refused(s.call(s.ava, "set_team_rules", { keep_days, ...OK }), /30 to 3650/);
  // A click in the dashboard counts as a yes, and still isn't enough here.
  const asked = await s.call(s.ava, "set_team_rules", { keep_days: 90, ...OK });
  assert.deepEqual([asked.bookings_losing_details_now, asked.cannot_be_undone, (await rules(s)).keep_days], [2, true, null]);
  await refused(s.call(s.ava, "set_team_rules", { keep_days: 90, keep_days_again: 900, ...OK }), /don't match/);
  assert.ok((await s.call(s.ava, "set_team_rules", { keep_days: 90, keep_days_again: 90 })).status, "an AI still has to confirm");
  await tidyTeamGuests(s.env);
  assert.equal(guest(s, "far"), "Gia");

  await s.call(s.ava, "set_team_rules", { keep_days: 90, keep_days_again: 90, ...OK });
  await tidyTeamGuests(s.env);
  assert.deepEqual(["far", "gone", "near", "mine", "copy"].map((id) => guest(s, id)), ["Deleted guest", "Deleted guest", "Gia", "Gia", "Gia"]);
  assert.deepEqual((s.raw.prepare("SELECT booking_id AS id FROM meeting_notes ORDER BY 1").all() as any[]).map((r) => r.id), ["copy", "mine", "near"]);
  const sent = s.raw.prepare("SELECT payload FROM webhook_deliveries WHERE event = 'guest_deleted'").all() as any[];
  assert.equal(sent.length, 1);
  assert.match(sent[0].payload, /"far"/);
  assert.doesNotMatch(sent[0].payload, /gone|gia/i, "only the host's own, and never the guest");

  // Keeping them longer, or for good, deletes nothing, so it's one step. Sooner asks again.
  assert.equal((await s.call(s.ava, "set_team_rules", { keep_days: 200, ...OK })).status, undefined);
  assert.equal((await s.call(s.ava, "set_team_rules", { keep_days: 60, ...OK })).bookings_losing_details_now, 1);
  await s.call(s.ava, "set_team_rules", { keep_days: null, ...OK });
  const said = (await s.call(s.ava, "list_team_log")).entries.map((e: any) => e.what);
  assert.deepEqual(said.slice(0, 3), ["Changed the team's rules (guest details kept)", "Changed the team's rules (guest details kept 200 days)", "Changed the team's rules (guest details kept 90 days)"]);
});

test("every old booking goes, more than one round's worth, and a deleted team's rules go with it", async () => {
  const s = await setup(), et = await s.make({ host_ids: ["bo"] });
  for (let i = 0; i < 120; i++) old(s, "b" + i, et.id, "bo", 40 + i);
  await s.call(s.ava, "set_team_rules", { keep_days: 30, keep_days_again: 30, ...OK });
  // By the job that runs every few minutes.
  const jobs: Promise<unknown>[] = [];
  await worker.scheduled({} as any, s.env, { waitUntil: (p: Promise<unknown>) => { jobs.push(p); } } as any);
  await Promise.all(jobs);
  assert.equal(s.n("SELECT COUNT(*) AS n FROM bookings WHERE guest_name = 'Deleted guest'"), 120);
  await s.call(s.ava, "delete_team", { ...OK });
  assert.equal(s.n("SELECT COUNT(*) AS n FROM team_rules"), 0);
});

test("guests' details still go on time after the team or its owner is gone", async () => {
  for (const how of ["owner", "team", "team, then owner"]) {
    const s = await setup(), et = await s.make({ host_ids: ["bo", "cy"] });
    await s.call(s.ava, "set_team_rules", { keep_days: 90, keep_days_again: 90, ...OK });
    old(s, "far", et.id, "bo", 80); old(s, "cys", et.id, "cy", 80); old(s, "near", et.id, "bo", 5);
    if (how !== "owner") await s.call(s.ava, "delete_team", { ...OK });
    // On the hosted app the owner can go while the others are still in the team.
    s.raw.exec("DELETE FROM team_members WHERE user_id <> 'ava'");
    if (how !== "team") await deleteAccount(s.env, s.ava);
    await tidyTeamGuests(s.env);
    assert.equal(guest(s, "far"), "Gia", how + ": not before its day");
    await tidyTeamGuests(s.env, undefined, Date.now() + 11 * DAY);
    assert.deepEqual(["far", "cys", "near"].map((id) => guest(s, id)), ["Deleted guest", "Deleted guest", "Gia"], how);
    // Whoever it went to can go too, and it moves on to the next host.
    if (how !== "team") { await deleteAccount(s.env, s.bo); await deleteAccount(s.env, s.cy); assert.equal(s.n("SELECT COUNT(*) AS n FROM event_types"), 0, how); }
  }
  // With no days set there's nothing to keep.
  const s = await setup(), et = await s.make({ host_ids: ["bo"] });
  old(s, "a", et.id, "bo", 5);
  await s.call(s.ava, "set_team_rules", { places: ["link"], ...OK });
  await s.call(s.ava, "delete_team", { ...OK });
  assert.equal(s.n("SELECT COUNT(*) AS n FROM team_rules"), 0);
});

test("the report counts who hosted team bookings, and nothing of people's own", async () => {
  const s = await setup(), et = await s.make();
  const own = await s.call(s.bo, "create_event_type", { slug: "own", title: "Own", minutes: 30 });
  old(s, "a", et.id, "bo", 5); old(s, "b", et.id, "bo", 6, "cancelled"); old(s, "c", et.id, "cy", 7); old(s, "d", et.id, "cy", 60); old(s, "e", own.id, "bo", 5); old(s, "f", et.id, "bo", 5, "declined");
  s.raw.exec("UPDATE bookings SET no_show_at = 1 WHERE id = 'a'");
  s.raw.exec("INSERT INTO booking_hosts (booking_id, user_id) VALUES ('c', 'ava')");
  await refused(s.call(s.bo, "get_team_report"), /Only an admin/, 403);
  await refused(s.call(s.out, "get_team_report", { team_id: s.t.id }), /No such team/, 404);
  await refused(s.call(s.ava, "get_team_report", { days: 0 }), /1 to 366/);
  const r = await s.call(s.ava, "get_team_report");
  assert.deepEqual(r.total, { bookings: 3, cancelled: 1, no_shows: 1 });
  assert.deepEqual(r.members.map((m: any) => [m.name, m.bookings, m.cancelled, m.no_shows]), [["Bo", 2, 1, 1], ["Ava", 1, 0, 0], ["Cy", 1, 0, 0]]);
  assert.equal((await s.call(s.ava, "get_team_report", { days: 90 })).total.bookings, 4);
  await s.call(s.ava, "remove_member", { member_id: "bo", ...OK });
  assert.deepEqual((await s.call(s.ava, "get_team_report")).members[0], { id: "bo", name: "Bo", left: true, bookings: 2, cancelled: 1, no_shows: 1 });
});

test("a host who left the team and was passed its event type still finds it in insights", async () => {
  const s = await setup(), et = await s.make({ host_ids: ["bo"] });
  old(s, "a", et.id, "bo", 5);
  for (const id of ["bo", "cy"]) await s.call(s.ava, "remove_member", { member_id: id, ...OK });
  await deleteAccount(s.env, s.ava);
  const all = await insights(s.env.DB, s.bo, {}), one = await insights(s.env.DB, s.bo, { event_type_id: et.id });
  assert.deepEqual([all.bookings, all.event_types.map((e) => e.id), one.bookings], [1, [et.id], 1]);
});
