// The calendar entry stops offering a move once the guest has used up their moves.
import assert from "node:assert/strict";
import { test } from "node:test";
import { retryCalendar } from "../bookings/booking.ts";
import { ownerCalendar } from "./calendar.ts";
import { DAY, setup } from "../test/owner.fake.ts";
import { finishConnect } from "./google.ts";

const G = "https://google.test";
const SCOPE = "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy https://www.googleapis.com/auth/calendar.calendarlist.readonly";

for (const lost of [false, true]) {
  test(`the guest's last move ${lost ? "that had to be tried again " : ""}leaves only Cancel in the entry`, async (t) => {
    const s = setup({ APP_NAME: "booking", APP_URL: "https://book.test", TOKEN_KEY: "11".repeat(32), GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: "g", GOOGLE_API_URL: G, GOOGLE_TOKEN_URL: G + "/token" });
    let text = "", down = false;
    const before = globalThis.fetch;
    t.after(() => { globalThis.fetch = before; });
    globalThis.fetch = (async (input: any, init: any = {}) => {
      const url = new URL(String(input)), method = init.method ?? "GET";
      if (url.origin !== G) return Response.json({ id: "x" });
      if (url.pathname === "/token") return Response.json({ access_token: "a", refresh_token: "r", expires_in: 3600, scope: SCOPE, id_token: "h." + btoa('{"email":"work@example.com"}') + ".s" });
      if (url.pathname === "/calendar/v3/freeBusy") return Response.json({ calendars: { primary: { busy: [] } } });
      if (method === "GET") return Response.json({ accessRole: "owner", description: text });
      if (method === "PATCH" && down) return new Response("no", { status: 503 });
      text = JSON.parse(String(init.body)).description ?? text;
      return Response.json({ id: "ev" });
    }) as typeof fetch;
    const ava = s.owner("ava");
    await finishConnect(s.env, new URL("https://book.test/oauth/google/callback?code=c"), "ava");
    await s.call(ava, "create_event_type", { confirm: true, slug: "coach", title: "Coaching", minutes: 30, max_moves: 2 });
    const post = async (path: string, body: object) => (await (await s.req(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json()) as any;
    const times = ((await (await s.req(`/api/slots?handle=ava&slug=coach&from=${new Date(Date.now() + DAY).toISOString()}&days=21`)).json()) as { slots: number[] }).slots;
    const made = await post("/api/book", { handle: "ava", slug: "coach", start: times[0], name: "Gia", email: "gia@example.com" });
    const token = String(made.manage_url).split("/").pop()!;
    const last = () => text.split("\n").at(-1)!;
    await post(`/api/manage/${token}/reschedule`, { start: times[5] });
    assert.match(last(), /^Move or cancel at https:\/\/book\.test\/manage\//, "one move left");
    const link = last().slice(last().indexOf("https"));
    down = lost;
    await post(`/api/manage/${token}/reschedule`, { start: times[10] });
    if (lost) {
      down = false;
      await retryCalendar(s.env.DB, ownerCalendar(s.env), Date.now() + DAY);
    }
    assert.equal(last(), "Cancel at " + link);
  });
}
