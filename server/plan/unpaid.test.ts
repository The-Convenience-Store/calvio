import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { platformFake } from "../test/platform.fake.ts";
import { day, setup } from "../test/team.fake.ts";

const H = 3_600_000, realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

test("with no plan and nothing allowed, every guest page says bookings aren't being taken, and what's booked can still move and cancel", async () => {
  const s = await setup({ ACCOUNT_URL: "https://account.test", PLATFORM: platformFake("https://account.test"), ACCOUNT_CLIENT_ID: "a", ACCOUNT_CLIENT_SECRET: "b" });
  const people = [["sub_ava", "admin"], ["sub_bo", "member"], ["sub_cy", "member"]].map(([sub, role]) => ({ sub, name: sub, email: sub + "@example.com", role }));
  let paid = true;
  globalThis.fetch = (async (u: any, init: any) => {
    const path = new URL(String(u)).pathname, sub = new URLSearchParams(String(init?.body)).get("sub");
    const none = { event_types: 0, bookings_per_month: 0, calendars: 0, workflows: 0, routing_forms: 0 };
    if (path === "/entitlements") return Response.json(paid ? { plan: { name: "Pro" }, limits: {} } : { plan: null, limits: none });
    if (path === "/memberships") return Response.json({ teams: people.filter((p) => p.sub === sub).map((p) => ({ id: "t_hosted", name: "Studio One", role: p.role, owner_sub: "sub_ava" })) });
    if (path === "/teams/members") return Response.json({ members: people, invites: [] });
    throw new Error("unexpected " + path);
  }) as any;
  const own = await s.call(s.ava, "create_event_type", { slug: "own", title: "Own", minutes: 60 });
  await s.make({ host_ids: ["sub_ava", "sub_bo", "sub_cy"] });
  await s.call(s.ava, "create_form", { slug: "start", title: "Start", fields: [{ kind: "short", label: "Name" }], rules: [], fallback: { kind: "event", event_type_id: own.id } });
  const booked = await s.web("/api/book", { handle: "ava", slug: "own", start: day(2) + 10 * H, name: "Gia", email: "gia@example.com" });
  assert.equal(booked.status, 201, booked.text);
  const manage = new URL(booked.json.manage_url, "https://book.test").pathname.split("/").pop();

  paid = false;
  s.raw.exec("UPDATE users SET plan_at = 0");
  const WORDS = /Not taking bookings right now/;
  const end = await s.web("/api/form", { handle: "ava", slug: "start", answers: {} });
  for (const path of ["/ava", "/ava/own", "/team/studio-one", "/team/studio-one/intro", end.json.url ?? "/ava/form/start"]) assert.match((await s.web(path)).text, WORDS, path);
  assert.equal((await s.web(`/api/manage/${manage}/reschedule`, { start: day(2) + 12 * H })).status, 200);
  assert.equal((await s.web(`/api/manage/${manage}/cancel`, {})).status, 200);
});
