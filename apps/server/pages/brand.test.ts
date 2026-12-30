import { test } from "node:test";
import assert from "node:assert/strict";
import { brandTokens, contrast, isColor } from "./brand.ts";
import { embedCode } from "./embed.ts";

const hex = (...c: number[]) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
const steps = [0, 51, 102, 153, 204, 255];
const colours = [...steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => hex(r, g, b)))), "#777777", "#767676", "#14597a", "#5b3fd6", "#010101", "#fefefe"];

test("every colour ends up readable by day and at night, and only #rrggbb values come out", () => {
  for (const c of colours) {
    const other = colours[(colours.indexOf(c) * 7 + 3) % colours.length];
    for (const open of [null, other]) {
      const t = brandTokens(c, open);
      for (const [v, page, card] of [[t.light, "#f4eee3", "#fbf8f2"], [t.night, "#1c1c1e", "#26262a"]] as const) {
        const ok = (a: string, b: string, what: string) => assert.ok(contrast(a, b) >= 4.5, `${what} ${c} ${open} ${a} on ${b}`);
        ok(v["--primary"], page, "links"); ok(v["--primary"], card, "links on a card"); ok(v["--primary"], v["--brand"], "links on the panel");
        ok(v["--primary-foreground"], v["--primary"], "button text");
        ok(v["--open-foreground"], v["--open"], "open days");
        ok(v["--accent-foreground"], v["--accent"], "hovered times");
        ok(v["--brand-muted"], v["--brand"], "panel text");
        for (const x of Object.values(v)) assert.ok(isColor(x), x);
        assert.ok(!("--background" in v) && !("--foreground" in v), "the page itself stays ours");
      }
    }
  }
});

test("a colour that already reads well is kept as it is", () => {
  assert.equal(brandTokens("#14597a").light["--primary"], "#14597a");
  assert.equal(brandTokens("#ffd400").night["--primary"], "#ffd400");
  assert.notEqual(brandTokens("#ffd400").light["--primary"], "#ffd400");
});

test("nothing set, or anything that isn't a colour, gives no values", () => {
  for (const bad of [null, undefined, "", "red;}", "#12", "#12345g", "#1234567", "#FFFFFF</style>"]) assert.deepEqual(brandTokens(bad, bad), { light: {}, night: {} });
});

test("the website button takes the owner's colour with readable text, and stays as it was without one", () => {
  assert.doesNotMatch(embedCode("https://b.example", "/sam").button, /color/);
  assert.match(embedCode("https://b.example", "/sam", "#ffffff").button, /data-color="#[0-9a-f]{6}" data-text-color="#(ffffff|000000)"/);
});
