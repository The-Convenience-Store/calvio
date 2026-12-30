import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file: string) => readFileSync(new URL(`../../apps/web/${file}`, import.meta.url), "utf8");
const has = (file: string, ...classes: string[]) => { const text = read(file); for (const c of classes) assert.ok(text.includes(c), `${file} lacks ${c}`); };

test("poll answers: two times fit beside the names on a 320 phone, and the buttons wrap", () => has("polls/Polls.tsx", "@max-[20rem]:min-w-20", "@max-[20rem]:min-w-19", "@max-[15.625rem]:*:whitespace-normal"));
test("the sidebar is never wider than the screen", () => has("ui/sidebar.tsx", "max-w-[calc(100vw-2rem)]"));
test("team event type: the place picker keeps to its column", () => has("events/EventTypes.tsx", '<div className="grid grid-cols-1 gap-3">\n          <Label>Location</Label>'));
test("new form: every layer of a question and a rule keeps to one column", () => {
  has("events/Questions.tsx", '<ol className="grid grid-cols-1 gap-3">', "grid grid-cols-1 gap-2 sm:grid-cols-[1fr_10rem]", "flex flex-wrap items-center gap-1", "max-w-full justify-self-start py-1.5 whitespace-normal");
  has("forms/FormEditor.tsx", 'aria-labelledby="form-questions" className="grid grid-cols-1 gap-3"', "max-w-full justify-self-start py-1.5 whitespace-normal");
});
