import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file: string) => readFileSync(new URL(`../../web/${file}`, import.meta.url), "utf8");
const has = (file: string, ...classes: string[]) => { const text = read(file); for (const c of classes) assert.ok(text.includes(c), `${file} lacks ${c}`); };

test("poll answers: two times fit beside the names on a 320 phone, and the buttons wrap", () => has("polls/Polls.tsx", "@max-[20rem]:min-w-20", "@max-[20rem]:min-w-19", "@max-[15.625rem]:*:whitespace-normal"));
test("the sidebar is never wider than the screen", () => has("ui/sidebar.tsx", "max-w-[calc(100vw-2rem)]"));
test("team event type: the place picker keeps to its column", () => has("events/EventTypes.tsx", '<div className="grid grid-cols-1 gap-3">\n          <Label>Location</Label>'));