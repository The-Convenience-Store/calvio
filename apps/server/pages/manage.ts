// A guest's own booking.
import { changesClosed, movesUsed } from "../bookings/cutoff.ts";
import { asksGuest, type Booking, type EventType, type User } from "../bookings/booking.ts";
import type { restOf, runOf } from "../bookings/series.ts";
import { THEME, brandStyle, esc, icon, marks, tabIcon } from "./theme.ts";
import { ampm, now, say } from "./words.ts";
import { PAGE_CSS, legal, inWords, OPT_CSS } from "./layout.ts";

/** A guest's own booking: details, then Move and Cancel while it's still ahead. */
export function managePage(user: User, et: EventType, b: Booking, token: string, detail: string | null, mail = true, run: Awaited<ReturnType<typeof runOf>> = null, rest: Awaited<ReturnType<typeof restOf>> | null = null): string {
  // run: every meeting booked together with this one. rest: what cancelling this one and the later ones would do.
  const at = run?.findIndex((r) => r.id === b.id) ?? -1, later = rest && rest.list.length > 1 ? rest : null;
  const state = ["cancelled", "declined"].includes(b.status) ? b.status : b.end_utc <= Date.now() ? "past" : b.status === "pending" ? "pending" : "open";
  if (state === "pending") detail = null; // the place and link wait for approval
  const owner = esc(user.name), again = et.page ? `<a href="/${esc(et.page)}">${say("the team's page")}</a>` : `<a href="/${esc(user.handle)}">${say("{name}'s page", { name: owner })}</a>`;
  const closed = (state === "open" || state === "pending") && changesClosed(b), noMove = et.seats > 1 || Boolean(et.requires_approval), h = b.change_hours, who = { name: owner, email: esc(user.email) };
  const until = !closed ? "" : noMove
    ? h === 1 ? say("You could cancel until 1 hour before. To change it now, write to {name} at {email}.", who) : say("You could cancel until {n} hours before. To change it now, write to {name} at {email}.", { n: h!, ...who })
    : h === 1 ? say("You could move or cancel until 1 hour before. To change it now, write to {name} at {email}.", who) : say("You could move or cancel until {n} hours before. To change it now, write to {name} at {email}.", { n: h!, ...who });
  const used = !closed && !noMove && state === "open" && movesUsed(b);
  const asks = state === "open" && asksGuest(b, et), coming = state === "open" && et.confirm_hours != null && b.confirmed_for === b.start_utc;
  const after = b.status === "confirmed" ? et.after_booking : null, note = after?.kind === "message" ? after : null;
  const data = JSON.stringify({ token, start: b.start_utc, end: b.end_utc, hour12: ampm(user), run: run?.map((r) => r.start_utc) }).replace(/</g, "\\u003c");
  // Colleagues hear nothing until the host approves, and nobody is invited to a meeting that is off.
  const gs = state === "open" ? b.guests ?? [] : [];
  const invited = !gs.length ? "" : gs.length === 1 ? say("{email} is invited too.", { email: esc(gs[0]) })
    : say("{emails} are invited too.", { emails: new Intl.ListFormat(now().lang).format(gs.map((e) => esc(e))) });
  return inWords(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${tabIcon(user)}
<link rel="preload" href="/app/fonts/inter-tight-latin.woff2" as="font" type="font/woff2" crossorigin>
<meta name="robots" content="noindex">
<meta name="referrer" content="no-referrer">
<title>${say("Your booking with {name}", { name: owner })}</title>
<style>${THEME}${PAGE_CSS}
  .ticket { margin-top: 24px; padding: 24px; background: var(--card); border: 1px solid var(--border); border-radius: var(--r-md); }
  .when { font-family: var(--font-display); font-size: var(--text-2xl); line-height: 1.2; font-variant-numeric: tabular-nums; }
  @media (max-width: 15em) { .when { font-size: var(--text-xl); } }
  .ticket .facts { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--border); font-size: var(--text-sm); }
  .facts { margin-top: 8px; color: var(--muted-foreground); display: flex; flex-wrap: wrap; gap: 8px 16px; }
  .facts span { display: inline-flex; align-items: center; gap: 8px; }
  .acts > .btn-quiet:first-child { margin-left: -12px; }
  .acts { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 24px; }
  .cancel { display: grid; gap: 12px; margin-top: 24px; }
  .cancel[hidden] { display: none; }
  .btn-stop { background: var(--destructive); border-color: var(--destructive); color: var(--background); }
  .note { margin-top: 24px; padding: 12px 16px; border-radius: var(--r-sm); background: var(--accent); }
  .after p { white-space: pre-wrap; overflow-wrap: anywhere; }
  .after ul { list-style: none; padding: 0; margin: 8px 0 0; display: grid; gap: 4px; }
  .note.wait { background: var(--sun-soft); color: var(--sun-soft-foreground); }
  .err { color: var(--destructive); min-height: 1.5em; }
  .run { margin-top: 32px; }
  .run h2 { font-size: var(--text-base); }
  .run ul { list-style: none; margin: 8px 0 0; padding: 0; border-top: 1px solid var(--border); font-variant-numeric: tabular-nums; }
  .run li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 16px; padding: 12px 0; border-bottom: 1px solid var(--border); }
  .run span { color: var(--muted-foreground); }
${OPT_CSS}  .invited { margin-top: 12px; font-size: var(--text-sm); color: var(--muted-foreground); }
</style>
${brandStyle(user)}</head>
<body>
<div class="shell">
<main class="card">
  ${marks(user, 72)}
  <h1>${say("{event} with {name}", { event: esc(et.title), name: esc(user.name) })}</h1>
  <div class="ticket"><p class="when" id="when"></p>
  <p class="facts"><span>${icon("clock")}${say("{n} minutes", { n: et.minutes })}</span>${detail ? `<span>${icon("pin")}${esc(detail)}</span>` : ""}</p></div>
  ${invited ? `<p class="invited">${invited}</p>` : ""}
  ${note ? `<div class="note after"><p>${esc(note.text)}</p>${note.links.length ? `<ul>${note.links.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a></li>`).join("")}</ul>` : ""}</div>` : ""}
  ${state === "cancelled" ? `<p class="note">${b.cancelled_by === "unconfirmed" ? say("We didn't hear from you, so this booking was cancelled.") : say("This booking was cancelled.")} ${say("To meet, book a new time on {page}.", { page: again })}</p>`
    : state === "declined" ? `<p class="note">${say("{name} couldn't take this time.", { name: owner })} ${say("To meet, ask for another time on {page}.", { page: again })}</p>`
    : state === "past" ? `<p class="note">${say("This meeting has already happened, so it can't be changed.")}</p>`
    : `${state === "pending" ? `<p class="note wait">${say("Waiting for {name} to confirm.", { name: owner })}${mail ? " " + say("You'll get an email either way.") : ""}</p>` : et.requires_approval ? `<p class="note">${say("{name} approves each time. To change it, cancel this booking and ask for another.", { name: owner })}</p>` : ""}${asks ? `<p class="note">${say("Are you coming? {name} would like to know.", { name: owner })}${b.release_at ? " " + say("If you don't answer, this meeting may be cancelled.") : ""}</p>` : coming ? `<p class="note">${say("You're coming. {name} can see that.", { name: owner })}</p>` : ""}<p class="err" id="yesErr" role="alert" hidden></p><div class="acts" id="acts">
    ${asks ? `<button class="btn btn-primary" type="button" id="yes">${say("Yes, I'm coming")}</button>` : ""}
    ${state === "open" && b.meet_url && /^https:[/][/]/.test(b.meet_url) ? `<a class="btn${asks ? "" : " btn-primary"}" href="${esc(b.meet_url)}" target="_blank" rel="noopener">${say("Join meeting")}</a>` : ""}
    ${closed || used || state === "pending" || noMove ? "" : `<a class="btn${b.meet_url || asks ? "" : " btn-primary"}" href="/manage/${esc(token)}/reschedule">${say("Move")}</a>`}
    ${closed ? "" : `<button class="btn btn-quiet btn-danger" type="button" id="cancelOpen">${state === "pending" ? say("Withdraw request") : say("Cancel booking")}</button>`}
  </div>
  ${used ? `<p class="note">${say("You've moved this booking as often as you can. To move it again, write to {name} at {email}. You can still cancel.", who)}</p>` : ""}
  ${closed ? `<p class="note"><strong>${say("Changes are closed.")}</strong> ${until}</p>` : `<form class="cancel" id="cancel" hidden>
    ${later ? `<div class="qs"><fieldset><legend>${say("What to cancel")}</legend>
      <label class="opt"><input type="radio" name="rest" value="" checked>${say("Just this meeting")}</label>
      <label class="opt"><input type="radio" name="rest" value="1">${later.list.length === 2 ? say("This one and the one after it") : say("This one and the {n} after it", { n: later.list.length - 1 })}</label></fieldset></div>` : ""}
    <label class="field">${say("Reason for cancelling")} <span class="hint">${say("Optional. {name} will see it.", { name: owner })}</span>
      <textarea name="reason" rows="3" maxlength="500"></textarea></label>
    <p class="err" id="err" role="alert"></p>
    <div class="acts">
      <button class="btn btn-stop" type="submit" id="cancelBtn">${say("Yes, cancel booking")}</button>
      <button class="btn btn-quiet" type="button" id="keep">${say("Keep booking")}</button>
    </div>
  </form>`}`}
  ${run && run.length > 1 ? `<section class="run"><h2>${say("Meeting {n} of {total}", { n: at + 1, total: run.length })}</h2><ul>${run.map((r, i) => {
    const said = r.status === "cancelled" ? say("Cancelled") : r.end_utc <= Date.now() ? say("Done") : "";
    return `<li>${i === at ? `<strong data-n="${i}" aria-current="page"></strong>` : `<a data-n="${i}" href="/manage/${esc(r.token)}"></a>`}${said || i === at ? `<span>${said || say("This meeting")}</span>` : ""}</li>`;
  }).join("")}</ul></section>` : ""}
</main>
${legal()}
</div>
<script>
const cfg = ${data};
const F = (o) => new Intl.DateTimeFormat(locale, o);
const day = F({ weekday: "long", month: "long", day: "numeric" }), time = F({ hour: "numeric", minute: "2-digit", hour12: cfg.hour12 });
document.getElementById("when").textContent = say("{day}, {start} to {end}", { day: day.format(cfg.start), start: time.format(cfg.start), end: time.format(cfg.end) });
const $ = (id) => document.getElementById(id);
for (const a of document.querySelectorAll("[data-n]")) a.textContent = day.format(cfg.run[a.dataset.n]) + ", " + time.format(cfg.run[a.dataset.n]);
const one = $("cancelBtn")?.textContent, rest = () => $("cancel").elements.namedItem("rest")?.value === "1";
for (const x of document.querySelectorAll('[name="rest"]')) x.onchange = () => {
  $("cancelBtn").textContent = rest() ? say("Yes, cancel them all") : one;
};
if ($("yes")) $("yes").onclick = async () => {
  $("yes").disabled = true; $("yesErr").hidden = true;
  let r, body = {};
  try {
    r = await fetch("/api/manage/" + cfg.token + "/confirm", { method: "POST", headers: JSON_IN, body: JSON.stringify({ start: cfg.start }) });
    body = await r.json().catch(() => ({}));
  } catch { r = { ok: false }; }
  if (r.ok) return location.reload();
  $("yes").disabled = false; $("yesErr").hidden = false;
  $("yesErr").textContent = body.error || say("That did not go through. Try again.");
};
if ($("cancelOpen")) {
  $("cancelOpen").onclick = () => { $("acts").hidden = true; $("cancel").hidden = false; $("cancel").querySelector("textarea").focus(); };
  $("keep").onclick = () => { $("cancel").hidden = true; $("acts").hidden = false; $("cancelOpen").focus(); };
  $("cancel").onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("cancelBtn"); btn.disabled = true;
    let r, body = {};
    try {
      r = await fetch("/api/manage/" + cfg.token + "/cancel", { method: "POST", headers: JSON_IN,
        body: JSON.stringify({ reason: e.target.elements.namedItem("reason").value, rest: rest() || undefined }) });
      body = await r.json().catch(() => ({}));
    } catch { r = { ok: false }; }
    btn.disabled = false;
    if (!r.ok) { $("err").textContent = body.error || say("The cancellation did not go through. Try again."); return; }
    location.reload();
  };
}
</script>
</body>
</html>`);
}
