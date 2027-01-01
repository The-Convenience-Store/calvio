import { test } from "node:test";
import assert from "node:assert/strict";
import { bookingPage, managePage, notFoundPage, profilePage, termsPage } from "./page.ts";
import { SOURCE_URL } from "../shared/source.ts";
import { readFileSync } from "node:fs";
import { hashToken } from "../bookings/booking.ts";

// The pages' scripts live inside template strings, where a stray backslash silently breaks them.
const scripts = (html: string) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

const user = { id: "u1", handle: "demo", name: "Demo", email: "demo@example.com", timezone: "UTC", welcome: "", hour12: 1, photo_key: null };
const et = {
  id: "et1", user_id: "u1", slug: "chat", title: "Chat", minutes: 30, description: "", questions: [], location: null,
  buffer_before: 0, buffer_after: 0, min_notice: 0, max_days_ahead: 0, daily_cap: 0,
};

test("every page script parses", () => {
  const b = { id: "b1", event_type_id: "et1", user_id: "u1", start_utc: Date.now() + 864e5, end_utc: Date.now() + 864e5 + 18e5, guest_name: "A", guest_email: "a@example.com", status: "confirmed", created_at: 0, answers: [] };
  const pages = [bookingPage(user, et), bookingPage(user, et, "", null, { token: "t".repeat(32), start: b.start_utc }), managePage(user, et, b, "t".repeat(32), null)];
  for (const html of pages) {
    for (const js of scripts(html)) assert.doesNotThrow(() => new Function(js));
  }
});

test("guest calendar is a keyboard grid with one tab stop", () => {
  const html = bookingPage(user, et);
  assert.match(html, /id="grid" role="grid" aria-labelledby="month"/);
  for (const k of ["ArrowLeft", "ArrowDown", "Home", "End", "PageUp", "PageDown", "tabIndex = n === stop ? 0 : -1", '{day}, today', '"columnheader"']) assert.ok(html.includes(k), k);
  assert.doesNotMatch(html, /b\.disabled = /);
});

test("the booking page names the guest's time zone in words, not by a legacy ID", () => {
  const js = scripts(bookingPage(user, et)).join("\n");
  const fn = js.match(/function tzName[\s\S]*?\n}/);
  assert.ok(fn, "the page defines tzName");
  const tzName = new Function("const locale = 'en'; " + fn[0] + "; return tzName;")() as (tz: string) => string;
  assert.equal(tzName("Asia/Calcutta"), "India Standard Time");
  assert.equal(tzName("Asia/Kolkata"), "India Standard Time");
  assert.equal(tzName("Not/A_Zone"), "Not/A Zone", "an unknown zone falls back to its ID");
});

test("the profile page lists event types, escapes owner text and has share tags", () => {
  const evil = { ...user, name: "<b>Sam</b>", welcome: "Hi <script>x()</script>", photo_key: "u1/p" };
  const html = profilePage(evil, [{ ...et, where: "Google Meet" }, { ...et, slug: "deep", title: "Deep dive", minutes: 60, description: "Bring <notes>", where: "Google Meet" }], "https://example.com");
  assert.match(html, /<a href="\/demo\/chat">/);
  assert.match(html, /<a href="\/demo\/deep">/);
  assert.match(html, /60 minutes<\/span>[\s\S]*?<svg[^>]*>.*?<\/svg>Google Meet/);
  assert.match(html, /Bring &#60;notes&#62;/);
  assert.doesNotMatch(html, /<script>x|<b>Sam/);
  assert.match(html, /<title>&#60;b&#62;Sam&#60;\/b&#62;<\/title>/);
  assert.match(html, /property="og:image" content="https:\/\/example.com\/photos\/u1\/p"/);
  assert.match(html, /property="og:description" content="Hi &#60;script&#62;/);
});

test("with no event types the profile page says so, and the not-found page is plain", () => {
  assert.match(profilePage(user, [], ""), /nothing to book here yet/);
  assert.doesNotMatch(profilePage(user, [], ""), /og:image/);
  assert.match(notFoundPage(), /We can(&#39;|')t find that page/);
});

test("the manage page offers changes only while the booking is ahead", () => {
  const b = { id: "b1", event_type_id: "et1", user_id: "u1", start_utc: Date.now() + 864e5, end_utc: Date.now() + 864e5 + 18e5, guest_name: "A", guest_email: "a@example.com", status: "confirmed", created_at: 0, answers: [] };
  const tok = "t".repeat(32);
  const open = managePage(user, et, b, tok, "Call Demo on 123.");
  assert.match(open, /href="\/manage\/t{32}\/reschedule">Move/);
  assert.match(open, /Yes, cancel booking/);
  assert.match(open, /noindex/);
  const gone = managePage(user, et, { ...b, status: "cancelled" }, tok, null);
  assert.match(gone, /This booking was cancelled/);
  assert.doesNotMatch(gone, />Move</);
  const past = managePage(user, et, { ...b, start_utc: 1, end_utc: 2 }, tok, null);
  assert.match(past, /already happened/);
  assert.doesNotMatch(past, /Yes, cancel booking/);
  assert.match(bookingPage(user, et, "", null, { token: tok, start: b.start_utc }), /Move your booking/);
  const meet = "https://meet.google.com/abc-defg-hij";
  assert.match(managePage(user, et, { ...b, meet_url: meet }, tok, "Join at " + meet), /Join meeting/);
  const asked = managePage(user, et, { ...b, status: "pending", meet_url: meet }, tok, "Join at " + meet);
  assert.match(asked, /Waiting for .* to confirm/);
  assert.doesNotMatch(asked, /meet\.google\.com|Join meeting|Join at/);
});

test("keyboard focus lands somewhere sensible after each step", () => {
  const b = { id: "b1", event_type_id: "et1", user_id: "u1", start_utc: Date.now() + 864e5, end_utc: Date.now() + 864e5 + 18e5, guest_name: "A", guest_email: "a@example.com", status: "confirmed", created_at: 0, answers: [] };
  const book = bookingPage(user, et);
  assert.match(book, /<title>Chat with Demo<\/title>/);
  assert.match(book, /<h1 id="doneTitle" tabindex="-1">/);
  assert.match(book, /\$\("doneTitle"\)\.focus\(\)/);
  assert.match(book, /document\.title = /);
  assert.match(book, /if \(hadFocus && n === stop\) b\.focus\(\)/);
  assert.match(bookingPage(user, et, "", null, { token: "t".repeat(32), start: b.start_utc }), /<title>Move your booking<\/title>/);
  assert.match(managePage(user, et, b, "t".repeat(32), null), /\$\("acts"\)\.hidden = false; \$\("cancelOpen"\)\.focus\(\)/);
});

test("guest pages promise an email only when one is sent", () => {
  const b = { id: "b1", event_type_id: "et1", user_id: "u1", start_utc: Date.now() + 864e5, end_utc: Date.now() + 864e5 + 18e5, guest_name: "A", guest_email: "a@example.com", status: "pending", created_at: 0, answers: [] };
  const tok = "t".repeat(32);
  assert.match(managePage(user, et, b, tok, null), /You'll get an email either way/);
  assert.doesNotMatch(managePage(user, et, b, tok, null, false), /get an email/);
  assert.doesNotMatch(managePage(user, et, { ...b, status: "pending" }, tok, null, false), /get an email/);
  assert.match(bookingPage(user, et), /The invite and joining details go here/);
  assert.doesNotMatch(bookingPage(user, et, "", null, null, null, false), /The invite and joining details/);
  assert.match(bookingPage(user, et, "", null, null, null, false), /"mail":false/);
});

test("manage tokens are stored only as a SHA-256 hash", async () => {
  assert.equal(await hashToken("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});


test("the desktop start page's colours are the shared ones", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  assert.equal(read("../../desktop/page/tokens.css"), read("./tokens.css"), "copy apps/server/pages/tokens.css to apps/desktop/page/tokens.css");
});

test("dashboard focus rings and tab text keep WCAG contrast", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const dir = new URL("../../web/ui/", import.meta.url);
  const files = [...readdirSync(dir).map((f) => new URL(f, dir)), new URL("../../web/index.css", import.meta.url), new URL("../../web/auth/Welcome.tsx", import.meta.url), new URL("../../web/events/EventTypes.tsx", import.meta.url)];
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    // A half-strength ring measures under 3:1 (SC 1.4.11); 60% text under 4.5:1 (SC 1.4.3).
    assert.doesNotMatch(src, /(ring|outline)-ring\/\d|text-foreground\/\d/, f.pathname);
    // Menu items hide the outline, so a keyboard-focused one needs its own.
    if (/focus:bg-accent/.test(src)) for (const m of src.match(/"[^"]*focus:bg-accent[^"]*"/g) ?? []) assert.match(m, /focus-visible:outline-solid.*focus-visible:outline-ring|focus-visible:outline-ring.*focus-visible:outline-solid/, f.pathname);
  }
});

test("input and time-slot borders reach 3:1 against the card in light and dark (WCAG 1.4.11)", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
  const [light, dark] = css.split("@media (prefers-color-scheme: dark)");
  const lum = (v: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const token = (block: string, name: string) => block.match(new RegExp(`--${name}: ([^;]+);`))![1];
  for (const [mode, block] of [["light", light], ["dark", dark]]) {
    for (const bg of ["card", "background"]) {
      const [x, y] = [lum(token(block, "input")), lum(token(block, bg))].sort((p, q) => q - p);
      assert.ok((x + 0.05) / (y + 0.05) >= 3, `--input on --${bg} in ${mode} is under 3:1`);
    }
  }
});

test("guest pages size text only from the type scale, with 16px body text", () => {
  const b = { id: "b1", event_type_id: "et1", user_id: "u1", start_utc: Date.now() + 864e5, end_utc: Date.now() + 864e5 + 18e5, guest_name: "A", guest_email: "a@example.com", status: "confirmed", created_at: 0, answers: [] };
  const pages = [profilePage(user, [{ ...et, where: "" }], ""), bookingPage(user, et), managePage(user, et, b, "t".repeat(32), null), notFoundPage()];
  for (const html of pages) {
    assert.match(html, /body \{[^}]*font: var\(--text-base\)\/1\.5 /);
    assert.match(html, /--text-base: 1rem;/); // 16px unless the guest set bigger text
    const sizes = [...html.matchAll(/font-size:\s*([^;}"]+)/g)].map((m) => m[1].trim());
    assert.ok(sizes.length > 0);
    for (const s of sizes) assert.match(s, /^var\(--text-(xs|sm|base|lg|xl|2xl|3xl|4xl|6xl)\)$/, s);
  }
});

test("fast month clicks show only the newest month's times", async () => {
  // Run the booking script against a bare stub DOM, answering each slots request by hand.
  const js = scripts(bookingPage(user, et)).at(-1)!;
  const els = new Map<string, any>();
  const node = (): any => ({
    text: "", get textContent() { return this.text; }, set textContent(v: string) { this.text = v; this.kids = []; }, hidden: false, disabled: false, style: {}, kids: [] as any[],
    append(...k: any[]) { this.kids.push(...k); }, replaceChildren() {}, setAttribute() {}, removeAttribute() {}, focus() {}, scrollIntoView() {}, contains: () => false, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {},
    querySelector: () => node(),
  });
  const document = { getElementById: (id: string) => els.get(id) ?? els.set(id, node()).get(id), createElement: node, querySelector: node, querySelectorAll: () => [] };
  const pending: { from: Date; done: (slots: number[]) => void }[] = [];
  const fetch = (url: string) => url === "/api/visit" ? Promise.resolve({ ok: true }) : new Promise((done) => pending.push({
    from: new Date(new URL(url, "http://x").searchParams.get("from")!),
    done: (slots) => done({ ok: true, json: async () => ({ slots }) }),
  }));
  new Function("document", "fetch", "matchMedia", "window", "location", "ResizeObserver", js)(document, fetch, () => ({ matches: false }), {}, {}, class { observe() {} });
  const at = (m: number) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + m, 10, 12).getTime(); };
  const tick = () => new Promise((r) => setTimeout(r));
  pending.shift()!.done([at(0)]);
  await tick();
  els.get("next").onclick(); els.get("next").onclick();
  assert.equal(pending.length, 2, "both clicks ask for times");
  pending[1].done([at(2)]); await tick();
  pending[0].done([at(1)]); await tick();
  const month = new Intl.DateTimeFormat(undefined, { month: "long" }).format(at(2));
  assert.equal(els.get("month").textContent, new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(at(2)));
  assert.equal(els.get("times").kids[0].kids[1].kids[1], month, "the times panel shows a day in the same month");
});

// Run the booking page script on a fake January 2027, with each slots reply answered by hand.
function runBookingPage(type: Record<string, unknown> = et as unknown as Record<string, unknown>, move: { token: string; start: number; inPerson?: boolean; online?: boolean; place?: string } | null = null) {
  const html = bookingPage(user, type as never, "", null, move);
  const js = scripts(html).at(-1)!;
  class El {
    kids: El[] = []; attrs: Record<string, string> = {}; className = ""; text = ""; hidden = false; disabled = false; type = "";
    value = ""; name = ""; maxLength = 0; autocomplete = ""; checked = false;
    onclick: (() => void) | null = null; onkeydown: (() => void) | null = null; onchange: (() => void) | null = null; onsubmit: ((e: any) => void) | null = null;
    get textContent() { return this.text + this.kids.map((k) => k.textContent).join(""); }
    set textContent(v: string) { this.text = v; this.kids = []; }
    append(...k: (El | string)[]) { for (const x of k) this.kids.push(typeof x === "string" ? Object.assign(new El(), { text: x }) : x); }
    replaceChildren(...k: (El | string)[]) { this.kids = []; this.append(...k); }
    setAttribute(k: string, v: string) { this.attrs[k] = v; }
    getAttribute(k: string) { return this.attrs[k] ?? null; }
    removeAttribute(k: string) { delete this.attrs[k]; }
    all(): El[] { return this.kids.flatMap((k) => [k, ...k.all()]); }
    querySelectorAll(sel: string) { return this.all().filter((e) => e.className.split(" ").includes(sel.slice(1))); }
    querySelector() { return new El(); }
    focus() {}
    prior: El | null = null;
    before(x: El) { this.prior = x; }
    scrollIntoView() {}
    contains() { return false; }
    dataset: Record<string, string> = {}; tabIndex = 0; classList = { add() {}, remove() {}, toggle() {} };
    get childElementCount() { return this.kids.length; }
  }
  const ids = new Map<string, El>();
  const places = [...html.matchAll(/<input type="radio" name="place" value="(\w+)"( checked)?( data-calls)?>/g)].map((m) => {
    const r = new El(); r.value = m[1]; r.checked = !!m[2]; if (m[3]) r.dataset.calls = "";
    return r;
  });
  let pickedPlace: El | null = places.find((r) => r.checked) ?? null;
  const document = {
    // A move page lacks parts of the booking form, so there an id that isn't in the page is null, as in a browser.
    getElementById: (id: string) => move && !html.includes(`id="${id}"`) ? null : ids.get(id) ?? ids.set(id, new El()).get(id)!,
    createElement: () => new El(), querySelector: () => new El(),
    querySelectorAll: (sel: string) => sel === '[name="place"]' ? places : [],
  };
  class FakeDate extends Date {
    constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(2027, 0, 1, 9); }
  }
  const pending: { url: URL; body: any; done: (body: Record<string, unknown>, ok?: boolean, status?: number) => void }[] = [];
  const sent: any[] = [];
  const fetch = (url: string, init?: { body?: string }) => url === "/api/visit" ? Promise.resolve({ ok: sent.push(JSON.parse(init!.body!)) }) : new Promise((resolve) => pending.push({
    url: new URL(url, "http://x"),
    body: init?.body ? JSON.parse(init.body) : null,
    done: (body, ok = true, status = 200) => resolve({ ok, status, json: async () => body }),
  }));
  const window: { done?: (starts: number[], card: object) => void } = {};
  new Function("document", "fetch", "matchMedia", "window", "location", "ResizeObserver", "Date", js + "\nwindow.done = (starts, card) => { chosen = starts[0]; finished('', starts, card); };")(document, fetch, () => ({ matches: false }), window, { search: "" }, class { observe() {} }, FakeDate);
  const $ = (id: string) => ids.get(id) ?? ids.set(id, new El()).get(id)!;
  const formEl = $("form");
  formEl.querySelector = ((sel: string) => sel.includes("place") ? pickedPlace : new El()) as any;
  const pickPlace = (kind: string) => {
    const r = places.find((x) => x.value === kind);
    if (!r) throw new Error("no place " + kind);
    pickedPlace = r;
    for (const x of places) x.checked = x === r;
    r.onchange!();
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  return { $, pending, tick, places, pickPlace, sent, window };
}

test("the page reports one visit, with the first free time, and one picked time", async () => {
  const { $, pending, tick, sent } = runBookingPage(), at = new Date(2027, 0, 19, 10).getTime();
  assert.equal(sent.length, 0, "nothing before the first free day is known");
  pending[0].done({ slots: [at, at + 3_600_000] });
  await tick();
  assert.deepEqual(sent.map((v) => [v.step, v.first, v.handle, v.slug]), [["visit", at, user.handle, et.slug]]);
  $("times").querySelectorAll(".slot")[0].onclick!();
  $("back").onclick!();
  $("times").querySelectorAll(".slot")[1].onclick!();
  $("next").onclick!();
  pending[1].done({ slots: [] });
  await tick();
  assert.deepEqual(sent.map((v) => v.step), ["visit", "picked"]);
});

test("the visit says none when no month has a time, and nothing once the guest turned the month", async () => {
  const none = runBookingPage();
  for (let n = 0; n < 3; n++) { none.pending[n].done({ slots: [] }); await none.tick(); }
  assert.deepEqual(none.sent.map((v) => v.first), ["none"]);
  const turned = runBookingPage();
  turned.$("next").onclick!();
  turned.pending[1].done({ slots: [new Date(2027, 1, 3, 10).getTime()] });
  await turned.tick();
  assert.deepEqual(turned.sent.map((v) => [v.step, "first" in v]), [["visit", false]]);
});

test("a full week shows one muted line under the calendar, dated by its Monday", async () => {
  const { $, pending, tick } = runBookingPage();
  const at = (day: number) => new Date(2027, 0, day, 10).getTime();
  pending[0].done({ slots: [at(19)], full: { weeks: ["2027-01-11", "2027-01-18"], months: [] } });
  await tick();
  const day = (s: string) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(s + "T00:00:00Z"));
  assert.deepEqual($("fullLines").kids.map((p) => p.textContent), [
    `The week of ${day("2027-01-11")} is full.`,
    `The week of ${day("2027-01-18")} is full.`,
  ]);
  assert.equal($("seeNext").hidden, true);
});

test("a full month stays put, names itself, and the button loads the next month", async () => {
  const { $, pending, tick } = runBookingPage();
  const month = (m: number) => new Intl.DateTimeFormat(undefined, { month: "long" }).format(new Date(2027, m, 1));
  const heading = (m: number) => new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(new Date(2027, m, 1));
  pending[0].done({ slots: [], full: { weeks: ["2027-01-11"], months: ["2027-01"] } });
  await tick();
  assert.equal(pending.length, 1, "the empty full month is not skipped");
  assert.equal($("month").textContent, heading(0));
  assert.equal($("fullLines").kids[0].textContent, `${month(0)} is full.`);
  assert.equal($("seeNext").hidden, false);
  assert.equal($("seeNext").textContent, `See ${month(1)}`);
  assert.doesNotMatch($("times").textContent, /No open times/);
  assert.equal($("fullLines").kids.length, 1, "no week lines under a full month");
  assert.equal($("timesStatus").textContent, `${month(0)} is full.`);
  const days = $("grid").all().filter((e) => e.className.split(" ").includes("day"));
  assert.equal(days.length, 31);
  assert.ok(days.every((d) => d.attrs["aria-disabled"] === "true" && !d.className.split(" ").includes("open")));
  $("seeNext").onclick!();
  assert.equal(pending.length, 2);
  assert.equal(pending[1].url.searchParams.get("from"), new Date(2027, 1, 1).toISOString());
  pending[1].done({ slots: [new Date(2027, 1, 10, 10).getTime()], full: { weeks: [], months: [] } });
  await tick();
  assert.equal($("month").textContent, heading(1));
  assert.equal($("fullLines").kids.length, 0);
  assert.equal($("seeNext").hidden, true);
});

test("a time the guest sees in a month that's full for the host can still be picked", async () => {
  const { $, pending, tick } = runBookingPage();
  pending[0].done({ slots: [new Date(2027, 0, 31, 20).getTime()], full: { weeks: [], months: ["2027-01"] } });
  await tick();
  assert.equal($("seeNext").hidden, true);
  assert.equal($("fullLines").kids.length, 0);
  assert.equal($("grid").all().filter((e) => e.className.split(" ").includes("open")).length, 1);
});

test("a reply without full shows neither lines nor an error", async () => {
  const { $, pending, tick } = runBookingPage();
  pending[0].done({ slots: [new Date(2027, 0, 12, 10).getTime()] });
  await tick();
  assert.equal(pending.length, 1);
  assert.equal($("fullLines").kids.length, 0);
  assert.equal($("seeNext").hidden, true);
  assert.doesNotMatch($("times").textContent, /did not load|No open times/);
});

test("changing month clears the old full lines and button", async () => {
  const { $, pending, tick } = runBookingPage();
  pending[0].done({ slots: [], full: { weeks: ["2027-01-11"], months: ["2027-01"] } });
  await tick();
  assert.equal($("fullLines").kids.length, 1);
  assert.equal($("seeNext").hidden, false);
  $("next").onclick!();
  assert.equal($("fullLines").kids.length, 0, "the old lines go straight away");
  assert.equal($("seeNext").hidden, true);
  assert.equal(pending.length, 2);
  pending[1].done({ slots: [new Date(2027, 1, 10, 10).getTime()], full: { weeks: [], months: [] } });
  await tick();
  assert.equal($("fullLines").kids.length, 0);
  assert.equal($("seeNext").hidden, true);
});

test("booking form hints describe their field, and the slot list does not re-read itself", () => {
  const html = bookingPage(user, { ...et, location: { kind: "phone", caller: "owner" } } as never);
  assert.match(html, /<label for="f-email">Email<\/label><input id="f-email"[^>]*aria-describedby="emailHint">/);
  assert.match(html, /<span class="hint" id="emailHint">/);
  assert.match(html, /<label for="f-phone">Phone number<\/label><input id="f-phone"[^>]*aria-describedby="phoneHint">/);
  assert.doesNotMatch(html, /id="times" aria-live/);
  assert.match(html, /<p class="sr" id="timesStatus" role="status"><\/p>/);
  assert.match(html, /setAttribute\("aria-invalid", "true"\)/);
});

test("dashboard rows wrap or shrink instead of scrolling sideways at 320px", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  const range = read("../../web/events/Availability.tsx").split("function Range(")[1]!.split("\nfunction ")[0]!;
  assert.match(range, /<div className="flex flex-wrap items-center /);
  assert.equal(range.match(/type="time" className="w-0 [^"]*min-w-\[6\.5rem\][^"]*flex-1/g)?.length, 2, "both times can shrink, down to a whole time");
  const bookings = read("../../web/bookings/Bookings.tsx");
  assert.match(bookings, /className="flex flex-wrap items-center gap-2 font-semibold tabular-nums"/);
  assert.match(bookings, /href=\{"mailto:" \+ b\.guest_email\} className="[^"]*wrap-anywhere/);
});

test("the booking form shows the chosen time in full colour and an empty error line takes no room", () => {
  const html = bookingPage(user, et);
  assert.match(html, /#whenRow \{ color: var\(--foreground\); font-weight: 600; \}/);
  assert.match(html, /\.err:empty \{ position: absolute; \}/);
  assert.match(html, /<p class="err" id="err" role="alert"><\/p>/);
});

test("the confirmation shrinks the card, names the time zone and offers only Cancel for groups", () => {
  const one = bookingPage(user, { ...et, seats: 1 } as any), group = bookingPage(user, { ...et, seats: 5 } as any);
  assert.match(one, /\.book\.fin \{ max-width: 560px; min-height: 0; \}/);
  assert.match(one, /classList\.add\("fin"\)/);
  assert.match(one, /line\(tzName\(tz\), true\)/);
  assert.match(one, /"group":false/);
  assert.match(group, /"group":true/);
  assert.match(one, /cfg\.group \? say\("View or cancel booking"\) : say\("Move or cancel"\)/);
  assert.match(one, /\$\("doneMore"\)\.append\(a\)/, "moving or cancelling is a quiet link under the card");
});

test("the time list fades its last row while more times are below", () => {
  const html = bookingPage(user, et);
  assert.match(html, /\.slots\.more \{ mask-image: linear-gradient\(/);
  assert.match(html, /slots\.classList\.toggle\("more", slots\.scrollHeight - slots\.scrollTop - slots\.clientHeight > 1\)/);
  assert.match(html, /slots\.onscroll = fade; new ResizeObserver\(fade\)\.observe\(slots\)/);
});

test("the diary date has one look: a large figure with the day and month beside it, in the app and on the booking page", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  const art = read("../../web/ui/HeroArt.tsx");
  assert.doesNotMatch(art, /neutral-\d/, "HeroArt uses the shared tokens, not Tailwind neutrals");
  assert.match(art, /export function DiaryDate/);
  for (const p of ["bookings/Bookings", "events/Availability"]) assert.match(read(`../../web/${p}.tsx`), /<DiaryDate /);
  assert.match(bookingPage(user, et), /class="date"/);
});

test("an event type that needs approval says so before the guest sends it", () => {
  const html = bookingPage(user, { ...et, requires_approval: 1 });
  assert.match(html, /<li>Demo confirms each booking<\/li>/);
  assert.match(html, /id="bookBtn">Send request</);
  assert.match(html, /"bookLabel":"Send request"/);
  const plain = bookingPage(user, et);
  assert.match(plain, /id="bookBtn">Book meeting</);
  assert.doesNotMatch(plain, /confirms each booking/);
});

test("setup hints point deployed servers at their settings, and every calendar card says when it isn't set up", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  for (const f of ["auth/SignIn.tsx", "calendar/Calendars.tsx", "calendar/ZoomCard.tsx"]) {
    const src = read("../../web/" + f);
    assert.doesNotMatch(src, /\.dev\.vars/, f + " names .dev.vars, a local file");
    assert.doesNotMatch(src, /!s\.configured\) return null/, f + " hides itself when not set up");
  }
});

test("Change time goes back to the day the guest chose, without reloading", async () => {
  // Just enough DOM to run the booking page script.
  let focused: unknown = null;
  class El {
    kids: El[] = []; attrs: Record<string, string> = {}; className = ""; text = ""; hidden = false; disabled = false; type = "";
    onclick: (() => void) | null = null;
    get textContent() { return this.text + this.kids.map((k) => k.textContent).join(""); }
    set textContent(v: string) { this.text = v; this.kids = []; }
    append(...k: (El | string)[]) { for (const x of k) this.kids.push(typeof x === "string" ? Object.assign(new El(), { text: x }) : x); }
    setAttribute(k: string, v: string) { this.attrs[k] = v; }
    all(): El[] { return this.kids.flatMap((k) => [k, ...k.all()]); }
    querySelectorAll(sel: string) { return this.all().filter((e) => e.className.split(" ").includes(sel.slice(1))); }
    querySelector() { return new El(); }
    focus() { focused = this; }
    scrollIntoView() {}
    contains() { return false; }
    removeAttribute(k: string) { delete this.attrs[k]; }
    dataset: Record<string, string> = {}; tabIndex = 0; classList = { add() {}, remove() {}, toggle() {} };
    get childElementCount() { return this.kids.length; }
  }
  const ids = new Map<string, El>();
  const document = { getElementById: (id: string) => ids.get(id) ?? ids.set(id, new El()).get(id), createElement: () => new El(), querySelectorAll: () => [] };
  class FakeDate extends Date {
    constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(2026, 11, 1, 9); }
  }
  const at = (d: number, h: number) => new Date(2026, 11, d, h).getTime();
  let loads = 0;
  const fetch = async (url: string) => { if (url !== "/api/visit") loads++; return { ok: true, json: async () => ({ slots: [at(3, 10), at(29, 10), at(29, 11)] }) }; };
  const js = scripts(bookingPage(user, et))[0];
  new Function("document", "fetch", "matchMedia", "Date", "ResizeObserver", "location", js)(document, fetch, () => ({ matches: false }), FakeDate, class { observe() {} }, { search: "" });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  await tick();
  const $ = (id: string) => ids.get(id)!;
  const day = (n: string) => $("grid").all().find((b) => b.text === n && b.className.split(" ").includes("day"))!;
  assert.equal(day("3").attrs["aria-selected"], "true");
  day("29").onclick!();
  $("times").querySelectorAll(".slot")[1].onclick!();
  assert.equal($("pick").hidden, true);
  $("back").onclick!();
  await tick();
  assert.equal(loads, 1, "no second fetch");
  assert.equal($("pick").hidden, false);
  assert.equal(day("29").attrs["aria-selected"], "true");
  assert.equal(focused, $("times").querySelectorAll(".slot")[1]);
});

test("a blocked booking shows the contact box instead of the error line", async () => {
  const html = bookingPage(user, et);
  assert.match(html, /\.blocked \{ border: 1px solid var\(--destructive\); border-radius: var\(--r-sm\); padding: 16px;/);
  assert.match(html, /<div class="blocked" id="blocked" role="alert" hidden><p><svg class="icon"[^>]*>[\s\S]*?<\/svg><span id="blockedTitle"><\/span><\/p><p class="hint" id="blockedText"><\/p><\/div>/);
  const { $, pending, tick } = runBookingPage();
  pending[0].done({ slots: [new Date(2027, 0, 12, 10).getTime()], full: { weeks: [], months: [] } });
  await tick();
  const slot = $("times").all().find((e) => e.className.split(" ").includes("slot"))!;
  slot.onclick!();
  assert.equal($("blocked").hidden, true);
  const form = $("form"), fields: Record<string, any> = { name: { value: "Guest" }, email: { value: "guest@example.com", checkValidity: () => true } };
  Object.assign(form, { elements: { namedItem: (n: string) => fields[n] ?? null } });
  const submit = () => { void form.onsubmit!({ preventDefault() {}, target: form }); };

  submit();
  pending[1].done({ error: "We couldn't make this booking. Contact Demo another way.", code: "contact_host" }, false);
  await tick();
  assert.equal($("blocked").hidden, false);
  assert.equal($("blockedTitle").textContent, "We couldn't make this booking.");
  assert.equal($("blockedText").textContent, "Contact Demo another way.");
  assert.equal($("err").textContent, "");
  assert.equal($("bookBtn").disabled, false);
  assert.equal($("bookBtn").textContent, "Book meeting");

  submit();
  assert.equal($("blocked").hidden, true, "the box goes on the next try");
  pending[2].done({ error: "That time was just taken" }, false);
  await tick();
  assert.equal($("err").textContent, "That time was just taken");
  assert.equal($("blocked").hidden, true);

  submit();
  pending[3].done({ error: "We couldn't make this booking. Contact Demo another way.", code: "contact_host" }, false);
  await tick();
  assert.equal($("blocked").hidden, false);
  $("back").onclick!();
  await tick();
  assert.equal($("blocked").hidden, true, "Change time removes the box");
  assert.equal($("form").hidden, true);
});

test("adding guests stays off until the server and the profile switch it on", async () => {
  const allowed = bookingPage(user, { ...et, guests_off: 0 } as never);
  assert.match(allowed, /<button class="btn btn-quiet add-guest" type="button" id="addGuest">\+ Add guests<\/button>/);
  assert.match(allowed, /id="guestLabel">Guests<\/span>[\s\S]*id="addGuest"[\s\S]*id="guestHint" hidden>/, "boxes, button, note, as drawn");
  assert.match(allowed, /They get the invite and any changes\. Up to 10\./);
  assert.doesNotMatch(bookingPage(user, { ...et, guests_off: 1 } as never), /Add guests|id="guest(Block|List)"/);
  assert.doesNotMatch(bookingPage(user, { ...et, guests_off: 0, seats: 5 } as never), /Add guests/);
  const move = bookingPage(user, { ...et, guests_off: 0 } as never, "", null, { token: "t".repeat(32), start: Date.now() + 864e5 });
  assert.doesNotMatch(move, /Add guests|id="guestBlock"/);
  const { readFileSync } = await import("node:fs");
  const editor = readFileSync(new URL("../../web/events/EventTypes.tsx", import.meta.url), "utf8");
  assert.match(editor, /const phoneOnly = own \? spots\.length === 1 && spots\[0\]\.kind === "phone" : loc\.kind === "phone";/);
  assert.match(editor, /\{me\.colleague_guests === "on" && <Fixed on=\{fixed\("limits"\)\}><div className="flex items-start justify-between gap-4">[\s\S]*?Guests can add others[\s\S]*?Not on phone calls\. The calendar note holds the guest's number[\s\S]*?Up to 10 emails\. One booking[\s\S]*?checked=\{!phoneOnly && !guestsOff\}[\s\S]*?disabled=\{phoneOnly\}/);
  assert.match(editor, /\.\.\.\(me\.colleague_guests === "on" \? \{ guests_off: guestsOff \} : \{\}\)/);
  const b = { id: "b1", event_type_id: "et1", user_id: "u1", start_utc: Date.now() + 864e5, end_utc: Date.now() + 864e5 + 18e5, guest_name: "A", guest_email: "a@example.com", status: "confirmed", created_at: 0, answers: [] };
  assert.match(managePage(user, et, { ...b, guests: ["a@example.com", "b@example.com"] } as never, "t".repeat(32), null), /a@example\.com and b@example\.com are invited too\./);
  assert.match(managePage(user, et, { ...b, guests: ["a@example.com"] } as never, "t".repeat(32), null), /a@example\.com is invited too\./);
  assert.doesNotMatch(managePage(user, et, { ...b, guests: [] } as never, "t".repeat(32), null), /is invited too|are invited too/);
  assert.doesNotMatch(managePage(user, et, { ...b, status: "cancelled", guests: ["a@example.com"] } as never, "t".repeat(32), null), /is invited too/);
  assert.doesNotMatch(managePage(user, et, { ...b, status: "pending", guests: ["a@example.com"] } as never, "t".repeat(32), null), /is invited too/);
});

test("a guest adds, removes and books colleagues, and only those the server added are named", async () => {
  const { $, pending, tick } = runBookingPage({ ...et, guests_off: 0 });
  pending[0].done({ slots: [new Date(2027, 0, 12, 10).getTime()], full: { weeks: [], months: [] } });
  await tick();
  $("times").all().find((e) => e.className.split(" ").includes("slot"))!.onclick!();
  assert.equal($("guestList").hidden, true);
  for (let i = 0; i < 12; i++) $("addGuest").onclick!();
  const rows = () => $("guestRows").kids;
  assert.equal(rows().length, 10, "at most 10 boxes");
  assert.equal($("addGuest").disabled, true);
  assert.equal($("guestList").hidden, false);
  assert.equal(rows()[0].kids[0].type, "email");
  assert.equal(rows()[0].kids[0].attrs["aria-labelledby"], "guestLabel");
  assert.equal(rows()[0].kids[1].textContent, "×");
  assert.equal(rows()[0].kids[1].attrs["aria-label"], "Remove guest");
  rows()[9].kids[1].onclick!();
  assert.equal(rows().length, 9);
  assert.equal($("addGuest").disabled, false);
  rows()[0].kids[0].value = "a@example.com";
  rows()[1].kids[0].value = "  ";
  rows()[2].kids[0].value = "b@example.com";
  const form = $("form"), fields: Record<string, any> = { name: { value: "Guest" }, email: { value: "guest@example.com", checkValidity: () => true } };
  Object.assign(form, { elements: { namedItem: (n: string) => fields[n] ?? null } });
  form.querySelectorAll = ((sel: string) => sel === "[aria-invalid]" ? rows().map((r) => r.kids[0]).filter((i) => i.attrs["aria-invalid"]) : []) as any;
  const submit = () => { void form.onsubmit!({ preventDefault() {}, target: form }); };
  rows()[2].kids[0].value = "not-an-email";
  submit();
  assert.equal($("err").textContent, "Enter a valid email address.");
  assert.equal(pending.length, 1, "an invalid address stops the send");
  assert.equal(rows()[2].kids[0].attrs["aria-invalid"], "true");
  rows()[2].kids[0].value = "b@example.com";
  submit();
  assert.equal(pending.length, 2);
  assert.deepEqual(pending[1].body.guests, ["a@example.com", "b@example.com"]);
  assert.equal(rows()[2].kids[0].attrs["aria-invalid"], undefined, "the invalid mark clears on the next try");
  pending[1].done({ guests: ["a@example.com"] });
  await tick();
  assert.match($("doneText").textContent, /a@example\.com is invited too\./);
  assert.doesNotMatch($("doneText").textContent, /b@example\.com/);
});

test("the done screen joins several invited guests", async () => {
  const { $, pending, tick } = runBookingPage({ ...et, guests_off: 0 });
  pending[0].done({ slots: [new Date(2027, 0, 12, 10).getTime()], full: { weeks: [], months: [] } });
  await tick();
  $("times").all().find((e) => e.className.split(" ").includes("slot"))!.onclick!();
  $("addGuest").onclick!(); $("addGuest").onclick!();
  $("guestRows").kids[0].kids[0].value = "sam@sales.example.com";
  $("guestRows").kids[1].kids[0].value = "b@example.com";
  const form = $("form"), fields: Record<string, any> = { name: { value: "Guest" }, email: { value: "guest@example.com", checkValidity: () => true } };
  Object.assign(form, { elements: { namedItem: (n: string) => fields[n] ?? null } });
  void form.onsubmit!({ preventDefault() {}, target: form });
  assert.equal(pending.length, 2);
  pending[1].done({ guests: ["sam@sales.example.com", "b@example.com"] });
  await tick();
  assert.match($("doneText").textContent, /sam@sales\.example\.com and b@example\.com are invited too\./);
});

test("a request names no guests until the host approves it", async () => {
  const { $, pending, tick } = runBookingPage({ ...et, guests_off: 0 });
  pending[0].done({ slots: [new Date(2027, 0, 12, 10).getTime()], full: { weeks: [], months: [] } });
  await tick();
  $("times").all().find((e) => e.className.split(" ").includes("slot"))!.onclick!();
  $("addGuest").onclick!(); $("addGuest").onclick!();
  $("guestRows").kids[0].kids[0].value = "a@example.com";
  $("guestRows").kids[1].kids[0].value = "b@example.com";
  const form = $("form"), fields: Record<string, any> = { name: { value: "Guest" }, email: { value: "guest@example.com", checkValidity: () => true } };
  Object.assign(form, { elements: { namedItem: (n: string) => fields[n] ?? null } });
  void form.onsubmit!({ preventDefault() {}, target: form });
  assert.equal(pending.length, 2);
  pending[1].done({ pending: true, guests: ["a@example.com", "b@example.com"] });
  await tick();
  assert.equal($("doneTitle").textContent, "Request sent");
  assert.doesNotMatch($("doneText").textContent, /invited too/);
});

test("picking a phone call hides the guest block and sends no guests", async () => {
  const type = { ...et, guests_off: 0, location: { kind: "google_meet" }, places: [{ kind: "google_meet" }, { kind: "phone", caller: "owner" }] };
  assert.match(bookingPage(user, type as never), /\+ Add guests/);
  assert.match(bookingPage(user, { ...type, places: [{ kind: "phone", caller: "owner" }, { kind: "google_meet" }] } as never), /<div id="guestBlock" hidden>/);
  const { $, pending, tick, places, pickPlace } = runBookingPage(type as never);
  pending[0].done({ slots: [new Date(2027, 0, 12, 10).getTime()], full: { weeks: [], months: [] } });
  await tick();
  $("times").all().find((e) => e.className.split(" ").includes("slot"))!.onclick!();
  $("addGuest").onclick!();
  $("guestRows").kids[0].kids[0].value = "a@example.com";
  assert.equal(places.length, 2);
  assert.equal($("guestBlock").hidden, false);
  pickPlace("phone");
  assert.equal($("guestBlock").hidden, true);
  const form = $("form"), fields: Record<string, any> = { name: { value: "Guest" }, email: { value: "guest@example.com", checkValidity: () => true } };
  Object.assign(form, { elements: { namedItem: (n: string) => fields[n] ?? null } });
  void form.onsubmit!({ preventDefault() {}, target: form });
  assert.equal(pending.length, 2);
  assert.equal(pending[1].body.guests, undefined);
  pending[1].done({});
  await tick();
});

test("each dashboard screen has exactly one main landmark", async () => {
  const { readFileSync } = await import("node:fs");
  const mains = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8").match(/<main[\s>]/g)?.length ?? 0;
  assert.equal(mains("../../web/auth/SignIn.tsx"), 1);
  assert.equal(mains("../../web/auth/Welcome.tsx"), 1);
  // The dashboard's main comes from SidebarInset, so the page itself adds none.
  assert.equal(mains("../../web/ui/sidebar.tsx"), 1);
  assert.equal(mains("../../web/Dashboard.tsx"), 0);
});

test("a guest can still pick a time and send a move", async () => {
  const { $, pending, tick } = runBookingPage(undefined, { token: "t".repeat(32), start: Date.parse("2027-01-12T10:00:00Z") });
  pending[0].done({ slots: [new Date(2027, 0, 13, 10).getTime()] });
  await tick();
  $("times").all().find((e) => e.className.split(" ").includes("slot"))!.onclick!();
  const form = $("form");
  Object.assign(form, { elements: { namedItem: () => null }, querySelectorAll: () => [] });
  void form.onsubmit!({ preventDefault() {}, target: form });
  assert.match(String(pending.at(-1)!.url), /\/api\/manage\/t{32}\/reschedule/);
  $("back").onclick!();
});

test("the guest month arrows are the shared chevron icon, not text glyphs", () => {
  const html = bookingPage(user, et);
  assert.match(html, /id="prev"[^>]*aria-label="Previous month"><svg class="icon"/);
  assert.match(html, /id="next"[^>]*aria-label="Next month"><svg class="icon"/);
  assert.doesNotMatch(html, /&#8249;|&#8250;|‹|›/);
});

test("guest pages, emails and the desktop start page keep radii on --radius and spacing on a 4px grid", async () => {
  const { readFileSync } = await import("node:fs");
  const { buildMails } = await import("../mail/email.ts");
  const b = { id: "b1", event_type_id: "et1", user_id: "u1", start_utc: Date.now() + 864e5, end_utc: Date.now() + 864e5 + 18e5, guest_name: "A", guest_email: "a@example.com", status: "confirmed", created_at: 0, answers: [] };
  const desktop = readFileSync(new URL("../../desktop/page/index.html", import.meta.url), "utf8");
  const mail = buildMails("booked", { env: { APP_NAME: "booking" } as never, user: user as never, et: et as never, b: { ...b, origin: "https://x.test", ics_seq: 0 } as never })[0].html;
  for (const html of [profilePage(user, [{ ...et, where: null }], ""), bookingPage(user, et), managePage(user, et, b, "t".repeat(32), null), desktop, mail]) {
    assert.doesNotMatch(html, /--r-(sm|md): \d/, "radii come from --radius");
    // 1-2px nudges are fine; any larger padding, margin or gap sits on the 4px grid.
    for (const [rule, value] of html.matchAll(/(?:padding|margin|gap)[a-z-]*: ?([^;"}]+)/g))
      for (const px of value.matchAll(/(\d+)px/g)) assert.ok(+px[1] <= 2 || +px[1] % 4 === 0, rule);
  }
  assert.doesNotMatch(desktop, /font-weight: 600; font-size: 13px/, "desktop labels match the shared field labels");
});

test("in dark mode cards sit above the grey page, and on phones the page has one ground", async () => {
  const { readFileSync } = await import("node:fs");
  const dark = readFileSync(new URL("./tokens.css", import.meta.url), "utf8").split("prefers-color-scheme: dark")[1];
  const value = (name: string) => parseInt(dark.match(new RegExp(`--${name}: #([0-9a-f]{2})`))![1], 16);
  assert.ok(value("card") > value("background"), "dark --card must be lighter than the page");
  const phone = bookingPage(user, et).split("@media (max-width: 620px)")[1];
  assert.match(phone, /body \{ background: var\(--background\); \}/);
});

test("guest pages carry their owner's logo and colours, and nobody else's", async () => {
  const { brandStyle, THEME } = await import("./theme.ts");
  const b = { id: "b1", event_type_id: "et1", user_id: "u1", start_utc: Date.now() + 864e5, end_utc: Date.now() + 864e5 + 18e5, guest_name: "A", guest_email: "a@example.com", status: "confirmed", created_at: 0, answers: [] };
  const pages = (u: any) => [profilePage(u, [], ""), bookingPage(u, et), bookingPage(u, et, "", null, null, "once1"), bookingPage(u, et, "", null, { token: "t".repeat(32), start: b.start_utc }), managePage(u, et, b, "t".repeat(32), null)];
  const mine = { ...user, name: 'Sam "S" <Lee>', logo_key: "logo-u1/abc", brand_color: "#8a2be2", open_color: "#ffd400", hide_app_name: 1 };
  for (const html of pages(mine)) {
    assert.match(html, /<img class="logo" src="\/photos\/logo-u1\/abc" alt="Sam &#34;S&#34; &#60;Lee&#62;">/);
    assert.match(html, /<link rel="icon" href="\/photos\/logo-u1\/abc">/);
    assert.doesNotMatch(html, /favicon\.svg/);
    assert.ok(html.indexOf("--primary:#8a2be2") > html.indexOf("--primary: oklch"), "after the usual colours, so it wins");
    assert.equal((html.match(/<style>/g) ?? []).length, 2);
  }
  for (const html of pages(user)) {
    assert.doesNotMatch(html, /class="logo"|8a2be2|calendar\.svg/);
    assert.match(html, /favicon\.svg/);
    assert.equal((html.match(/<style>/g) ?? []).length, 1, "nothing set adds nothing");
  }
  assert.match(profilePage({ ...user, hide_app_name: 1 }, [], ""), /calendar\.svg/);
  assert.equal(brandStyle({ ...user, brand_color: "red;}</style><script>" }), "", "a bad value never reaches the page");
  assert.match(THEME, /--background: #1c1c1e/);
  assert.doesNotMatch(brandStyle(mine), /--background/);
});

test("the terms and About both offer the source code from the one address", () => {
  assert.match(termsPage({ APP_NAME: "booking" } as never), new RegExp(`<a href="${SOURCE_URL}">Source code</a>`));
  assert.match(readFileSync(new URL("../../web/account/About.tsx", import.meta.url), "utf8"), /<a href=\{SOURCE_URL\}[^>]*>Source code</);
});

test("a guest picks a length only when there are several, and never while moving", () => {
  const several = { ...et, minutes: 30, lengths: [{ minutes: 30 }, { minutes: 15 }, { minutes: 60 }] }, html = bookingPage(user, several as never);
  assert.deepEqual([...html.matchAll(/name="minutes" value="(\d+)"( checked)?/g)].map((m) => m[1] + (m[2] ?? "")), ["15", "30 checked", "60"]);
  assert.match(html, /How long\?/);
  for (const page of [bookingPage(user, et), bookingPage(user, several as never, "", null, { token: "t".repeat(32), start: 1 })]) assert.doesNotMatch(page, /How long\?<|name="minutes"/);
});

test("a guest picks a place only when there are several, and gives a number only when the owner calls", () => {
  const places = [{ kind: "google_meet" }, { kind: "in_person", address: "12 Sample Street", area: "Kolkata" }, { kind: "phone", caller: "owner" }], type = { ...et, location: places[0], places };
  const html = bookingPage(user, type as never, "", "Google Meet");
  assert.deepEqual([...html.matchAll(/name="place" value="(\w+)"( checked)?( data-calls)?/g)].map((m) => m[1] + (m[2] ?? "") + (m[3] ?? "")), ["google_meet checked", "in_person", "phone data-calls"]);
  assert.match(html, /In person, Kolkata<span class="hint">You'll get the address once you book\.<\/span>/);
  assert.match(html, /id="phoneBox" hidden>/);
  assert.doesNotMatch(bookingPage(user, { ...type, requires_approval: 1 } as never), /get the address once you book/, "a request's page and mail have no address");
  assert.doesNotMatch(html, /12 Sample Street/, "the address only goes to booked guests");
  assert.match(bookingPage(user, { ...type, location: places[2], places: [places[2], places[0]] } as never), /id="phoneBox"><label/);
  assert.match(bookingPage(user, { ...et, location: places[2] } as never), /will call you on this number/);
  for (const page of [bookingPage(user, et), bookingPage(user, type as never, "", null, { token: "t".repeat(32), start: 1 })]) assert.doesNotMatch(page, /name="place" value/);
});

test("guests read the cutoff before they book, when there is one", () => {
  assert.match(bookingPage(user, { ...et, change_hours: 24 } as never), /You can cancel or move until 24 hours before\./);
  assert.match(bookingPage(user, { ...et, change_hours: 1 } as never), /You can cancel or move until 1 hour before\./);
  assert.doesNotMatch(bookingPage(user, et), /You can cancel or move until/);
  const b = { id: "b1", start_utc: Date.now() + 1000, end_utc: Date.now() + 18e5, status: "confirmed", guest_name: "A", guest_email: "a@example.com", answers: [], change_hours: 24 };
  const closed = (type: object, h = 24) => managePage(user, { ...et, ...type } as never, { ...b, change_hours: h } as never, "t".repeat(32), null);
  for (const type of [{ seats: 5 }, { requires_approval: 1 }]) {
    assert.match(bookingPage(user, { ...et, ...type, change_hours: 24 } as never), /You can cancel until 24 hours before\./, "these can't be moved");
    assert.match(closed(type), /You could cancel until 24 hours before\./);
  }
  assert.match(closed({ seats: 1 }), /You could move or cancel until 24 hours before\./);
  assert.match(closed({ seats: 1 }, 1), /You could move or cancel until 1 hour before\./);
});

test("a moved phone call shows no camera on the booked page", async () => {
  const { $, pending, tick } = runBookingPage(undefined, { token: "t".repeat(32), start: Date.parse("2027-01-12T10:00:00Z"), inPerson: false, online: false });
  pending[0].done({ slots: [new Date(2027, 0, 13, 10).getTime()] });
  await tick();
  $("times").all().find((e) => e.className.split(" ").includes("slot"))!.onclick!();
  const form = $("form");
  Object.assign(form, { elements: { namedItem: () => null }, querySelectorAll: () => [] });
  void form.onsubmit!({ preventDefault() {}, target: form });
  pending.at(-1)!.done({});
  await tick();
  assert.equal($("doneVideo").hidden, true);
  assert.equal($("doneActs").prior, $("doneText"), "the sentence about the invite sits above the button, as on sheet 78");
});

test("several meetings in person date the card by the guest's clock, as the list does", () => {
  const { $, window } = runBookingPage(), first = Date.parse("2027-01-13T11:00:00Z");
  // There it's already the 14th.
  window.done!([first, first + 7 * 864e5], { place: "12 Sample Street", online: false, zone: "Pacific/Kiritimati" });
  assert.equal($("dN").textContent, String(new Date(first).getDate()));
});

test("in person, the calendar buttons are marked to be lightly filled", () => {
  const { $, window } = runBookingPage(), at = Date.parse("2027-01-13T11:00:00Z");
  window.done!([at], { place: "12 Sample Street", online: false, zone: "UTC" });
  assert.equal($("doneAdd").dataset.soft, "1");
  assert.match(bookingPage(user, et), /#doneAdd\[data-soft="1"\] \.btn \{ background: var\(--accent\)/);
});

test("times that couldn't be read are asked for once more by themselves, then the page says so", async () => {
  const { $, pending, tick } = runBookingPage(), off = { error: "The calendar could not be checked. Try again in a moment." };
  pending[0].done(off, false, 503);
  await tick();
  assert.equal(pending.length, 2, "asked again");
  assert.equal(pending[1].url.href, pending[0].url.href);
  pending[1].done(off, false, 503);
  await tick();
  assert.equal(pending.length, 2, "only once");
  assert.equal($("timesStatus").textContent, off.error);
});
