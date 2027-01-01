// The guest pages' own scripts are text inside templates, so the typecheck never sees them. A name that isn't defined
// anywhere only shows when a guest presses the button, and then nothing happens.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EMBED_JS, embedPage } from "./embed.ts";
import { scriptWords } from "./words.ts";

/** Every inline script in a source file, with what the server fills in replaced by a stand-in. */
function scripts(source: string) {
  return source.split("<script>\n").slice(1).map((rest) => {
    const text = rest.slice(0, rest.indexOf("</script>"));
    let out = "";
    for (let i = 0; i < text.length; i++) {
      if (!text.startsWith("${", i)) { out += text[i]; continue; }
      let depth = 1;
      for (i += 2; depth; i++) depth += text[i] === "{" ? 1 : text[i] === "}" ? -1 : 0;
      i--;
      out += "FILLED";
    }
    return new Function("return `" + out + "`")() as string;
  });
}

test("no guest page script uses a name that isn't defined", () => {
  const dir = mkdtempSync(join(tmpdir(), "page-scripts-"));
  try {
    const read = (file: string) => readFileSync(join(import.meta.dirname, file), "utf8");
    const found = ["layout", "profile", "manage", "poll", "join", "form", "book", "legal"].flatMap((f) => scripts(read(f + ".ts")));
    assert.ok(found.length >= 7, `${found.length} scripts`);
    // The framed pages' script, the robot check's page and what stands in for it on an owner's own address, and the script owners paste.
    const shim = read("bot-check.ts").match(/const shim = `([\s\S]*?)`;/)![1], more = [read("embed.ts"), read("../index.ts"), `<script>\n${shim}</script>`].flatMap(scripts);
    assert.equal(more.length, 3);
    found.push(...more, EMBED_JS);
    // As served, with the words in front. `turnstile` comes from the robot check's own script.
    // The last one is ours, with a name nobody defines: if the compiler never runs, its error is missing and the test fails.
    const files = [...found, "nobodyDefinesThis();"].map((js, i) => { const f = join(dir, `page${i}.js`); writeFileSync(f, `export {};\n/** @type {any} */ var FILLED, turnstile;\n${scriptWords(js)}${js}`); return f; });
    const { stdout } = spawnSync(process.execPath, [join(import.meta.dirname, "../../../node_modules/typescript/bin/tsc"), "--noEmit", "--allowJs", "--checkJs", "--strict", "false", "--target", "esnext", "--lib", "esnext,dom,dom.iterable", "--ignoreConfig", ...files], { encoding: "utf8" });
    // Unknown names (258x and 259x are ones TypeScript knows from elsewhere, such as `$` or `process`; 18004 is `{ name }` with no such name), broken syntax, or the check itself refusing to run.
    const missing = stdout.split("\n").filter((l) => /^error|error TS(2304|2552|25[89]\d|18004|1\d{3}):/.test(l));
    const canary = missing.findIndex((l) => l.includes("nobodyDefinesThis"));
    assert.notEqual(canary, -1, "the compiler did not check the scripts");
    assert.deepEqual(missing.toSpliced(canary, 1), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/** What the framed page tells the site around it, when its card is this wide at most. */
function told(maxWidth: string) {
  const js = embedPage("<head></head><body></body>").match(/<script>\n([\s\S]*?)<\/script>/)![1], sent: any[] = [];
  new Function("document", "parent", "getComputedStyle", "ResizeObserver", "addEventListener", js)(
    { querySelectorAll: () => [], querySelector: () => ({}), documentElement: { getBoundingClientRect: () => ({ height: 500 }) } },
    { postMessage: (m: unknown) => sent.push(m) }, () => ({ maxWidth }), class { observe() {} }, () => {});
  return sent[0];
}

/** The script owners paste, run on just enough of a page to open a popup and one on the page. */
function site() {
  const origin = "https://calvio.example", on: Record<string, (e: any) => void> = {}, made: any[] = [];
  const element = (tag: string) => {
    const el: any = { tag, style: {}, dataset: {}, contentWindow: {}, setAttribute() {}, addEventListener() {}, showModal() {},
      append(...kids: any[]) { for (const k of kids) k.parentNode = el; }, replaceChildren(...kids: any[]) { el.append(...kids); } };
    made.push(el);
    return el;
  };
  const inline = element("div");
  inline.dataset.bookingInline = "/ava";
  new Function("window", "document", "location", "addEventListener", EMBED_JS)({}, {
    currentScript: { src: origin + "/embed.js", dataset: {} }, readyState: "complete", body: element("body"), createElement: element,
    querySelectorAll: () => [inline], addEventListener: (type: string, f: (e: any) => void) => { on[type] = f; },
  }, { search: "" }, (type: string, f: (e: any) => void) => { on[type] = f; });
  const click = () => on.click({ target: { closest: () => ({ dataset: { bookingPopup: "/ava" } }) }, preventDefault() {} });
  click();
  const [onPage, popup] = made.filter((el) => el.tag === "iframe");
  return { click, onPage, popup, width: () => popup.parentNode.style.width as string,
    say: (data: unknown, from = popup, by = origin) => on.message({ origin: by, source: from.contentWindow, data }) };
}
const upTo = (px: number) => `min(${px}px,calc(100vw - 24px))`;

test("the popup is as wide as the card in it, and as wide as it can be for the time picker", () => {
  const s = site();
  assert.equal(s.width(), upTo(1040));
  s.say(told("480px"));
  assert.equal(s.width(), upTo(496), "the card and 8px on each side");
  assert.equal(s.popup.style.height, "500px");
  // From a host's page to the times, then the confirmation.
  s.say(told("none"));
  assert.equal(s.width(), upTo(1040));
  s.say(told("560px"));
  assert.equal(s.width(), upTo(576));
  s.click();
  assert.equal(s.width(), upTo(1040), "the next one doesn't start at the last one's width");
});

test("the popup takes its width only from its own frame, and only a sensible one", () => {
  const s = site(), card = told("480px");
  s.say(card, s.popup, "https://other.example");
  s.say(card, { contentWindow: {} });
  s.say(card, s.onPage);
  assert.equal(s.width(), upTo(1040));
  assert.equal(s.onPage.style.height, "500px");
  assert.equal(s.onPage.style.width, undefined, "the one on the page keeps the room it has");
  for (const width of [0, -5, 50, 99999, Infinity, NaN, null, undefined, "100vw", "1px;color:red", {}]) {
    s.say({ ...card, width });
    assert.equal(s.width(), upTo(1040), String(width));
  }
});
