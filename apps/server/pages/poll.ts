// A poll's page.
import { THEME, brandStyle, esc, icon, marks, tabIcon } from "./theme.ts";
import { ampm, say } from "./words.ts";
import type { PollView } from "../polls/polls.ts";
import { BOT_CHECK_SCRIPT, PAGE_CSS, legal, inWords } from "./layout.ts";

/** A poll's page: each time with how many can make it, and the visitor's own answer. Never who answered. edit: the private part of a link that changes one answer. */
export function pollPage(v: PollView, edit: string | null, turnstile: string | null, mail: boolean): string {
  const { poll, user, et, options, mine } = v, owner = esc(user.name);
  const booked = poll.status === "booked" ? options.find((o) => o.id === poll.option_id) : null;
  const none = v.open && !options.some((o) => o.free), form = v.open && !none;
  const count = (o: PollView["options"][number]) => [o.yes === 1 ? say("1 can make it") : o.yes ? say("{n} can make it", { n: o.yes }) : "", o.maybe ? say("{n} if needed", { n: o.maybe }) : ""].filter(Boolean).join(", ") || say("Nobody yet");
  const pick = (o: PollView["options"][number], value: string, label: string) =>
    `<label><input type="radio" name="${esc(o.id)}" value="${value}" required${mine?.choices[o.id] === value ? " checked" : ""}><span>${label}</span></label>`;
  const data = JSON.stringify({ token: poll.token, edit, hour12: ampm(user) }).replace(/</g, "\\u003c");
  return inWords(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${tabIcon(user)}
<link rel="preload" href="/app/fonts/inter-tight-latin.woff2" as="font" type="font/woff2" crossorigin>
<meta name="robots" content="noindex">
<meta name="referrer" content="no-referrer">
<title>${say("{event} with {name}", { event: esc(poll.title), name: owner })}</title>
<style>${THEME}${PAGE_CSS}
  .facts { margin-top: 8px; color: var(--muted-foreground); display: flex; flex-wrap: wrap; gap: 8px 16px; }
  .facts span { display: inline-flex; align-items: center; gap: 8px; }
  .lead { margin-top: 16px; }
  .note { margin-top: 24px; padding: 12px 16px; border-radius: var(--r-sm); background: var(--accent); }
  .times { margin-top: 24px; border-top: 1px solid var(--border); }
  .times fieldset { border: 0; border-bottom: 1px solid var(--border); margin: 0; padding: 16px 0; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 24px; align-items: center; }
  .times legend { float: left; padding: 0; font-weight: 500; }
  .times .count { grid-column: 1; font-size: var(--text-sm); color: var(--muted-foreground); font-variant-numeric: tabular-nums; }
  .times .gone legend { color: var(--muted-foreground); text-decoration: line-through; }
  .seg { grid-column: 2; grid-row: 1 / span 2; display: inline-flex; border: 1px solid var(--input); border-radius: var(--r-sm); }
  .times .gone .seg { border: 0; font-size: var(--text-sm); color: var(--muted-foreground); }
  .seg label { position: relative; display: grid; cursor: pointer; font-size: var(--text-sm); font-weight: 500; }
  .seg label + label { border-left: 1px solid var(--input); }
  .seg input { position: absolute; inset: 0; opacity: 0; margin: 0; cursor: pointer; }
  .seg span { display: grid; place-items: center; min-height: 44px; padding: 0 12px; border-radius: calc(var(--r-sm) - 1px); }
  .seg label:hover span { background: var(--secondary); }
  .seg input:checked + span { background: var(--accent); color: var(--accent-foreground); }
  .seg input[value="yes"]:checked + span { background: var(--primary); color: var(--primary-foreground); }
  .seg input:focus-visible + span { outline: 2px solid var(--ring); outline-offset: 2px; }
  .you { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; margin: 24px 0; }
  .small { margin-top: 16px; font-size: var(--text-sm); color: var(--muted-foreground); }
  .seen { margin-bottom: 16px; }
  .err { color: var(--destructive); }
  .link { display: flex; gap: 8px; margin-top: 12px; }
  .link input { flex: 1; min-width: 0; }
  @media (max-width: 600px) {
    .times fieldset, .you { grid-template-columns: minmax(0, 1fr); }
    .seg { grid-column: 1; grid-row: auto; margin-top: 12px; }
    .seg label { flex: auto; }
    .seg span { padding: 0 8px; }
  }
  /* At very large text three answers side by side break their words. */
  @media (max-width: 15em) {
    .seg { flex-direction: column; }
    .seg label + label { border-left: 0; border-top: 1px solid var(--input); }
  }
</style>
${brandStyle(user)}</head>
<body>
<div class="shell">
<main class="card">
  ${marks(user, 72)}
  <h1>${say("{event} with {name}", { event: esc(poll.title), name: owner })}</h1>
  <p class="facts"><span>${icon("clock")}${say("{n} minutes", { n: et.minutes })}</span>${form || booked ? `<span>${icon("calendar")}<span id="tz"></span></span>` : ""}</p>
  ${booked ? `<p class="note">${say("{name} picked {time}.", { name: owner, time: `<strong><time data-at="${booked.start_utc}"></time></strong>` })}${mail ? " " + say("If you're invited, the details are in your email.") : ""}</p>`
    : poll.status !== "open" ? `<p class="note">${say("This poll is closed.")}</p>`
    : !v.open ? `<p class="note">${say("This poll isn't taking answers any more. {name} will pick a time.", { name: owner })}</p>`
    : none ? `<p class="note">${say("None of these times are free any more. {name} can suggest new ones.", { name: owner })}</p>`
    : `<div id="ask">
  <p class="lead">${say("Which times work for you? {name} will pick one.", { name: owner })}</p>
  ${poll.closes_at ? `<p class="small">${say("Answer by {time}.", { time: `<time data-at="${poll.closes_at}"></time>` })}</p>` : ""}
  ${v.checked ? "" : `<p class="note">${say("{name}'s calendar can't be checked right now, so the times will be confirmed later.", { name: owner })}</p>`}
  <form id="form">
    <div class="times">${options.map((o) => `
      <fieldset${o.free ? "" : ' class="gone"'}>
        <legend><time data-at="${o.start_utc}"></time></legend>
        <span class="count">${count(o)}</span>
        <div class="seg">${o.free ? pick(o, "yes", say("Works")) + pick(o, "maybe", say("If needed")) + pick(o, "no", say("Doesn't work")) : say("No longer free")}</div>
      </fieldset>`).join("")}
    </div>
    <div class="you">
      <label class="field">${say("Name")}<input name="your_name" autocomplete="name" maxlength="100" required value="${esc(mine?.name ?? "")}"></label>
      <label class="field">${say("Email")}<input name="your_email" type="email" autocomplete="email" maxlength="320" required value="${esc(mine?.email ?? "")}"></label>
    </div>
    ${turnstile ? `<div class="cf-turnstile" data-sitekey="${esc(turnstile)}"></div>` : ""}
    <p class="err" id="err" role="alert" hidden></p>
    ${v.seen ? `<p class="small seen">${say("Once it's booked, other guests can see your name and email.")}</p>` : ""}
    <button class="btn btn-primary" type="submit" id="send">${mine ? say("Save changes") : say("Send answers")}</button>
    <p class="small">${say("Only {name} sees who answered. Answers are deleted 30 days after the poll closes.", { name: owner })}</p>
  </form>
  </div>
  <div id="done" class="note" tabindex="-1" hidden>
    <p>${mine ? say("Your changes are saved.") : say("Your answers are in. {name} will pick a time.", { name: owner })}</p>
    ${mine ? "" : `<p class="small">${say("Keep this link in case you need to change them. It's only for you.")}</p>
    <div class="link"><input id="mine" aria-label="${say("Your private link")}" readonly><button class="btn" type="button" id="copy">${say("Copy link")}</button></div>`}
  </div>`}
</main>
${legal()}
</div>
${form && turnstile ? `${BOT_CHECK_SCRIPT}` : ""}
<script>
const cfg = ${data}, $ = (id) => document.getElementById(id);
const at = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: cfg.hour12 });
for (const t of document.querySelectorAll("time[data-at]")) { const ms = Number(t.dataset.at); t.textContent = at.format(ms); t.dateTime = new Date(ms).toISOString(); }
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
if ($("tz")) $("tz").textContent = say("Times are in {zone}.", { zone: tzName(tz) });
if ($("form")) $("form").onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target), choices = {};
  for (const r of e.target.querySelectorAll(".seg input:checked")) choices[r.name] = r.value;
  $("send").disabled = true; $("err").hidden = true;
  let r, body = {};
  try {
    r = await fetch("/api/poll/" + cfg.token, { method: "POST", headers: JSON_IN, body: JSON.stringify({
      name: f.get("your_name"), email: f.get("your_email"), timezone: tz, choices, edit: cfg.edit || undefined, turnstile: f.get("cf-turnstile-response") || undefined }) });
    body = await r.json().catch(() => ({}));
  } catch { r = { ok: false }; }
  $("send").disabled = false;
  // A Turnstile token works once, so a failed try needs a fresh one.
  if (!r.ok) { if (window.turnstile) turnstile.reset(); $("err").hidden = false; $("err").textContent = body.error || say("Your answers did not go through. Try again."); return; }
  $("ask").hidden = true; $("done").hidden = false; $("done").focus();
  if ($("mine")) $("mine").value = location.origin + keep("/poll/" + cfg.token + "/" + body.edit);
};
if ($("copy")) $("copy").onclick = async () => {
  $("mine").select();
  try { await navigator.clipboard.writeText($("mine").value); $("copy").textContent = say("Copied"); } catch { document.execCommand("copy"); }
};
</script>
</body>
</html>`);
}
