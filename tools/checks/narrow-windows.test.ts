import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file: string) => readFileSync(new URL(`../../apps/web/${file}`, import.meta.url), "utf8");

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

test("Move and New poll: the calendar is as wide as the box on a phone and its rows don't grow", () => {
  const picker = read("events/TimePicker.tsx");
  for (const c of ["w-full", "**:[td]:aspect-auto", "**:[td_button]:aspect-auto", "**:[td_button]:h-(--cell-size)"]) assert.ok(picker.includes(`max-sm:@min-[12rem]:${c}`), c);
});

// A window's one column grew to its widest word or button, so on a 320 screen or at large text it slid sideways.
test("a narrow window keeps its content inside: one column, words and footer buttons wrap", () => {
  const dialog = read("ui/dialog.tsx");
  for (const c of ["grid-cols-1", "@max-[15.625rem]:*:wrap-anywhere", "@max-[15.625rem]:**:[form]:grid-cols-1", "@max-[15.625rem]:**:[input]:min-w-0", "@max-[15.625rem]:**:data-[slot=dialog-footer]:*:whitespace-normal!"]) assert.ok(dialog.includes(c), c);
  assert.ok(read("ui/alert-dialog.tsx").includes("@max-[15.625rem]:*:wrap-anywhere"));
  assert.ok(read("auth/Setup.tsx").includes("grid-cols-[1.25rem_minmax(0,1fr)]"));
  for (const c of ["@max-[15.625rem]:flex-wrap", "grid-cols-1", "@max-[15.625rem]:whitespace-normal"]) assert.ok(read("events/EmbedDialog.tsx").includes(c), c);
});
