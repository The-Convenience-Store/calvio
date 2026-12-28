import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file: string) => readFileSync(new URL(`../../web/${file}`, import.meta.url), "utf8");

// At double text on a phone the two footer buttons don't fit side by side, and a row that can't wrap pushes Cancel off the left edge.
test("the editors' Save and Cancel can wrap", () => {
  for (const file of ["events/EventTypes.tsx", "forms/FormEditor.tsx"]) {
    const footer = read(file).match(/<SheetFooter className="([^"]*)"/)![1].split(" ");
    for (const c of ["flex-wrap", "*:whitespace-normal", "*:max-w-full"]) assert.ok(footer.includes(c), `${file} footer lacks ${c}`);
  }
});

// Seven 2rem days, the padding and the border are 15.625rem. A 320 phone's dialog is narrower than that, and the window slid sideways.
test("the calendar takes a narrow dialog's width, and only then", () => {
  const calendar = read("ui/calendar.tsx");
  assert.ok(calendar.includes("@min-[12rem]:@max-[15.625rem]:w-full"));
  assert.ok(calendar.includes("@min-[12rem]:@max-[15.625rem]:[--cell-size:calc((100cqw-1.5rem-2px)/7)]"));
});
