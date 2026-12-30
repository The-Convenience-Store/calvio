// What the server answers on the hosted copy when a part of it isn't set up. Nobody there has a server to set up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../test/owner.fake.ts";
import { runTool } from "./mcp.ts";

const CASES: [string, Record<string, unknown>][] = [
  ["create_event_type", { title: "Intro", slug: "intro-2", minutes: 30, waitlist: true }],
  ["create_event_type", { title: "Intro", slug: "intro-3", minutes: 30, confirm_hours: 24 }],
  ["connect_caldav", { server_url: "https://caldav.icloud.com", username: "ava@example.com", password: "app-password" }],
  ["add_workflow", { send_to: "guest", trigger: "after_end", offset_minutes: 60, subject: "Thanks", body: "Thanks" }],
];

test("the hosted copy says it isn't ready, never how to set up a server", async () => {
  const s = setup(), ava = s.owner("ava");
  for (const [tool, args] of CASES) {
    const said = async (more: object) => runTool({ ...s.env, TOKEN_KEY: undefined, EMAIL_FROM: undefined, ...more }, ava, tool, args).then(() => "", (e: Error) => e.message);
    assert.match(await said({ ACCOUNT_URL: "https://account.example.com" }), /(isn't|aren't) ready yet/, tool);
    assert.doesNotMatch(await said({}), /ready yet/, tool + " on your own copy keeps its own words");
  }
});
