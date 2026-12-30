import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MAC_APP, tooOld } from "../../apps/server/pages/desktop.ts";

test("the desktop app takes plain http only for a server on this computer", () => {
  const page = readFileSync(new URL("../../apps/desktop/page/index.html", import.meta.url), "utf8");
  const origin = new Function(page.match(/const origin = .*;/)![0] + " return origin;")() as (v: string) => string | null;
  assert.equal(origin(" https://book.example/dashboard "), "https://book.example");
  for (const ok of ["http://localhost:8787", "http://127.0.0.1:8787", "http://[::1]:8787"]) assert.equal(origin(ok), ok);
  for (const bad of ["http://book.example", "http://192.168.1.5:8787", "http://localhost.book.example", "ftp://localhost", "book.example", ""]) assert.equal(origin(bad), null, bad);
});

test("a new app opens the server its build was given, and asks for one without it", () => {
  const read = (f: string) => readFileSync(new URL("../../apps/desktop/" + f, import.meta.url), "utf8");
  const page = read("page/index.html");
  assert.doesNotMatch(page + read("src-tauri/src/main.rs"), /theconveniencestore\.ai/, "no address of ours");
  assert.match(read("src-tauri/src/main.rs"), /window\.appServer = .*option_env!\("APP_SERVER"\)|option_env!\("APP_SERVER"\)[^]*window\.appServer = /);
  const opened = (appServer: string | null) => {
    const made: Record<string, any> = {}, asked: string[] = [];
    const el = (): any => ({ value: "", hidden: true, append() {}, focus() {}, addEventListener() {}, get firstElementChild() { return el(); } });
    const get = (id: string) => (made[id] ??= el());
    const document = { getElementById: get, querySelectorAll: () => [], createElement: el, title: "" };
    new Function("document", "window", "navigator", "location", "addEventListener", "localStorage", "fetch", page.match(/<script>([^]*)<\/script>/)![1])(
      document, { appServer }, { onLine: true }, { search: "" }, () => {}, { getItem: () => null, setItem() {} }, (u: string) => { asked.push(u); return new Promise(() => {}); });
    return { asked, box: get("addr").value };
  };
  assert.deepEqual(opened("https://book.example").asked, ["https://book.example/dashboard"]);
  assert.deepEqual(opened(null), { asked: [], box: "" });
});

test("the app's fonts are the dashboard's own", () => {
  const read = (f: string) => readFileSync(new URL("../../" + f, import.meta.url));
  for (const f of ["inter-tight-latin.woff2", "newsreader-display.woff2", "OFL.txt"]) assert.ok(read("apps/web/public/fonts/" + f).equals(read("apps/desktop/page/fonts/" + f)), "copy apps/web/public/fonts/" + f + " to apps/desktop/page/fonts");
});

test("the menu bar's panel says what's next, and only offers Join when there's a link", () => {
  const html = readFileSync(new URL("../../apps/desktop/page/panel.html", import.meta.url), "utf8");
  const made: Record<string, any> = {};
  const el = (): any => ({ textContent: "", hidden: false, offsetHeight: 300, append(...x: any[]) { this.textContent += x.map((y) => y.textContent ?? y).join(""); }, replaceChildren(...x: any[]) { this.rows = x.map((y) => y.textContent); }, querySelector(q: string) { return (this[q] ??= el()); } });
  const get = (id: string) => (made[id] ??= el());
  const document = { getElementById: get, querySelectorAll: () => [], querySelector: el, createElement: el, title: "" };
  // The panel writes times the Mac's way. English here, whatever this computer speaks.
  const english = { DateTimeFormat: function (_: unknown, o: Intl.DateTimeFormatOptions) { return new Intl.DateTimeFormat("en", o); } };
  const { show, times } = new Function("Intl", "document", "window", "navigator", "location", "addEventListener", html.match(/<script>([^]*)<\/script>/)![1] + "; return { show, times };")(english, document, { appName: "Calvio" }, { onLine: false }, {}, () => {});
  const at = (d: number, h: number, m = 0) => Date.UTC(2027, 0, d, h, m);
  const next = { id: "a", start: at(13, 10), who: "Robin", title: "Review", place: "on Zoom", join: true };
  const s = { now: at(13, 9, 35), signedIn: true, away: false, checked: at(13, 9, 20), link: true, zone: "UTC", hour12: false, next, later: [{ ...next, start: at(13, 15, 30) }, { ...next, start: at(14, 9) }] };
  const said = (x: object) => { show({ ...s, ...x }); return [get("when").textContent, get("head").textContent, get("sub").textContent, !get("join").hidden, get("later").ol.rows.length]; };
  assert.deepEqual(said({}), ["Next, in 25 minutes", "Robin, 10:00", "Review on Zoom", true, 1], "tomorrow's isn't later today");
  assert.deepEqual(said({ now: at(13, 10, 5) }).slice(0, 2), ["Now", "Robin, 10:00"]);
  assert.equal(said({ next: { ...next, join: false } })[3], false);
  assert.deepEqual(said({ next: { ...next, start: at(15, 12) } }), ["", "Nothing booked today", "Next is Robin, Friday at 12:00.", false, 0]);
  assert.deepEqual(said({ next: null, later: [] }), ["", "Nothing booked today", "", false, 0]);
  assert.deepEqual(said({ away: true }), ["", "You’re offline", "Robin, 10:00. Checked at 09:20.", false, 0]);
  assert.deepEqual(said({ signedIn: false, next: null, later: [] }), ["", "You’re signed out", "", false, 0]);
  assert.match(times([at(13, 10)], "UTC", false)[0], /Wednesday.* at 10:00$/);
});

test("the version the server calls newest is the one the Mac app is built as", () => {
  const read = (f: string) => readFileSync(new URL("../../apps/desktop/src-tauri/" + f, import.meta.url), "utf8");
  assert.equal(JSON.parse(read("tauri.conf.json")).version, MAC_APP.latest);
  assert.equal(read("Cargo.toml").match(/^version = "(.+)"/m)![1], MAC_APP.latest);
  assert.equal(tooOld(MAC_APP.latest), false, "the newest app can always sign in");
});

test("versions are compared as numbers, and an app that doesn't say counts as the first", () => {
  const was = MAC_APP.minimum;
  try {
    MAC_APP.minimum = "1.10.0";
    for (const old of [undefined, null, "", "nonsense", 9, "0.9.99", "1.9.0", "1.9.99"]) assert.equal(tooOld(old), true, String(old));
    for (const ok of ["1.10.0", "1.10.1", "1.11.0", "2.0.0"]) assert.equal(tooOld(ok), false, ok);
    MAC_APP.minimum = "0.1.0";
    assert.equal(tooOld(undefined), false);
  } finally { MAC_APP.minimum = was; }
});
