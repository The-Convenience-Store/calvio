// Public booking page. Colours and type come from theme.ts, so the brand kit lands in one place.
import { changesClosed, movesUsed } from "../bookings/cutoff.ts";
import { picked } from "../events/lengths.ts";
import { locationLabel, type Location } from "../events/location.ts";
import { asksGuest, type Booking, type Env, type EventType, type Repeats, type User } from "../bookings/booking.ts";
import { colleaguesOn } from "../bookings/colleagues.ts";
import type { restOf, runOf } from "../bookings/series.ts";
import { THEME, brandStyle, esc, icon, marks, tabIcon } from "./theme.ts";
import { LANGS, ampm, dated, now, resay, say, scriptWords } from "./words.ts";
import { SOURCE_URL } from "../shared/source.ts";
import { keepDays, type Form, type prefill } from "../forms/forms.ts";
import { MAX_ANSWER, type Question } from "../events/questions.ts";
import type { findInvite } from "../teams/teams.ts";
import type { PollView } from "../polls/polls.ts";

/** Loads the bot check. On an owner's own web address index.ts swaps it for a frame from this server's address. */
export const BOT_CHECK_SCRIPT = `<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`;
/** Title and social preview tags, so a shared link shows a clean card. unlisted: a page only one guest has, never for search engines. */
function shareTags(origin: string, path: string, title: string, description: string, user: User, unlisted = false) {
  const tag = (k: string, v: string) => `<meta property="${k}" content="${esc(v)}">`;
  return [
    `<title>${esc(title)}</title>`,
    user.shared_at && !unlisted ? "" : `<meta name="robots" content="noindex">`,
    `<meta name="description" content="${esc(description)}">`,
    tag("og:title", title), tag("og:description", description), tag("og:type", "website"), tag("og:url", origin + path),
    user.photo_key ? tag("og:image", origin + "/photos/" + user.photo_key) : "",
    `<meta name="twitter:card" content="summary">`,
  ].filter(Boolean).join("\n");
}

const PAGE_CSS = `
  body { background: var(--canvas); }
  .shell { min-height: 100vh; display: grid; place-items: center; align-content: center; gap: 16px; padding: 32px 16px; }
  .card { width: 100%; max-width: 640px; background: var(--background); padding: 32px; }
  .avatar { width: 64px; height: 64px; border-radius: 50%; object-fit: cover; margin-bottom: 16px; font-size: var(--text-2xl); }
  .card h1 { font-size: var(--text-3xl); letter-spacing: -0.02em; }
  .welcome { white-space: pre-wrap; color: var(--muted-foreground); margin-top: 12px; max-width: 60ch; }
  .events { list-style: none; margin: 0; padding: 0; }
  .home { width: 100%; max-width: 480px; display: grid; gap: 24px; }
  .home .who { display: flex; align-items: center; gap: 12px; }
  .home .who .avatar { width: 48px; height: 48px; margin: 0; flex: none; }
  .home .logo { margin: 0; }
  .home .name { font-weight: 600; }
  .home .welcome { margin: 0; font-size: var(--text-sm); }
  .home .events { background: var(--card); border: 1px solid var(--border); border-radius: var(--r-md); padding: 0 16px; }
  .home .events li, .home .events li:first-child { border: 0; }
  .home .events li + li { border-top: 1px solid var(--border); }
  .home .events a { grid-template-columns: 1fr auto; padding: 16px 0; }
  .home .events a::after { content: "›" / ""; grid-column: 2; grid-row: 1 / span 2; align-self: center; color: var(--muted-foreground); }
  .home .events h2 { font-size: var(--text-base); }
  .events li { border-bottom: 1px solid var(--border); }
  .events li:first-child { border-top: 1px solid var(--border); }
  .events a { display: grid; grid-template-columns: 1fr auto; column-gap: 24px; row-gap: 4px; padding: 20px 0; color: inherit; text-decoration: none; }
  .events a > * { grid-column: 1; }
  .events a:hover h2 { color: var(--primary); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 4px; }
  .events h2 { font-size: var(--text-lg); }
  .events .meta { font-size: var(--text-sm); color: var(--muted-foreground); display: flex; flex-wrap: wrap; gap: 4px 16px; }
  .events .meta span { display: inline-flex; align-items: center; gap: 8px; }
  .events .desc { font-size: var(--text-sm); white-space: pre-line; max-width: 60ch; }
  .none { margin-top: 24px; color: var(--muted-foreground); }
  @media (max-width: 760px) { .card { padding: 24px 20px; } }
  .doc { text-align: left; }
  .doc h2 { font-size: var(--text-xl); margin: 32px 0 8px; }
  .doc p, .doc li { color: var(--muted-foreground); max-width: 65ch; }
  .doc p + p { margin-top: 12px; }
  .doc ul { margin: 8px 0 0; padding-left: 20px; display: grid; gap: 8px; }
`;

/** Links Google's app review looks for, on every guest page, and the menu that changes its language. The pages they open are in English, and the links say so. */
// Styled inline, since the booking page has its own stylesheet.
const legal = () => {
  const { lang, menu } = now(), grey = `style="color:var(--muted-foreground)"`;
  return `<nav class="legal" aria-label="${say("Legal")}" style="display:flex;flex-wrap:wrap;align-items:center;gap:4px 16px;padding:8px 16px;font-size:var(--text-sm)"><a href="/privacy" ${grey}>${say("Privacy")}</a><a href="/terms" ${grey}>${say("Terms")}</a>${menu.length ? `
<select aria-label="${say("Language")}" autocomplete="off" style="width:auto;min-height:44px;padding:0 8px;border:0;background:var(--background);color:var(--muted-foreground);cursor:pointer" onchange="const q = new URLSearchParams(location.search); q.set('lang', this.value); location.search = q">${menu.map((l) => `<option value="${l}" lang="${l}"${l === lang ? " selected" : ""}>${LANGS[l]}</option>`).join("")}</select>` : ""}</nav>`;
};
/** Finishes a guest's page in the language being used: its scripts get their sentences, and its links keep a language the guest picked. */
const inWords = (html: string) => {
  const { lang, picked } = now();
  const out = html.replace('<html lang="en">', `<html lang="${lang}">`).replace(/<script>\n([\s\S]*?)<\/script>/g, (all, js: string) => `<script>\n${scriptWords(js)}${js}</script>`);
  return picked ? out.replace(/(<a [^>]*?href="\/(?!privacy"|terms")(?:&#|[^"#])*)([^"]*)"/g, (all, a: string, hash: string) => `${a}${a.includes("?") ? "&amp;" : "?"}lang=${picked}${hash}"`) : out;
};

/** The owner's page: who they are and every event type people can book. */
export function profilePage(user: User, events: (EventType & { where: string | null })[], origin: string): string {
  const desc = user.welcome || say("Book time with {name}.", { name: user.name });
  return inWords(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${tabIcon(user)}
<link rel="preload" href="/app/fonts/inter-tight-latin.woff2" as="font" type="font/woff2" crossorigin>
${shareTags(origin, "/" + user.handle, user.name, desc, user)}
<style>${THEME}${PAGE_CSS}</style>
${brandStyle(user)}</head>
<body>
<div class="shell">
<main class="home">
  <div class="who">
    ${marks(user, 48)}
    <div><p class="name">${esc(user.name)}</p>${user.welcome ? `<p class="welcome">${esc(user.welcome)}</p>` : ""}</div>
  </div>
  <h1>${user.handle.startsWith("team/") ? say("Book time with {name}.", { name: esc(user.name) }) : say("Book time with me.")}</h1>
  <div>${events.length ? `<ul class="events">${events.map((et) => `
    <li><a href="/${esc(user.handle)}/${esc(et.slug)}">
      <h2>${esc(et.title)}</h2>
      <span class="meta">${say("{n} minutes", { n: et.minutes })}</span>
      ${et.where ? `<span class="meta"><span>${icon("pin")}${esc(et.where)}</span></span>` : ""}
      ${et.description ? `<span class="desc">${esc(et.description)}</span>` : ""}
    </a></li>`).join("")}
  </ul>` : `<p class="none">${say("There's nothing to book here yet. Check back soon.")}</p>`}</div>
</main>
${legal()}
</div>
<script>
// Campaign tags on this link go with the guest to the event type they pick. So does the site they came from, for the owner's visit counts.
const here = new URLSearchParams(location.search), tags = [...here].filter(([k]) => k.startsWith("utm_"));
let via = here.get("via");
if (!via) try { const from = new URL(document.referrer); if (from.host !== location.host) via = from.hostname; } catch {}
if (via) tags.push(["via", via]);
if (tags.length) for (const a of document.querySelectorAll(".events a")) { const q = new URLSearchParams(a.search); for (const [k, v] of tags) q.set(k, v); a.search = q.toString(); }
</script>
</body>
</html>`);
}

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

/** A question with one answer, on the booking page. */
const OPT_CSS = `  .qs fieldset { border: 0; padding: 0; margin: 0; display: grid; gap: 8px; }
  .qs legend { font-size: var(--text-sm); font-weight: 500; padding: 0; margin-bottom: 8px; }
  .qs .opt { display: flex; align-items: center; gap: 8px; }
  .qs .opt input { width: auto; accent-color: var(--primary); }
  .qs .opt:has(.hint) { align-items: flex-start; }
  .qs .opt:has(.hint) input { min-height: 0; height: 24px; }
  .qs fieldset .hint { display: block; font-size: var(--text-sm); color: var(--muted-foreground); }
`;

const CARD_CSS = `
  .note { margin-top: 24px; padding: 12px 16px; border-radius: var(--r-sm); background: var(--accent); }
  .small { margin-top: 16px; font-size: var(--text-sm); color: var(--muted-foreground); }
  .seen { margin-bottom: 16px; }
  .err { color: var(--destructive); margin-bottom: 16px; }
  .said { white-space: pre-wrap; overflow-wrap: anywhere; max-width: 65ch; }
  .qform { display: grid; gap: 20px; margin-top: 24px; }
  .qform fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
  .qform legend { font-size: var(--text-sm); font-weight: 500; padding: 0; margin-bottom: 4px; }
  .qform .opt { display: flex; align-items: center; gap: 8px; min-height: 40px; cursor: pointer; }
  .qform .opt input { width: auto; accent-color: var(--primary); }
  .qform textarea { resize: vertical; }
  .qform .btn { justify-self: start; }
  .qform .err, .qform .small { margin: 0; }
  .trap { position: absolute; left: -10000px; }
  .join { margin: 8px 0 24px; }
  .join ~ .small { margin-top: 16px; }
  .note .btn { margin-top: 12px; }
`;
/** A guest page in one card, private to whoever has its link unless it's listed. */
const cardPage = (user: User, title: string, body: string, script: string, head = `<title>${esc(title)}</title>\n<meta name="robots" content="noindex">`) => inWords(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${tabIcon(user)}
<link rel="preload" href="/app/fonts/inter-tight-latin.woff2" as="font" type="font/woff2" crossorigin>
<meta name="referrer" content="no-referrer">
${head}
<style>${THEME}${PAGE_CSS}${CARD_CSS}${OPT_CSS}</style>
${brandStyle(user)}</head>
<body>
<div class="shell">
<main class="card">
  ${marks(user, 72)}
  ${body}
</main>
${legal()}
</div>
${script}
</body>
</html>`);

/** An invite to a team, from the person who sent it. */
export function joinPage(app: string, i: NonNullable<Awaited<ReturnType<typeof findInvite>>>, token: string, me: User | null, already: boolean): string {
  const to = already ? `<p class="note">You're already in this team. Pass the link on to whoever it was meant for.</p>\n  <p><a class="btn btn-primary" href="/dashboard#team">See your team</a></p>`
    : !me ? `<p><a class="btn btn-primary" href="/login">Sign in to join</a></p>\n  <p class="small">New here? You can make an account on the next page.</p>`
    : `<p class="err" id="err" role="alert" hidden></p>\n  <p><button class="btn btn-primary" type="button" id="join">Join the team</button></p>
  <p class="small">You're signed in as ${esc(me.email || me.name)}. Your team sees your name and email. Your event types and bookings stay yours.</p>`;
  return cardPage(i.by, `Join ${i.team}`, `<h1>Join ${esc(i.team)}</h1>
  <p class="join">${esc(i.by.name)} invited you to the team on ${esc(app)}.</p>
  ${to}`, me && !already ? `<script>
const button = document.getElementById("join"), err = document.getElementById("err");
button.onclick = async () => {
  button.disabled = true; err.hidden = true;
  const r = await fetch("/api/action", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tool: "join_team", args: { invite: ${JSON.stringify(token)} } }) }).catch(() => null);
  if (r?.ok) { location.href = "/dashboard#team"; return; }
  button.disabled = false; err.hidden = false;
  err.textContent = (await r?.json().catch(() => null))?.error || "That didn't work. Try again.";
};
</script>` : "");
}

/** A routing form. The answers decide where the visitor goes next, so nothing here says which rules there are. */
export function formPage(user: User, form: Form, origin: string, turnstile: string | null): string {
  const field = (q: Question) => {
    const label = q.required ? esc(q.label) : say("{question} (optional)", { question: esc(q.label) }), need = q.required ? " required" : "", at = `name="${esc(q.id)}"${need}`;
    if (q.kind === "choice") return `<fieldset><legend>${label}</legend>${q.options!.map((o) => `<label class="opt"><input type="radio" ${at} value="${esc(o)}">${esc(o)}</label>`).join("")}</fieldset>`;
    const box = q.kind === "long" ? `<textarea ${at} rows="4" maxlength="${MAX_ANSWER.long}"></textarea>`
      : q.kind === "number" ? `<input ${at} type="number" step="any"${q.min === undefined ? "" : ` min="${q.min}"`}${q.max === undefined ? "" : ` max="${q.max}"`}>`
      : `<input ${at} maxlength="${MAX_ANSWER[q.kind]}"${q.kind === "email" ? ' type="email" autocomplete="email"' : q.kind === "phone" ? ' type="tel" autocomplete="tel"' : ""}>`;
    return `<label class="field">${label}${box}</label>`;
  };
  return cardPage(user, form.title, `<h1>${esc(form.title)}</h1>
  <form id="form" class="qform">
    ${form.fields.map(field).join("\n    ")}
    <div class="trap" aria-hidden="true"><label>${say("Leave this empty")}<input name="leave_empty" tabindex="-1" autocomplete="off"></label></div>
    ${turnstile ? `<div class="cf-turnstile" data-sitekey="${esc(turnstile)}"></div>` : ""}
    <p class="err" id="err" role="alert" hidden></p>
    <button class="btn btn-primary" type="submit" id="send">${say("Continue")}</button>
    <p class="small">${say("{name} sees your answers.", { name: esc(user.name) })}</p>
  </form>
  <div id="done" class="note" tabindex="-1" hidden><p class="said" id="said"></p><a class="btn btn-primary" id="go" target="_top" hidden>${say("Continue")}</a></div>`, `${turnstile ? `${BOT_CHECK_SCRIPT}` : ""}
<script>
const cfg = ${JSON.stringify({ handle: user.handle, slug: form.slug }).replace(/</g, "\\u003c")}, $ = (id) => document.getElementById(id);
const embedded = new URLSearchParams(location.search).get("embed") === "1";
const finish = (text) => { $("form").hidden = true; $("said").textContent = text; $("done").hidden = false; $("done").focus(); };
$("form").onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target), answers = Object.fromEntries([...f].filter(([k]) => k.startsWith("q_")));
  $("send").disabled = true; $("err").hidden = true;
  let r, body = {};
  try {
    r = await fetch("/api/form", { method: "POST", headers: JSON_IN, body: JSON.stringify({ ...cfg, answers, leave_empty: f.get("leave_empty") || undefined, turnstile: f.get("cf-turnstile-response") || undefined }) });
    body = await r.json().catch(() => ({}));
  } catch { r = { ok: false }; }
  if (r.ok && body.message) return finish(body.message);
  // Another site may refuse to open inside a frame, so there the visitor opens it in the whole window.
  if (r.ok && body.outside && embedded) { $("go").href = body.url; $("go").hidden = false; return finish(say("Thanks. Your next step is on another page.")); }
  if (r.ok && body.url) { const u = new URL(keep(body.url), location.origin); if (embedded) u.searchParams.set("embed", "1"); location.href = u; return; }
  $("send").disabled = false;
  // A Turnstile token works once, so a failed try needs a fresh one.
  if (window.turnstile) turnstile.reset();
  $("err").hidden = false; $("err").textContent = body.error || say("Your answers did not go through. Try again.");
};
// Coming back from the next page can show this one as it was left, with the button still off.
addEventListener("pageshow", () => { $("send").disabled = false; });
</script>`, shareTags(origin, "/" + user.handle + "/form/" + form.slug, form.title, say("A few questions from {name}.", { name: user.name }), user));
}

export function notFoundPage(heading = say("We can't find that page"), text = say("The link may be mistyped, or the page may have moved. Ask the person who shared it for a fresh link."), title = say("Page not found"), user?: User): string {
  return inWords(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${tabIcon(user)}
<link rel="preload" href="/app/fonts/inter-tight-latin.woff2" as="font" type="font/woff2" crossorigin>
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<style>${THEME}${PAGE_CSS}</style>
</head>
<body>
<div class="shell">
<main class="card">
  <h1>${esc(heading)}</h1>${text && `
  <p class="welcome">${esc(text)}</p>`}
</main>
${legal()}
</div>
</body>
</html>`);
}

/** Leaving a waitlist, from the link in its emails. */
export const leavePage = (user: User, et: EventType, id: string, token: string) => cardPage(user, say("Leave the waitlist"), `<div id="ask"><h1>${say("Leave the waitlist?")}</h1>
  <p class="welcome">${say("You won't hear when a time opens up for {event} with {name}.", { event: esc(et.title), name: esc(user.name) })}</p>
  <p class="err" id="err" role="alert"></p>
  <p><button class="btn btn-primary" id="leave" type="button">${say("Leave the waitlist")}</button></p></div>
  <div id="left" hidden><h1 id="leftTitle" tabindex="-1">${say("You're off the waitlist")}</h1><p class="welcome">${say("You won't get any more emails about it.")}</p></div>`, `<script>
const $ = (id) => document.getElementById(id);
$("leave").onclick = async () => {
  $("leave").disabled = true;
  const r = await fetch(${JSON.stringify(`/api/waitlist/${encodeURIComponent(id)}/${encodeURIComponent(token)}`).replace(/</g, "\\u003c")}, { method: "POST", headers: JSON_IN }).catch(() => null);
  $("leave").disabled = false;
  if (!r?.ok) { $("err").textContent = say("That did not go through. Try again."); return; }
  $("ask").hidden = true; $("left").hidden = false; $("leftTitle").focus();
};
</script>`);

/** move: the guest's token and current start, when the page reschedules a booking instead of making one. once: a single-use link's token, which the page books through so the event type's own link stays private. */
export function bookingPage(user: User, et: EventType, origin = "", where: string | null = null, move: { token: string; start: number; inPerson: boolean; online: boolean; place: string | null } | null = null, once: string | null = null, mail = true, turnstile: string | null = null, from: ReturnType<typeof prefill> | null = null, hosts: string | null = null, repeats: Repeats | null = null, waitlist = false, /** Calling codes a text reminder can go to. Null: guests aren't asked. */ texts: string[] | null = null): string {
  // waitlist: a guest who finds no time can ask to hear when one opens up.
  // repeats: how guests can book the same time again and again.
  const most = move ? 0 : repeats?.max ?? 0, steps = most > 1 ? repeats!.every : [];
  // hosts: who the guest will meet, for a team's event type.
  // from: a routing form's answers, already filled in.
  // mail: the guest hears from us. False when this server sends no email and no connected calendar invites them.
  // turnstile: the Cloudflare Turnstile site key, when the server checks guests with it.
  // A guest who's moving keeps the length and place they booked.
  const lengths = move ? [] : [...et.lengths ?? []].sort((a, b) => a.minutes - b.minutes);
  const spots = move ? [] : et.places ?? [], calls = (l: Location | null) => l?.kind === "phone" && l.caller === "owner";
  if (!move) et = picked(et, {});
  const addGuests = !move && !et.guests_off && !(et.seats > 1) && (spots.length > 0 || et.location?.kind !== "phone");
  const guestsPhone = spots.length > 0 && spots[0].kind === "phone";
  const askPhone = !move && (spots.length ? spots.some(calls) : calls(et.location));
  const phoneBox = !askPhone ? "" : `<div class="field"${spots.length ? ` id="phoneBox"${calls(et.location) ? "" : " hidden"}` : ""}><label for="f-phone">${spots.length ? say("Your phone number") : say("Phone number")}</label><input id="f-phone" name="phone" type="tel" required maxlength="30" autocomplete="tel" value="${esc(from?.phone ?? "")}"${spots.length ? ">" : ` aria-describedby="phoneHint">
      <span class="hint" id="phoneHint">${say("{name} will call you on this number.", { name: esc(user.name) })}</span>`}</div>`;
  const spotName = (l: Location) => calls(l) ? `${say("Phone call")}<span class="hint">${say("{name} calls you.", { name: esc(user.name) })}</span>`
    : esc(locationLabel(l, user.name)!) + (l.kind === "in_person" && !et.requires_approval ? `<span class="hint">${say("You'll get the address once you book.")}</span>` : "");
  const asks = !move && !!et.requires_approval;
  // Guests can only cancel a group session, or one the owner approves.
  const until = (n: number) => asks || et.seats > 1 ? n === 1 ? say("You can cancel until 1 hour before.") : say("You can cancel until {n} hours before.", { n })
    : n === 1 ? say("You can cancel or move until 1 hour before.") : say("You can cancel or move until {n} hours before.", { n });
  const bookLabel = asks ? say("Send request") : say("Book meeting");
  const data = JSON.stringify({ handle: once ? "" : user.handle, slug: once ? "" : et.slug, once, minutes: et.minutes, host: user.name, title: et.title, hostZone: user.timezone, questions: move ? [] : et.questions, hour12: ampm(user), askPhone, move, bookLabel, mail, most, group: et.seats > 1, from: from?.id, given: from?.answers, waitlist, asks, texts: move ? null : texts, guests: addGuests, place: spots.length ? spots[0].kind : et.location?.kind ?? "" }).replace(/</g, "\\u003c");
  return inWords(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${tabIcon(user)}
<link rel="preload" href="/app/fonts/inter-tight-latin.woff2" as="font" type="font/woff2" crossorigin>
${shareTags(origin, once ? "/once/" + once : "/" + user.handle + "/" + et.slug, move ? say("Move your booking") : say("{event} with {name}", { event: et.title, name: user.name }), et.description || say("Book {n} minutes with {name}.", { n: et.minutes, name: user.name }), user, Boolean(move || once))}
<style>
  ${THEME}
  body { background: var(--canvas); }
  .shell { min-height: 100vh; display: grid; place-items: stretch; grid-template-rows: 1fr auto; }
  .shell { position: relative; }
  /* The legal links sit centred under the times, which are never wider than .pick. */
  .shell > nav { justify-content: center; }
  @media (min-width: 881px) {
    .shell > nav { position: absolute; left: max(280px, 30%); right: max(0px, 100% - max(280px, 30%) - 920px); bottom: 0; }
    /* Room for the links, which are 60px tall with the language menu, under a form taller than the window. */
    .book:not(.fin) :is(.pick, .step) { padding-bottom: 72px; }
    .shell:has(.fin) { grid-template-rows: auto auto; align-content: center; }
    .shell:has(.fin) > nav { position: static; }
  }
  .book { width: 100%; background: var(--background); display: grid; grid-template-columns: minmax(280px, 30%) 1fr; }
  .shell:has(.fin) { place-items: center; }
  /* Who you're meeting and what you're booking, on the brand panel. */
  .about { padding: 56px 40px; background: var(--brand); color: var(--brand-foreground); display: flex; flex-direction: column; gap: 20px; }
  .host { display: flex; align-items: center; gap: 12px; font-weight: 500; }
  .about .avatar-initial { background: var(--background); }
  .about h1 { font-size: var(--text-3xl); letter-spacing: -0.02em; margin-top: 20px; }
  .avatar { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; font-size: var(--text-base); flex: none; }
  .welcome { white-space: pre-wrap; }
  .facts { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; color: var(--brand-muted); }
  .facts li { display: flex; align-items: flex-start; gap: 8px; }
  .facts li .icon { margin-top: 4px; }
  .facts li:not(:has(.icon)) { padding-left: 24px; }
  .desc { white-space: pre-line; max-width: 60ch; }
  #whenRow { color: var(--foreground); font-weight: 600; }
  .tz { margin-top: auto; font-size: var(--text-sm); color: var(--brand-muted); }

  .pick { display: grid; grid-template-columns: minmax(0, 1fr) 220px; gap: 32px 56px; padding: 56px; max-width: 920px; align-content: start; }
  .lens { grid-column: 1 / -1; min-width: 0; margin: 0; padding: 0; border: 0; display: flex; flex-wrap: wrap; gap: 8px; }
  .lens legend { padding: 0; margin-bottom: 12px; font-weight: 600; }
  .lens label { position: relative; display: grid; font-weight: 600; font-variant-numeric: tabular-nums; }
  .lens input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
  .lens span { display: grid; place-items: center; min-height: 44px; padding: 0 12px; border: 1px solid var(--input); border-radius: var(--r-sm); }
  .lens label:hover span { border-color: var(--primary); }
  .lens input:checked + span { background: var(--primary); border-color: var(--primary); color: var(--primary-foreground); }
  .lens input:focus-visible + span { outline: 2px solid var(--ring); outline-offset: 2px; }
  .cal-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px; }
  .cal-head h2 { font-size: var(--text-xl); }
  .nav { display: flex; gap: 4px; }
  .nav .btn { width: 44px; padding: 0; color: var(--primary); }
  #prev .icon { transform: scaleX(-1); }
  /* minmax(0, …): the square days would otherwise hold the month wider than a small phone. */
  .grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
  .grid > [role="row"] { display: contents; }
  .wd { text-align: center; font-size: var(--text-sm); color: var(--muted-foreground); padding-bottom: 8px; }
  .day { aspect-ratio: 1; justify-self: center; width: min(100%, 52px); padding: 0; border: 0; border-radius: var(--r-sm); background: none; color: var(--muted-foreground);
    font-variant-numeric: tabular-nums; position: relative; }
  .day[aria-disabled="true"] { cursor: default; opacity: .45; }
  .day.open { background: var(--open); color: var(--open-foreground); font-weight: 600; transition: background .15s; }
  .day.open:hover { box-shadow: inset 0 0 0 1px var(--open-foreground); }
  .day[aria-selected="true"] { background: var(--primary); color: var(--primary-foreground); }
  .day.today::after { content: ""; position: absolute; left: 50%; bottom: 6px; width: 4px; height: 4px; margin-left: -2px; border-radius: 50%; background: currentColor; }
  .day.today { opacity: 1; box-shadow: inset 0 0 0 1px var(--primary); }
  /* Big browser text on a phone (15em is under any phone at the normal size): seven columns can't hold it, so the
     month grows with the screen instead, never under its normal size. */
  @media (max-width: 15em) { .grid { --text-sm: min(0.875rem, 4.4vw); --text-base: min(1rem, 5vw); gap: 0; } .day { font-size: var(--text-base); } }
  .full { margin-top: 12px; display: grid; gap: 4px; color: var(--muted-foreground); font-size: var(--text-sm); }
  .full:empty { display: none; }
  .full-next { width: 100%; margin-top: 12px; }

  .times { display: flex; flex-direction: column; gap: 16px; }
  .slots { display: grid; gap: 8px; overflow-y: auto; max-height: 420px; padding: 4px 8px 4px 4px;
    scrollbar-width: thin; scrollbar-color: var(--input) transparent; scrollbar-gutter: stable; }
  /* More times below: fade the last row so the list reads as scrollable. */
  .slots.more { mask-image: linear-gradient(#000 calc(100% - 56px), transparent); }
  .slot { min-height: 44px; border: 1px solid var(--input); border-radius: var(--r-sm); background: transparent;
    color: var(--foreground); font-weight: 600; transition: border-color .15s, background .15s; font-variant-numeric: tabular-nums; }
  .slot:hover { border-color: var(--primary); background: var(--accent); color: var(--accent-foreground); }
  .slot:hover .left { color: inherit; }
  .slot .left { display: block; font-size: var(--text-xs); font-weight: 400; color: var(--muted-foreground); }
  .empty { color: var(--muted-foreground); }
  .wait { margin: 16px 0 0 -12px; }
  .gone:not(:empty) { margin-bottom: 16px; }

  .step { padding: 56px; display: grid; gap: 16px; align-content: start; max-width: 460px; }
  .step h2 { font-size: var(--text-xl); }
  .step > .hint { font-size: var(--text-sm); color: var(--muted-foreground); }
  .err { color: var(--destructive); }
  /* Out of the grid flow while empty so it adds no gap, but still in the page so role="alert" announces. */
  .err:empty { position: absolute; }
  .blocked { border: 1px solid var(--destructive); border-radius: var(--r-sm); padding: 16px; display: grid; gap: 8px; }
  .blocked p { display: flex; align-items: center; gap: 8px; }
  .blocked .icon { color: var(--destructive); }
  .blocked .hint { font-size: var(--text-sm); color: var(--muted-foreground); }
  .add-guest { justify-self: start; }
  #guestBlock { display: grid; gap: 8px; }
  #guestRows { display: grid; gap: 8px; }
  #guestHint { font-size: var(--text-sm); color: var(--muted-foreground); }
  .guest-row { display: flex; gap: 8px; align-items: center; }
  .guest-row input { flex: 1; min-width: 0; }
  .guest-x { width: 44px; padding: 0; flex: none; }
  .qs { display: grid; gap: 16px; }
  .qs:empty { display: none; }
${OPT_CSS}  .qs textarea { resize: vertical; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .qs + h2 { margin-top: 16px; }
  .run { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--border); font-variant-numeric: tabular-nums; }
  .run li { display: grid; gap: 8px; padding: 8px 0; border-bottom: 1px solid var(--border); }
  .run .no { color: var(--muted-foreground); }

  .done { grid-column: 1 / -1; display: grid; align-content: center; padding: 40px 32px; gap: 16px; }
  .done { justify-items: center; text-align: center; }
  .done .ticket { display: grid; gap: 16px; width: 100%; max-width: 400px; padding: 24px; text-align: left; background: var(--card); border: 1px solid var(--border); border-radius: var(--r-md); }
  .done .ticket h2 { border-top: 1px solid var(--border); padding-top: 16px; }
  .done .ticket ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; }
  .done .ticket li { display: flex; gap: 12px; align-items: baseline; overflow-wrap: anywhere; }
  .done .ticket li .icon { flex: none; color: var(--muted-foreground); }
  #doneWhat { font-family: var(--font-display); font-weight: 400; }
  #doneTimes { display: grid; }
  #doneTimes .soft { color: var(--muted-foreground); font-size: var(--text-sm); }
  .done .acts, .done #doneAdd { display: grid; gap: 8px; width: 100%; max-width: 400px; }
  .done .acts .btn { justify-content: center; }
  .done .adds { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
  .done .adds .btn { justify-content: center; padding-inline: 8px; }
  /* Outlook's dark blue is lost on a night page. It follows the page's colour scheme. */
  #addOutlook path { fill: light-dark(#0f6cbd, #4ba0e8); }
  /* In person there is nothing to join, so these are the page's buttons. */
  #doneAdd[data-soft="1"] .btn { background: var(--accent); color: var(--accent-foreground); border-color: transparent; }
  .done .date .n { font-size: var(--text-6xl); color: var(--primary); }
  .done .date .w, .done .date strong { font-size: var(--text-base); }

  .done h1 { font-size: var(--text-3xl); outline: none; }
  /* Once booked, the card shrinks to the confirmation instead of keeping the picker's size. */
  .book.fin { max-width: 560px; min-height: 0; }
  .after p { white-space: pre-wrap; overflow-wrap: anywhere; }
  .after ul { list-style: none; padding: 0; margin: 8px 0 0; display: grid; gap: 4px; }
  .done .after { max-width: 46ch; padding: 12px 16px; border-radius: var(--r-sm); background: var(--accent); }
  .done .after p { color: inherit; }
  .done p { max-width: 46ch; color: var(--muted-foreground); }

  @media (max-width: 880px) {
    .book { grid-template-columns: minmax(0, 1fr); align-content: start; }
    .pick, .step { padding: 32px 20px; }
    .pick { gap: 32px; }
    .about { padding: 24px 20px; gap: 16px; }
    .tz { margin-top: 0; }
  }
  @media (max-width: 620px) {
      body { background: var(--background); }
    .shell { padding: 0; place-items: start stretch; }
    .book { min-height: 100vh; }
    .pick { grid-template-columns: minmax(0, 1fr); }
    .slots { grid-template-columns: repeat(auto-fill, minmax(100px, 1fr)); max-height: none; }
    .step { padding: 24px 20px; }
    .book.fin { min-height: 100vh; }
    .book, .done { align-content: start; }
    /* A time is picked, so the form comes up the page. */
    .about:has(#whenRow:not([hidden])) .desc { display: none; }
  }
</style>
${brandStyle(user)}</head>
<body>
<div class="shell">
<main class="book">
  <aside class="about">
    <div>
      ${marks(user, 40, `<p class="host">`)}${esc(user.name)}</p>
      <h1>${esc(et.title)}</h1>
    </div>
    <ul class="facts">
      <li>${icon("clock")}<span id="length">${say("{n} minutes", { n: et.minutes })}</span></li>
      ${hosts ? `<li>${icon("people")}<span>${esc(hosts)}</span></li>` : ""}
      ${where && !spots.length ? `<li>${icon("pin")}${esc(where)}</li>` : ""}
      ${asks ? `<li>${say("{name} confirms each booking", { name: esc(user.name) })}</li>` : ""}
      ${!move && et.release_hours ? `<li>${icon("calendar")}<span>${say("We'll email you {n} hours before to confirm. If you don't, this time may be freed.", { n: et.confirm_hours! })}</span></li>` : ""}
      ${move ? `<li>${icon("calendar")}<span>${say("Booked for {time}", { time: `<strong class="oldWhen"></strong>` })}</span></li>` : ""}
      <li id="whenRow" hidden>${icon("calendar")}<span id="when"></span></li>
    </ul>
    ${et.description ? `<p class="desc">${esc(et.description)}</p>` : ""}
    ${user.welcome ? `<p class="desc welcome">${esc(user.welcome)}</p>` : ""}
    <p class="tz" id="tz"></p>
  </aside>

  <section class="pick" id="pick" aria-label="${say("Pick a time")}">${lengths.length ? `
    <fieldset class="lens"><legend>${say("How long?")}</legend>
      ${lengths.map(({ minutes: n }) => `<label><input type="radio" name="minutes" value="${n}"${n === et.minutes ? " checked" : ""}><span>${say("{n} min", { n })}</span></label>`).join("")}
    </fieldset>` : ""}
    <div class="cal">
      <div class="cal-head">
        <h2 id="month" aria-live="polite"></h2>
        <div class="nav">
          <button class="btn btn-quiet" id="prev" type="button" aria-label="${say("Previous month")}">${icon("chevron")}</button>
          <button class="btn btn-quiet" id="next" type="button" aria-label="${say("Next month")}">${icon("chevron")}</button>
        </div>
      </div>
      <div class="grid" id="grid" role="grid" aria-labelledby="month"></div>
      <div class="full" id="fullLines"></div>
      <button class="btn btn-primary full-next" id="seeNext" type="button" hidden></button>${waitlist ? `
      <button class="btn btn-quiet wait" id="waitBtn" type="button">${say("Tell me if a time opens up")}</button>` : ""}
    </div>
    <div><p class="gone" id="gone" role="status"></p><div class="times" id="times"></div></div>
    <p class="sr" id="timesStatus" role="status"></p>
  </section>

  ${move ? `<form class="step" id="form" hidden novalidate>
    <h2>${say("Move your booking")}</h2>
    <p>${say("It's now booked for {time}.", { time: `<strong class="oldWhen"></strong>` })}</p>
    <p class="err" id="err" role="alert"></p>
    <div class="row">
      <button class="btn btn-primary" type="submit" id="bookBtn">${say("Move booking")}</button>
      <button class="btn btn-quiet" type="button" id="back">${say("Change time")}</button>
    </div>
  </form>` : `<form class="step" id="form" hidden novalidate>
    <div class="blocked" id="blocked" role="alert" hidden><p>${icon("warning")}<span id="blockedTitle"></span></p><p class="hint" id="blockedText"></p></div>
    ${steps.length ? `<div class="qs"><fieldset><legend>${say("How often")}</legend>
      <label class="opt"><input type="radio" name="every" value="0" checked>${say("Just once")}</label>
      ${steps.map((n) => `<label class="opt"><input type="radio" name="every" value="${n}">${n === 1 ? say("Every week") : say("Every {n} weeks", { n })}</label>`).join("")}</fieldset>
      <div id="runBox" class="qs" hidden><label class="field">${say("How many meetings")} <select id="many">${Array.from({ length: most - 1 }, (_, i) => `<option${i + 2 === Math.min(4, most) ? " selected" : ""}>${i + 2}</option>`).join("")}</select></label>
      <ul class="run" id="run" aria-label="${say("Your dates")}"></ul><p class="hint" id="runStatus" role="status"></p></div></div>
    ` : ""}${spots.length ? `<div class="qs"><fieldset><legend>${say("Where do you want to meet?")}</legend>
      ${spots.map((l, i) => `<label class="opt"><input type="radio" name="place" value="${l.kind}"${i ? "" : " checked"}${calls(l) ? " data-calls" : ""}><span>${spotName(l)}</span></label>`).join("")}</fieldset>
      ${phoneBox}</div>
    ` : ""}<h2>${say("Add your details")}</h2>
    <label class="field">${say("Name")} <input name="name" required maxlength="100" autocomplete="name" value="${esc(from?.name ?? "")}"></label>
    <div class="field"><label for="f-email">${say("Email")}</label><input id="f-email" name="email" type="email" required maxlength="200" autocomplete="email" value="${esc(from?.email ?? "")}"${mail ? ' aria-describedby="emailHint">' : ">"}${mail ? `
      <span class="hint" id="emailHint">${say("The invite and joining details go here.")}</span>` : ""}</div>
    ${addGuests ? `<div id="guestBlock"${guestsPhone ? " hidden" : ""}>
      <div class="field" id="guestList" hidden><span id="guestLabel">${say("Guests")}</span><div id="guestRows"></div></div>
      <button class="btn btn-quiet add-guest" type="button" id="addGuest">+ ${say("Add guests")}</button>
      <p class="hint" id="guestHint" hidden>${say("They get the invite and any changes. Up to 10.")}</p>
    </div>` : ""}
    ${spots.length ? "" : phoneBox}
    ${texts && !move ? `<div class="field"><label for="f-text">${say("Mobile number for a text reminder")}</label><input id="f-text" name="text_phone" type="tel" maxlength="20" autocomplete="tel" aria-describedby="textHint">
      <span class="hint" id="textHint">${say("With its country code, such as +14155550123. Leave it empty for no text.")}</span></div>
    <div class="qs"><label class="opt"><input type="checkbox" name="text_ok">${say("Text me a reminder before this meeting. {name} sends it to this number. Message and data rates may apply. Reply STOP to end them.", { name: esc(user.name) })}</label></div>` : ""}
    <div id="qs" class="qs"></div>
    ${turnstile ? `<div class="cf-turnstile" data-sitekey="${esc(turnstile)}"></div>` : ""}
    ${et.change_hours ? `<p class="hint">${until(et.change_hours)}</p>` : ""}
    ${et.guests_seen ? `<p class="small">${say("Other guests can see your name and email.")}</p>` : ""}
    <p class="err" id="err" role="alert"></p>
    <div class="row">
      <button class="btn btn-primary" type="submit" id="bookBtn">${esc(bookLabel)}</button>
      <button class="btn btn-quiet" type="button" id="back">${say("Change time")}</button>
    </div>
  </form>`}${waitlist ? `

  <form class="step" id="wait" hidden novalidate>
    <h2>${say("Hear when a time opens up")}</h2>
    <p>${say("Choose the days that work. If a time opens up on one of them, we'll email you a link to book it. Times aren't held.")}</p>
    <label class="field">${say("First day")} <input name="from" type="date" required></label>
    <label class="field">${say("Last day")} <input name="to" type="date" required></label>
    <label class="field">${say("Name")} <input name="name" required maxlength="100" autocomplete="name"></label>
    <label class="field">${say("Email")} <input name="email" type="email" required maxlength="200" autocomplete="email"></label>
    ${turnstile ? `<div class="cf-turnstile" data-sitekey="${esc(turnstile)}"></div>` : ""}
    <p class="err" id="waitErr" role="alert"></p>
    <div class="row">
      <button class="btn btn-primary" type="submit" id="waitSend">${say("Tell me")}</button>
      <button class="btn btn-quiet" type="button" id="waitBack">${say("Back to the calendar")}</button>
    </div>
  </form>
  <section class="step" id="waitDone" hidden>
    <h2 id="waitTitle" tabindex="-1">${say("We'll let you know")}</h2>
    <p id="waitText"></p>
    <div class="row"><button class="btn" type="button" id="waitAgain">${say("Back to the calendar")}</button></div>
  </section>` : ""}

  <section class="done" id="done" hidden aria-live="polite">
    <h1 id="doneTitle" tabindex="-1">${move ? say("Meeting moved") : say("You're booked.")}</h1>
    <div class="ticket"><div class="date" aria-hidden="true"><span class="n" id="dN"></span><div class="w"><strong id="dW"></strong><span id="dM"></span></div></div>
    <h2 id="doneWhat"></h2>
    <ul class="facts" id="doneFacts">
      <li>${icon("clock")}<span id="doneTimes"></span></li>
      <li id="donePlaceRow" hidden><span id="doneVideo">${icon("video")}</span><span id="donePin">${icon("pin")}</span><span id="donePlace"></span></li>
      <li>${icon("person")}<span id="doneWith"></span></li>
    </ul></div>
    <div class="after" id="doneNote" hidden></div>
    <div class="acts" id="doneActs"></div>
    <p id="doneText"></p>
    <div id="doneAdd" hidden><p>${say("Add to your calendar")}</p><div class="adds">
      <a class="btn" id="addGoogle" target="_blank" rel="noopener noreferrer" aria-label="Google" title="Google"><svg width="24" height="24" viewBox="0 0 200 200" aria-hidden="true"><g transform="translate(3.75 3.75)"><path fill="#fff" d="M148.882 43.618l-47.368-5.263-57.895 5.263L38.355 96.25l5.263 52.632 52.632 6.579 52.632-6.579 5.263-53.947z"/><path fill="#1a73e8" d="M65.211 125.276c-3.934-2.658-6.658-6.539-8.145-11.671l9.132-3.763c.829 3.158 2.276 5.605 4.342 7.342 2.053 1.737 4.553 2.592 7.474 2.592 2.987 0 5.553-.908 7.697-2.724s3.224-4.132 3.224-6.934c0-2.868-1.132-5.211-3.395-7.026s-5.105-2.724-8.5-2.724h-5.276v-9.039H76.5c2.921 0 5.382-.789 7.382-2.368 2-1.579 3-3.737 3-6.487 0-2.447-.895-4.395-2.684-5.855s-4.053-2.197-6.803-2.197c-2.684 0-4.816.711-6.395 2.145s-2.724 3.197-3.447 5.276l-9.039-3.763c1.197-3.395 3.395-6.395 6.618-8.987 3.224-2.592 7.342-3.895 12.342-3.895 3.697 0 7.026.711 9.974 2.145 2.947 1.434 5.263 3.421 6.934 5.947 1.671 2.539 2.5 5.382 2.5 8.539 0 3.224-.776 5.947-2.329 8.184-1.553 2.237-3.461 3.947-5.724 5.145v.539c2.987 1.25 5.421 3.158 7.342 5.724 1.908 2.566 2.868 5.632 2.868 9.211s-.908 6.776-2.724 9.579c-1.816 2.803-4.329 5.013-7.513 6.618-3.197 1.605-6.789 2.421-10.776 2.421-4.618.013-8.881-1.316-12.816-3.974zM121.25 79.961l-9.974 7.25-5.013-7.605 17.987-12.974h6.895v61.197h-9.895z"/><path fill="#ea4335" d="M148.882 196.25l47.368-47.368-23.684-10.526-23.684 10.526-10.526 23.684z"/><path fill="#34a853" d="M33.092 172.566l10.526 23.684h105.263v-47.368H43.618z"/><path fill="#4285f4" d="M12.039-3.75C3.316-3.75-3.75 3.316-3.75 12.039v136.842l23.684 10.526 23.684-10.526V43.618h105.263l10.526-23.684L148.882-3.75z"/><path fill="#188038" d="M-3.75 148.882v31.579c0 8.724 7.066 15.789 15.789 15.789h31.579v-47.368z"/><path fill="#fbbc04" d="M148.882 43.618v105.263h47.368V43.618l-23.684-10.526z"/><path fill="#1967d2" d="M196.25 43.618V12.039c0-8.724-7.066-15.789-15.789-15.789h-31.579v47.368z"/></g></svg></a>
      <a class="btn" id="addOutlook" target="_blank" rel="noopener noreferrer" aria-label="Outlook" title="Outlook"><svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path fill="#0f6cbd" d="M7.88 12.04q0 .45-.11.87-.1.41-.33.74-.22.33-.58.52-.37.2-.87.2t-.85-.2q-.35-.21-.57-.55-.22-.33-.33-.75-.1-.42-.1-.86t.1-.87q.1-.43.34-.76.22-.34.59-.54.36-.2.87-.2t.86.2q.35.21.57.55.22.34.31.77.1.43.1.88zM24 12v9.38q0 .46-.33.8-.33.32-.8.32H7.13q-.46 0-.8-.33-.32-.33-.32-.8V18H1q-.41 0-.7-.3-.3-.29-.3-.7V7q0-.41.3-.7Q.58 6 1 6h6.5V2.55q0-.44.3-.75.3-.3.75-.3h12.9q.44 0 .75.3.3.3.3.75V10.85l1.24.72h.01q.1.07.18.18.07.12.07.25zm-6-8.25v3h3v-3zm0 4.5v3h3v-3zm0 4.5v1.83l3.05-1.83zm-5.25-9v3h3.75v-3zm0 4.5v3h3.75v-3zm0 4.5v2.03l2.41 1.5 1.34-.8v-2.73zM9 3.75V6h2l.13.01.12.04v-2.3zM5.98 15.98q.9 0 1.6-.3.7-.32 1.19-.86.48-.55.73-1.28.25-.74.25-1.61 0-.83-.25-1.55-.24-.71-.71-1.24t-1.15-.83q-.68-.3-1.55-.3-.92 0-1.64.3-.71.3-1.2.85-.5.54-.75 1.3-.25.74-.25 1.63 0 .85.26 1.56.26.72.74 1.23.48.52 1.17.81.69.3 1.56.3zM7.5 21h12.39L12 16.08V17q0 .41-.3.7-.29.3-.7.3H7.5zm15-.13v-7.24l-5.9 3.54z"/></svg></a>
      <a class="btn" id="addFile" download="invite.ics" aria-label="${say("Calendar file")}" title="${say("Calendar file")}"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18 3 3v-6M16 2v3M18 21l3-3M21 12.343V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7.37M3 9h18M8 2v3"/></svg></a>
    </div></div>
    <p id="doneMore"></p>
    <p id="doneManage" class="hint"></p>
  </section>
</main>
${legal()}
</div>
${turnstile && !move ? `${BOT_CHECK_SCRIPT}` : ""}
<script>
const cfg = ${data};
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const F = (o) => new Intl.DateTimeFormat(locale, o);
const monthFmt = F({ month: "long", year: "numeric" }), monthOnly = F({ month: "long" });
const weekDay = F({ day: "numeric", month: "long", timeZone: "UTC" });
const weekday = F({ weekday: "long" }), wdShort = F({ weekday: "short" }), longDay = F({ weekday: "long", month: "long", day: "numeric" });
const timeFmt = F({ hour: "numeric", minute: "2-digit", hour12: cfg.hour12 });
const $ = (id) => document.getElementById(id);
const keyOf = (d) => d.getFullYear() + "-" + d.getMonth() + "-" + d.getDate();
const today = new Date(); today.setHours(0, 0, 0, 0);
let view = new Date(today.getFullYear(), today.getMonth(), 1);
let places = {}, byDay = new Map(), selected = null, chosen = null, autoNext = 2, req = 0, focusDay = null;
let full = { weeks: [], months: [] };
let placeKind = cfg.place, guestRows = [];
const monthKeyOf = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
// Weeks and months are the host's, so a guest's month can still hold a time from the host's next one.
const isMonthFull = () => !byDay.size && full.months.includes(monthKeyOf(view));

$("tz").textContent = say("Times are in {zone}.", { zone: tzName(tz) });

// The box is only on the booking form: a move has no such refusal.
function unblock() { if ($("blocked")) $("blocked").hidden = true; }
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

function drawFull() {
  const box = $("fullLines"), btn = $("seeNext");
  const shut = isMonthFull();
  box.textContent = "";
  for (const w of shut ? [] : full.weeks) box.append(el("p", null, say("The week of {day} is full.", { day: weekDay.format(new Date(w + "T00:00:00Z")) })));
  if (shut) box.append(el("p", null, say("{month} is full.", { month: monthOnly.format(view) })));
  btn.hidden = !shut;
  if (shut) btn.textContent = say("See {month}", { month: monthOnly.format(new Date(view.getFullYear(), view.getMonth() + 1, 1)) });
}

function drawMonth() {
  $("month").textContent = monthFmt.format(view);
  $("prev").disabled = view.getFullYear() === today.getFullYear() && view.getMonth() === today.getMonth();
  const g = $("grid"), hadFocus = g.contains(document.activeElement); g.textContent = "";
  let row;
  const cell = (c) => { if (!row || row.childElementCount === 7) { row = el("div"); row.setAttribute("role", "row"); g.append(row); } row.append(c); };
  for (let i = 0; i < 7; i++) {
    const wd = new Date(2024, 0, 1 + i), w = el("div", "wd", wdShort.format(wd));
    w.setAttribute("role", "columnheader"); w.setAttribute("aria-label", weekday.format(wd)); cell(w);
  }
  const first = new Date(view);
  for (let i = 0; i < (first.getDay() + 6) % 7; i++) { const c = el("div"); c.setAttribute("role", "gridcell"); cell(c); }
  const last = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
  // Roving tabindex: one day is the tab stop, arrows move it (APG date picker).
  const inView = (d) => d && d.getFullYear() === view.getFullYear() && d.getMonth() === view.getMonth();
  let stop = inView(focusDay) ? focusDay.getDate() : 0;
  for (let n = 1; !stop && n <= last; n++) if (byDay.has(keyOf(new Date(view.getFullYear(), view.getMonth(), n)))) stop = n;
  if (!stop) stop = inView(today) ? today.getDate() : 1;
  for (let n = 1; n <= last; n++) {
    const d = new Date(view.getFullYear(), view.getMonth(), n), k = keyOf(d), list = byDay.get(k);
    const b = el("button", "day" + (list ? " open" : "") + (+d === +today ? " today" : ""), String(n));
    b.type = "button"; b.dataset.n = String(n); b.tabIndex = n === stop ? 0 : -1;
    b.setAttribute("role", "gridcell");
    if (!list) b.setAttribute("aria-disabled", "true");
    b.setAttribute("aria-label", (+d === +today ? say("{day}, today", { day: longDay.format(d) }) : longDay.format(d)) + ", " + (list ? say("{n} open times", { n: list.length }) : say("no open times")));
    b.setAttribute("aria-selected", String(k === selected));
    b.onclick = () => { if (list) { focusDay = d; pickDay(k, true); } };
    cell(b);
    if (hadFocus && n === stop) b.focus();
  }
  drawFull();
}

$("grid").onkeydown = (e) => {
  const b = e.target.closest(".day"); if (!b) return;
  const d = new Date(view.getFullYear(), view.getMonth(), +b.dataset.n), dow = (d.getDay() + 6) % 7;
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -dow, End: 6 - dow }[e.key];
  let t;
  if (step !== undefined) t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + step);
  else if (e.key === "PageUp" || e.key === "PageDown") {
    const m = d.getMonth() + (e.key === "PageUp" ? -1 : 1);
    t = new Date(d.getFullYear(), m, Math.min(d.getDate(), new Date(d.getFullYear(), m + 1, 0).getDate()));
  } else return;
  e.preventDefault();
  if (t < new Date(today.getFullYear(), today.getMonth(), 1)) return;
  focusDay = t;
  if (t.getMonth() === view.getMonth() && t.getFullYear() === view.getFullYear()) drawMonth();
  else { view = new Date(t.getFullYear(), t.getMonth(), 1); loadMonth(); }
};

function pickDay(k, byUser) {
  selected = k; drawMonth();
  const t = $("times"); t.textContent = "";
  const list = byDay.get(k) || [];
  const d = new Date(list[0]);
  const head = el("div", "date"), w = el("div", "w");
  head.append(el("span", "n", String(d.getDate())), w);
  w.append(el("strong", null, weekday.format(d)), monthOnly.format(d));
  const slots = el("div", "slots");
  for (const s of list) {
    const b = el("button", "slot", timeFmt.format(s)); b.type = "button";
    if (places[s] !== undefined) b.append(el("span", "left", places[s] === 1 ? say("1 place left") : say("{n} places left", { n: places[s] })));
    b.onclick = () => pickTime(s);
    slots.append(b);
  }
  t.append(head, slots);
  $("timesStatus").textContent = list.length === 1 ? say("1 time on {day}", { day: longDay.format(d) }) : say("{n} times on {day}", { n: list.length, day: longDay.format(d) });
  const fade = () => slots.classList.toggle("more", slots.scrollHeight - slots.scrollTop - slots.clientHeight > 1);
  slots.onscroll = fade; new ResizeObserver(fade).observe(slots);
  if (byUser && matchMedia("(max-width: 620px)").matches) t.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

function message(text) { const t = $("times"); t.textContent = ""; t.append(el("p", "empty", text)); $("timesStatus").textContent = text; }

// Counted for the owner: once when the first free day is known, once when a time is picked. Nothing is kept on this device.
const seen = cfg.move || cfg.once ? null : (() => {
  const q = new URLSearchParams(location.search);
  let site = "";
  try { site = new URL(document.referrer).hostname; } catch {}
  return { tag: q.get("utm_source") || q.get("via") || "", site };
})();
const counted = new Set();
function count(step, first) {
  if (!seen || counted.has(step)) return;
  counted.add(step);
  fetch("/api/visit", { method: "POST", headers: JSON_IN, keepalive: true, body: JSON.stringify({ handle: cfg.handle, slug: cfg.slug, step, first, ...seen }) }).catch(() => {});
}
// The first free time says nothing once the guest has turned to another month, or came for a later one.
let turned = false;
const firstFree = (t) => turned || want > Date.now() ? undefined : t;

// Each load gets a number; only the newest one may draw, so fast month clicks never mix months.
async function loadMonth() {
  const mine = ++req;
  selected = null; byDay = new Map(); full = { weeks: [], months: [] }; drawMonth(); message(say("Finding open times."));
  const isNow = view.getFullYear() === today.getFullYear() && view.getMonth() === today.getMonth();
  const from = isNow ? new Date() : view;
  const days = Math.ceil((new Date(view.getFullYear(), view.getMonth() + 1, 1) - from) / 864e5);
  try {
    const base = cfg.move ? "/api/manage/" + cfg.move.token + "/slots?" : cfg.once ? "/api/slots?once=" + encodeURIComponent(cfg.once) + "&" : "/api/slots?handle=" + encodeURIComponent(cfg.handle) + "&slug=" + encodeURIComponent(cfg.slug) + "&";
    const ask = () => fetch(base + "minutes=" + cfg.minutes + "&from=" + from.toISOString() + "&days=" + days, { headers: JSON_IN });
    // shortcut: over about 25 calendar accounts, a cold first read needs more outgoing calls than Cloudflare's free plan allows; the
    // sign-ins it did renew are kept, so asking once more gets through. If pages grow past that, ask calendars in batches.
    let r = await ask();
    if (r.status === 503 && mine === req) r = await ask();
    const body = await r.json().catch(() => ({}));
    if (mine !== req) return;
    if (!r.ok) { message(body.error || say("Open times did not load. Refresh the page to try again.")); return; }
    Object.assign(places, body.places || {});
    for (const s of body.slots) { const k = keyOf(new Date(s)); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(s); }
    full = { weeks: body.full?.weeks || [], months: body.full?.months || [] };
  } catch { if (mine === req) message(say("Open times did not load. Check your connection and refresh.")); return; }
  if (isMonthFull()) {
    autoNext = 0; drawMonth(); $("times").textContent = ""; $("timesStatus").textContent = say("{month} is full.", { month: monthOnly.format(view) });
    // The page doesn't look past a full month, so one that ends within 7 days says nothing about them.
    count("visit", firstFree(new Date(view.getFullYear(), view.getMonth() + 1, 1) - Date.now() > 7 * 864e5 ? "none" : undefined));
    return true;
  }
  if (!byDay.size && autoNext-- > 0) { view = new Date(view.getFullYear(), view.getMonth() + 1, 1); return loadMonth(); }
  autoNext = 0;
  count("visit", firstFree(byDay.size ? byDay.values().next().value[0] : "none"));
  if (byDay.size) pickDay(byDay.keys().next().value);
  else { drawMonth(); message(say("No open times in {month}. Try the next month.", { month: monthOnly.format(view) })); }
  return true;
}

// A form's answers came in through the address. Take them out of it, so a copied link doesn't pass them on.
if (cfg.from) { const u = new URL(location.href); u.searchParams.delete("r"); history.replaceState(null, "", u); }

// The owner's questions, built with DOM calls so labels and choices are never read as HTML.
const MAX = { short: 200, long: 2000, phone: 30, choice: 100 };
const qFields = cfg.questions.map((q) => {
  const tag = (t, props, ...kids) => { const el = document.createElement(t); Object.assign(el, props); el.append(...kids); return el; };
  const label = q.required ? q.label : say("{question} (optional)", { question: q.label });
  let el, input;
  if (q.kind === "many") {
    el = tag("fieldset", {}, tag("legend", {}, label), tag("p", { className: "hint" }, say("Pick all that fit.")));
    q.options.forEach((o) => el.append(tag("label", { className: "opt" }, tag("input", { type: "checkbox", name: q.id, value: o }), o)));
    input = () => { const picked = [...el.querySelectorAll("input:checked")].map((x) => x.value); return picked.length ? picked : ""; };
    el.focusFirst = () => el.querySelector("input").focus();
    el.marks = () => [...el.querySelectorAll("input")];
  } else if (q.kind === "choice") {
    el = tag("fieldset", {}, tag("legend", {}, label));
    q.options.forEach((o) => el.append(tag("label", { className: "opt" }, tag("input", { type: "radio", name: q.id, value: o, checked: cfg.given?.[q.id] === o }), o)));
    input = () => el.querySelector("input:checked")?.value || "";
    el.focusFirst = () => el.querySelector("input").focus();
    el.marks = () => [...el.querySelectorAll("input")];
  } else {
    const box = q.kind === "long" ? tag("textarea", { rows: 4 }) : tag("input", q.kind === "phone" ? { type: "tel", autocomplete: "tel" } : {});
    box.name = q.id; box.maxLength = MAX[q.kind]; box.value = cfg.given?.[q.id] || "";
    el = tag("label", { className: "field" }, label, box);
    input = () => box.value.trim();
    el.focusFirst = () => box.focus();
    el.marks = () => [box];
  }
  $("qs").append(el);
  return { q, value: input, focus: () => el.focusFirst(), marks: () => el.marks() };
});

// A run of meetings: every date is listed with what's taken, and nothing is left out without being said.
let run = null, runReq = 0;
const WHY = {
  ahead: (time, others) => others ? say("{time} is too far ahead to book.", { time }) : say("{time} is too far ahead to book, so it's left out.", { time }),
  soon: (time, others) => others ? say("{time} is too soon to book.", { time }) : say("{time} is too soon to book, so it's left out.", { time }),
  taken: (time, others) => others ? say("{time} isn't open.", { time }) : say("{time} isn't open, so it's left out.", { time }),
};
const dayTime = (s) => longDay.format(s) + ", " + timeFmt.format(s);
const runStarts = () => run.dates.map((d) => (d.open ? d.start : d.pick)).filter(Boolean);
const label = () => { const n = run?.dates ? runStarts().length : 0; return n > 1 ? say("Book {n} meetings", { n }) : cfg.bookLabel; };
const runCount = () => { $("bookBtn").textContent = label(); };
function drawRun() {
  $("run").replaceChildren(...run.dates.map((d) => {
    const li = el("li");
    if (d.open) { li.textContent = dayTime(d.start); return li; }
    li.append(el("span", "no", WHY[d.why](dayTime(d.start), d.others)));
    if (d.others) {
      const s = el("select"); s.setAttribute("aria-label", say("Instead of {day}", { day: longDay.format(d.start) }));
      s.append(new Option(say("Choose what to do"), ""), new Option(say("Leave it out"), "0"), ...d.others.map((o) => new Option(dayTime(o), o)));
      s.value = d.pick === undefined ? "" : String(d.pick);
      s.onchange = () => { d.pick = s.value === "" ? undefined : +s.value; $("err").textContent = ""; s.removeAttribute("aria-invalid"); runCount(); };
      d.box = s; li.append(s);
    }
    return li;
  }));
  const open = run.dates.filter((d) => d.open).length;
  $("runStatus").textContent = open === run.dates.length ? say("Every date is open.") : say("{n} of {total} dates are open.", { n: open, total: run.dates.length });
  runCount();
}
async function loadRun() {
  if (!cfg.most) return;
  const every = +$("form").elements.namedItem("every").value, mine = ++runReq, was = run?.dates;
  $("runBox").hidden = !every;
  if (!every) { run = null; return runCount(); }
  run = { every }; $("run").replaceChildren(); $("runStatus").textContent = say("Checking every date."); runCount();
  let r, body = {};
  try {
    r = await fetch("/api/series?" + new URLSearchParams({ handle: cfg.handle, slug: cfg.slug, minutes: cfg.minutes, start: chosen, every, count: $("many").value }), { headers: JSON_IN });
    body = await r.json().catch(() => ({}));
  } catch { r = { ok: false }; }
  if (mine !== runReq) return;
  if (!r.ok) { $("runStatus").textContent = body.error || say("Your dates did not load. Choose how often again."); return; }
  run.dates = body.dates;
  // What was chosen for a taken date stays chosen while it's still free.
  for (const d of run.dates) { const p = was?.find((x) => x.start === d.start)?.pick; if (p === 0 || d.others?.includes(p)) d.pick = p; }
  drawRun();
}
if (cfg.most) { for (const x of document.querySelectorAll('[name="every"]')) x.onchange = loadRun; $("many").onchange = loadRun; }

function pickTime(s) {
  count("picked");
  chosen = s;
  $("when").textContent = longDay.format(s) + ", " + timeFmt.format(s);
  $("whenRow").hidden = false;
  $("pick").hidden = true; $("form").hidden = false; $("err").textContent = ""; unblock();
  drawGuests();
  // The move form has no inputs, so focus its button.
  ($("form").querySelector("input:checked, input") || $("bookBtn")).focus();
  loadRun();
}

function drawGuests() {
  if (!cfg.guests) return;
  const block = $("guestBlock"), list = $("guestList"), add = $("addGuest");
  if (!block || !list) return;
  const off = placeKind === "phone";
  block.hidden = off;
  list.hidden = off || !guestRows.length;
  $("guestHint").hidden = list.hidden;
  if (add) add.disabled = guestRows.length >= 10;
}
function addGuestRow() {
  if (!cfg.guests || guestRows.length >= 10) return;
  const row = el("div", "guest-row"), input = el("input"), x = el("button", "btn btn-quiet guest-x", "×");
  input.type = "email"; input.name = "guests"; input.maxLength = 200; input.autocomplete = "email";
  input.setAttribute("aria-labelledby", "guestLabel");
  x.type = "button"; x.setAttribute("aria-label", say("Remove guest"));
  x.onclick = () => {
    const i = guestRows.findIndex((g) => g.input === input);
    if (i >= 0) guestRows.splice(i, 1);
    $("guestRows").replaceChildren(...guestRows.map((g) => g.row));
    drawGuests();
    (guestRows.length ? guestRows[guestRows.length - 1].input : $("addGuest")).focus();
  };
  row.append(input, x);
  guestRows.push({ row, input });
  $("guestRows").append(row);
  drawGuests();
  input.focus();
}
if (cfg.guests && $("addGuest")) $("addGuest").onclick = addGuestRow;

$("prev").onclick = () => { turned = true; view = new Date(view.getFullYear(), view.getMonth() - 1, 1); loadMonth(); };
$("next").onclick = () => { turned = true; view = new Date(view.getFullYear(), view.getMonth() + 1, 1); loadMonth(); };
$("seeNext").onclick = () => { turned = true; $("next").focus(); view = new Date(view.getFullYear(), view.getMonth() + 1, 1); loadMonth(); };
// Only a place where the owner calls needs a number.
for (const x of document.querySelectorAll('[name="place"]')) x.onchange = () => {
  placeKind = x.value;
  if ($("phoneBox")) $("phoneBox").hidden = !("calls" in x.dataset);
  drawGuests();
};
// A new length has its own times. The day the guest was on stays, when it still has one.
for (const x of document.querySelectorAll('.lens input')) x.onchange = async () => {
  const day = selected;
  cfg.minutes = +x.value; $("length").textContent = say("{n} minutes", { n: cfg.minutes });
  if (await loadMonth() && byDay.has(day)) pickDay(day);
};
$("back").onclick = async () => {
  $("form").hidden = true; $("whenRow").hidden = true; $("pick").hidden = false; unblock();
  // Keep the day the guest chose and put focus back on their time, so nothing is lost.
  if (!byDay.has(selected)) { await loadMonth(); return ($("grid").querySelector('[aria-selected="true"]') || $("next")).focus(); }
  pickDay(selected);
  $("times").querySelectorAll(".slot")[byDay.get(selected).indexOf(chosen)]?.focus();
};

if (cfg.move) for (const o of document.querySelectorAll(".oldWhen")) o.textContent = longDay.format(cfg.move.start) + ", " + timeFmt.format(cfg.move.start);

// In person, the meeting place's clock leads and the guest's follows where they differ.
function doneTimes(starts, hostZone) {
  const line = (text, soft) => { const s = document.createElement("span"); s.textContent = text; if (soft) s.className = "soft"; return s; };
  if (starts) return [...starts.map((s) => line(dayTime(s))), line(tzName(tz), true)];
  const span = (zone) => { const f = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", hour12: cfg.hour12, timeZone: zone }); return { start: f.format(chosen), end: f.format(chosen + cfg.minutes * 60000) }; };
  const here = span(tz), there = hostZone && span(hostZone);
  if (!there || there.start === here.start) return [line(say("{start} to {end}", here)), line(hostZone ? say("{zone}, at the meeting place", { zone: tzName(tz) }) : tzName(tz), true)];
  // The date card shows the meeting place's day, so another day is named on the guest's line.
  const dayIn = (zone) => new Intl.DateTimeFormat(locale, { weekday: "long", month: "long", day: "numeric", timeZone: zone }).format(chosen);
  const own = say("Your time, {start} to {end}", here);
  return [line(say("{start} to {end}", there)), line(say("{zone}, at the meeting place", { zone: tzName(hostZone) }), true),
    line(dayIn(tz) === dayIn(hostZone) ? own : own + ", " + dayIn(tz)), line(tzName(tz), true)];
}

function finished(text, starts, card = {}) {
  // A list of dates is in the guest's zone, so the date above it is too.
  const d = new Date(chosen), zone = starts ? undefined : card.zone, inZone = (o) => new Intl.DateTimeFormat(locale, zone ? { ...o, timeZone: zone } : o).format(d);
  $("dM").textContent = inZone({ month: "long" }); $("dN").textContent = inZone({ day: "numeric" }); $("dW").textContent = inZone({ weekday: "long" });
  $("doneWhat").textContent = cfg.title;
  $("doneTimes").replaceChildren(...doneTimes(starts, zone));
  $("donePlace").textContent = card.place || ""; $("donePlaceRow").hidden = !card.place; $("doneVideo").hidden = !card.online; $("donePin").hidden = card.online;
  $("doneAdd").dataset.soft = card.zone ? "1" : "";
  $("doneWith").textContent = say("With {name}", { name: cfg.host });
  $("doneText").textContent = text; $("doneText").hidden = !text;
  document.querySelector(".book").classList.add("fin"); document.querySelector(".about").hidden = true; $("form").hidden = true; $("done").hidden = false;
  document.title = $("doneTitle").textContent + " · " + cfg.host;
  $("doneTitle").focus();
}

$("form").onsubmit = async (e) => {
  e.preventDefault();
  if (cfg.move) {
    const btn = $("bookBtn"); btn.disabled = true; btn.textContent = say("Moving");
    let r, body = {};
    try {
      r = await fetch("/api/manage/" + cfg.move.token + "/reschedule", { method: "POST", headers: JSON_IN, body: JSON.stringify({ start: chosen }) });
      body = await r.json().catch(() => ({}));
    } catch { r = { ok: false }; }
    btn.disabled = false; btn.textContent = say("Move booking");
    if (!r.ok) { $("err").textContent = body.error || say("The change did not go through. Try again."); return; }
    if (body.host) cfg.host = body.host;
    finished(cfg.mail ? say("Your calendar invite moves too.") : "", undefined, { place: cfg.move.place, online: cfg.move.online, zone: cfg.move.inPerson ? cfg.hostZone : undefined });
    const a = document.createElement("a"); a.href = keep("/manage/" + cfg.move.token); a.className = "btn btn-primary"; a.textContent = say("Back to your booking");
    $("doneActs").replaceChildren(a);
    $("doneActs").before($("doneText"));
    return;
  }
  const f = e.target, err = $("err"), nm = f.elements.namedItem("name"), em = f.elements.namedItem("email");
  unblock();
  // Ties the message to the failing field (aria-invalid, aria-describedby), keeping any hint it already points at.
  for (const x of f.querySelectorAll("[aria-invalid]")) { x.removeAttribute("aria-invalid"); x.setAttribute("aria-describedby", (x.getAttribute("aria-describedby") || "").replace(/ ?err$/, "")); if (!x.getAttribute("aria-describedby")) x.removeAttribute("aria-describedby"); }
  const bad = (text, fields, focus) => { err.textContent = text; for (const x of fields) { x.setAttribute("aria-invalid", "true"); x.setAttribute("aria-describedby", ((x.getAttribute("aria-describedby") || "") + " err").trim()); } focus(); };
  if (!nm.value.trim()) return bad(say("Enter your name."), [nm], () => nm.focus());
  if (!em.checkValidity() || !em.value) return bad(say("Enter a valid email address."), [em], () => em.focus());
  const spot = f.querySelector('[name="place"]:checked'), phonePicked = placeKind === "phone" || spot?.value === "phone";
  const ph = spot && !("calls" in spot.dataset) ? null : f.elements.namedItem("phone");
  if (ph && !/^[+]?[0-9 ().-]{5,30}$/.test(ph.value.trim())) return bad(say("Enter a phone number we can call you on."), [ph], () => ph.focus());
  const guestsOn = cfg.guests && !phonePicked;
  const guestEmails = [];
  for (const g of guestRows) g.input.removeAttribute("aria-invalid");
  if (guestsOn) for (const g of guestRows) {
    const v = g.input.value.trim();
    if (v && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(v)) return bad(say("Enter a valid email address."), [g.input], () => g.input.focus());
    if (v) guestEmails.push(v);
  }
  const answers = {};
  for (const x of qFields) {
    const v = x.value();
    if (x.q.required && !v) return bad(x.q.kind === "many" ? say("Pick at least one.") : say("Please answer {question}", { question: x.q.label }), x.marks(), x.focus);
    if (v.length > MAX[x.q.kind]) return bad(say("Your answer to {question} is too long.", { question: x.q.label }), x.marks(), x.focus);
    if (v && x.q.kind === "phone" && !/^[+]?[0-9 ().-]{5,30}$/.test(v)) return bad(say("Enter a valid phone number for {question}", { question: x.q.label }), x.marks(), x.focus);
    if (v) answers[x.q.id] = v;
  }
  const tp = f.elements.namedItem("text_phone"), tk = f.elements.namedItem("text_ok"), textTo = tp ? tp.value.replace(/[\\s().-]/g, "") : "";
  if (textTo || (tk && tk.checked)) {
    if (!/^[+][1-9][0-9]{7,14}$/.test(textTo)) return bad(say("Enter your mobile number with its country code, such as +14155550123."), [tp], () => tp.focus());
    if (!cfg.texts.some((c) => textTo.startsWith(c))) return bad(say("Texts can't go to that country yet. Clear the number to book without one."), [tp], () => tp.focus());
    if (!tk.checked) return bad(say("Tick the box to get a text, or clear the number."), [tk], () => tk.focus());
  }
  let first = chosen, starts;
  if (run) {
    if (!run.dates) return bad(say("Wait for your dates to load, or choose Just once."), [], () => $("many").focus());
    const open = run.dates.find((d) => d.box && d.pick === undefined);
    if (open) return bad(say("Choose another time instead of {day}, or leave it out.", { day: longDay.format(open.start) }), [open.box], () => open.box.focus());
    starts = runStarts();
    if (!starts.length) return bad(say("None of these dates are open. Pick another time."), [], () => $("back").focus());
    // One left is an ordinary booking.
    if (starts.length === 1) { first = starts[0]; starts = undefined; }
  }
  const btn = $("bookBtn"); btn.disabled = true; btn.textContent = cfg.asks ? say("Sending") : say("Booking");
  let r, body = {};
  try {
    r = await fetch("/api/book", { method: "POST", headers: JSON_IN,
      body: JSON.stringify({ handle: cfg.handle, slug: cfg.slug, once: cfg.once || undefined, form_response: cfg.from, seen: seen || undefined, minutes: cfg.minutes, place: spot?.value, start: first, repeat: starts && { every_weeks: run.every, starts }, name: nm.value.trim(), email: em.value.trim(), timezone: tz, phone: ph ? ph.value.trim() : undefined, answers, text_phone: textTo || undefined, text_ok: textTo ? true : undefined, utm: Object.fromEntries([...new URLSearchParams(location.search)].filter(([k]) => k.startsWith("utm_"))),
        ...(guestsOn ? { guests: guestEmails } : {}), turnstile: f.elements.namedItem("cf-turnstile-response")?.value }) });
    body = await r.json().catch(() => ({}));
  } catch { r = { ok: false }; }
  btn.disabled = false; btn.textContent = label();
  // A Turnstile token works once, so a failed try needs a fresh one.
  if (!r.ok) {
    if (window.turnstile) turnstile.reset("#form .cf-turnstile");
    if (body.code === "contact_host") {
      err.textContent = "";
      $("blockedTitle").textContent = say("We couldn't make this booking.");
      $("blockedText").textContent = say("Contact {name} another way.", { name: cfg.host });
      $("blocked").hidden = false;
      // The box sits above the fields and Book below them, so on a phone it can be off the screen.
      $("blocked").scrollIntoView({ block: "nearest" });
    } else err.textContent = body.error || say("The booking did not go through. Try again.");
    if (run && r.status === 409) loadRun();
    return;
  }
  chosen = starts ? starts[0] : first;
  // For a team, this is who the guest got.
  if (body.host) cfg.host = body.host;
  const answered = Array.isArray(body.guests) ? body.guests : [];
  const invited = !answered.length ? "" : answered.length === 1 ? say("{email} is invited too.", { email: answered[0] }) : say("{emails} are invited too.", { emails: new Intl.ListFormat(locale).format(answered) });
  if (starts) {
    $("doneTitle").textContent = say("{n} meetings booked", { n: starts.length });
    finished([body.invited ? say("Everything you need is on its way to {email}.", { email: em.value.trim() }) : "", invited].filter(Boolean).join(" "), starts, body.card);
  } else if (body.pending) {
    $("doneTitle").textContent = say("Request sent");
    finished(say("{name} will confirm it soon.", { name: cfg.host }) + (cfg.mail ? " " + say("You'll get an email at {email} either way.", { email: em.value.trim() }) : ""), undefined, body.card);
  } else finished([body.invited ? say("A calendar invite is on its way to {email}.", { email: em.value.trim() }) : "", invited].filter(Boolean).join(" "), undefined, body.card);
  if (body.add) {
    $("addGoogle").href = body.add.google; $("addOutlook").href = body.add.outlook; $("addFile").href = body.add.file;
    $("doneAdd").hidden = false;
  }
  if (body.note) {
    const p = document.createElement("p"), ul = document.createElement("ul"); p.textContent = body.note.text;
    for (const l of body.note.links) {
      const a = document.createElement("a"), li = document.createElement("li"); a.href = l.url; a.target = "_blank"; a.rel = "noopener"; a.textContent = l.label;
      li.append(a); ul.append(li);
    }
    $("doneNote").append(p, ...(ul.children.length ? [ul] : [])); $("doneNote").hidden = false;
  }
  let on;
  if (body.next) {
    // Leaves the frame it's embedded in: the owner's page never loads inside it. The confirmation stays behind it, for a guest who comes back.
    on = document.createElement("a"); on.href = body.next.url; on.target = "_top"; on.rel = "noreferrer"; on.className = "btn btn-primary";
    on.textContent = say("Continue to {site}", { site: new URL(body.next.url).hostname });
    $("doneActs").append(on);
  }
  if (body.link) {
    const a = document.createElement("a");
    a.href = body.link; a.target = "_blank"; a.rel = "noopener"; a.className = on ? "btn" : "btn btn-primary"; a.textContent = say("Join");
    $("doneActs").append(a);
  }
  if (body.manage_url) {
    // Group bookings can only be cancelled, not moved.
    const a = document.createElement("a"); a.href = body.manage_url;
    a.textContent = starts ? say("See your meetings") : body.pending ? say("See your request") : cfg.group ? say("View or cancel booking") : say("Move or cancel");
    $("doneMore").append(a);
    $("doneManage").textContent = body.pending ? say("Keep this link to check or withdraw your request.") : cfg.group ? say("Keep this link to cancel later.") : say("Keep this link to change your booking later.");
  }
  if (on && body.next.go && window.top === window) on.click();
};

if (cfg.waitlist) {
  const f = $("wait"), iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const at = (n) => f.elements.namedItem(n), last = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 60);
  const back = () => { f.hidden = $("waitDone").hidden = true; $("pick").hidden = false; $("waitBtn").focus(); };
  $("waitBack").onclick = $("waitAgain").onclick = back;
  $("waitBtn").onclick = () => {
    const end = new Date(view.getFullYear(), view.getMonth() + 1, 0);
    for (const n of ["from", "to"]) { at(n).min = iso(today); at(n).max = iso(last); }
    // The month they were looking at.
    at("from").value = iso(view < today ? today : view > last ? last : view); at("to").value = iso(end > last ? last : end);
    $("pick").hidden = true; f.hidden = false; $("waitErr").textContent = ""; at("from").focus();
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const bad = (text, x) => { $("waitErr").textContent = text; x.setAttribute("aria-invalid", "true"); x.setAttribute("aria-describedby", "waitErr"); x.focus(); };
    for (const x of f.querySelectorAll("[aria-invalid]")) { x.removeAttribute("aria-invalid"); x.removeAttribute("aria-describedby"); }
    if (!at("from").value || !at("from").checkValidity()) return bad(say("Choose a first day within the next 60 days."), at("from"));
    if (!at("to").value || !at("to").checkValidity()) return bad(say("Choose a last day within the next 60 days."), at("to"));
    if (at("to").value < at("from").value) return bad(say("The last day has to be on or after the first one."), at("to"));
    if (!at("name").value.trim()) return bad(say("Enter your name."), at("name"));
    if (!at("email").value || !at("email").checkValidity()) return bad(say("Enter a valid email address."), at("email"));
    const btn = $("waitSend"), email = at("email").value.trim(); btn.disabled = true;
    let r, body = {};
    try {
      r = await fetch("/api/waitlist", { method: "POST", headers: JSON_IN, body: JSON.stringify({ handle: cfg.handle, slug: cfg.slug, name: at("name").value, email, from: at("from").value, to: at("to").value, timezone: tz, turnstile: f.elements.namedItem("cf-turnstile-response")?.value }) });
      body = await r.json().catch(() => ({}));
    } catch { r = { ok: false }; }
    btn.disabled = false;
    if (window.turnstile) turnstile.reset("#wait .cf-turnstile");
    if (!r.ok) { $("waitErr").textContent = body.error || say("That did not go through. Try again."); return; }
    $("waitText").textContent = say("If a time opens up on those days, an email goes to {email}. It's one a day at most, with a link to leave.", { email });
    f.hidden = true; $("waitDone").hidden = false; $("waitTitle").focus();
  };
}

// A link from a waitlist email opens on its time, if nobody has taken it.
const want = cfg.move || cfg.once ? 0 : +new URLSearchParams(location.search).get("time");
if (want > Date.now()) {
  const d = new Date(want), k = keyOf(d); view = new Date(d.getFullYear(), d.getMonth(), 1);
  loadMonth().then((ok) => {
    if (byDay.get(k)?.includes(want)) { pickDay(k); pickTime(want); }
    else if (ok) $("gone").textContent = say("{time} isn't open any more.", { time: dayTime(want) }) + (byDay.size ? " " + say("These times are open.") : "");
  });
} else loadMonth();
</script>
</body>
</html>`);
}

function docPage(title: string, updated: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="/app/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/app/fonts/inter-tight-latin.woff2" as="font" type="font/woff2" crossorigin>
<title>${esc(title)}</title>
<style>${THEME}${PAGE_CSS}</style>
</head>
<body>
<div class="shell">
<main class="card doc">
  <h1>${esc(title)}</h1>
  <p class="welcome">Updated ${updated}</p>
  ${body}
</main>
${legal()}
</div>
</body>
</html>`;
}

/** Who runs this server and how to reach them. Each line is left out when its setting isn't set. */
function operator(env: Env) {
  const who = env.OPERATOR_NAME ? esc(env.OPERATOR_NAME) : "the people who run it";
  const ask = env.CONTACT_EMAIL ? `<p>Questions or requests go to <a href="mailto:${esc(env.CONTACT_EMAIL)}">${esc(env.CONTACT_EMAIL)}</a>.</p>` : "";
  return { who, ask };
}

export function privacyPage(env: Env): string {
  const app = esc(env.APP_NAME);
  const { who, ask } = operator(env);
  return docPage("Privacy policy", "27 December 2026", `
  <p>${app} lets people book time with an owner. This server is run by ${who}. This page says what it keeps, why, and who else sees it.</p>
  ${ask}
  <h2>What we keep about owners</h2>
  <ul>
    <li>Your name, email, link handle, timezone, welcome message, photo, logo and colours, so guests can find and book you.</li>
    <li>Your event types, hours, days off and bookings.</li>
    <li>Names of the agent tokens you make. The tokens themselves are stored only as a fingerprint.</li>
  </ul>
  <h2>What we keep about guests</h2>
  <p>When you book, we keep your name, email, timezone, page language, answers to the owner's questions and a phone number if the owner calls you.</p>
  <p>We also keep whether you said you're coming, the reason if it's cancelled, a mark if the owner says you missed it, copies of the emails we send you and whether they arrived.</p>
  <p>We use these to run the booking: its emails, the owner's calendar and video meeting, and the tools the owner connects.</p>
  <p>It's seen by the owner, anyone else hosting the meeting, team admins for that team's bookings, any AI assistant the owner connects and any service the owner sends bookings to.</p>
  <p>The owner may send you their own emails about a booking, such as a follow-up.</p>${colleaguesOn(env) ? `
  <p>A guest can add colleagues to a booking by email. We keep those addresses with the booking, only to email them about that meeting. The host sees them, and so do the host's team and any AI assistant they connect. To have yours removed, ask the host; the booking stays.</p>` : ""}
  <p>If you give a mobile number and tick the box for a text reminder, we keep the number, when you agreed and the words you agreed to. The number and the reminder go to Twilio, the owner's text provider, which sends it. Reply STOP to a text and no more are sent. We keep that you said stop, so it holds.</p>
  <p>When you answer a poll about times, we keep your name, email, timezone and answers for the owner to see. They're deleted 30 days after the poll closes.</p>
  <p>When you fill in an owner's form, we keep your answers for the owner to see. If you book from it, they're kept with the booking. If you don't, they're deleted after ${keepDays(env)} days.</p>
  <p>If the link you booked through has campaign tags, such as which newsletter it was in, we keep those tags with the booking for the owner. We count visits to a booking page for its owner, and where they came from: a campaign tag or a site's name. The owner sees totals.</p>
  <p>If you join a waitlist, we keep your name, email, timezone, page language and the days you chose until you book, leave or those days pass.</p>
  <p>Owners can keep private notes about their meetings. Only they and the AI tools they connect can read them. Ask the owner if you want to see or delete them.</p>
  <h2>Calendars</h2>
  <p>If an owner connects a calendar (Google, Microsoft or another, such as Apple's), ${app} reads when they're busy, so guests only see open times, and adds each booking to it with the guest's name, email and answers, the place or phone number, and a link to change the booking.</p>
  <p>Google and Microsoft calendars also invite the guest. When a meeting has more than one guest, they can see each other's name and email there, unless the host has hidden them.</p>
  <p>Other events aren't kept or shown.</p>
  <p>The sign-in or app password is stored encrypted and deleted when the owner disconnects, and disconnecting Google also tells Google to cut our access.</p>
  <p>${app}'s use and transfer of information received from Google APIs to any other app will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements. We don't use Google data for ads, don't sell it, and don't use it to train AI models.</p>
  <h2>Zoom</h2>
  <p>If an owner connects Zoom, ${app} makes, moves and deletes one Zoom meeting per booking on their account, with the guest's name in its title. The connection is stored encrypted, and disconnecting cuts our access.</p>
  <h2>Zapier</h2>
  <p>If an owner connects Zapier, ${app} sends it the bookings their Zaps listen for, with the guest's name, email, timezone and answers, the place or phone number, campaign tags and the reason if it's cancelled. The owner chooses which apps it goes to from there. Disconnecting stops it.</p>
  <h2>Webhooks</h2>
  <p>An owner can have bookings and form answers sent to a web address of their choice, with the same details as for Zapier.</p>
  <p>We keep a copy of each delivery for 30 days.</p>
  <h2>Signing in</h2>${env.ACCOUNT_URL ? `
  <p>You sign in with your account at ${esc(new URL(env.ACCOUNT_URL).host)}. It gives us your name, email and plan, and keeps the list of assistants you approve.</p>` : ""}
  <p>For owners, we keep the email and account id each sign-in method gives us, a fingerprint of a password and a passkey's public key.</p>
  <p>We don't store your internet address, only a scrambled form of it for about a day, to stop floods of requests, so quick reloads of a booking page aren't counted again, and to match a picked time to its visit. For that it's kept with the page you opened.</p>
  <p>Where a page checks that you're not a robot, Cloudflare sees your internet address to do it.</p>
  <h2>Teams</h2>
  <p>A team keeps a log of who changed what for a year, without guests' names.</p>
  <h2>Who else handles it</h2>
  <ul>
    ${env.EMAIL ? "<li>Cloudflare runs the servers, stores the data, sends the emails and holds an owner's own web address.</li>" : `<li>Cloudflare runs the servers, stores the data and holds an owner's own web address.</li>
    <li>Resend sends the emails and tells us whether they arrived.</li>`}
    <li>Google, Microsoft, other calendar providers, Zoom, Zapier and Twilio, only for owners who connect them.</li>
    <li>Any service an owner sends webhooks to.</li>
    <li>An AI assistant an owner connects can read their bookings, guests' details included, and what it does with them is between the owner and its maker.</li>
  </ul>
  <p>We don't sell data, show ads or use tracking cookies. The only cookies are for signing in, connecting a service and joining a team. A sign-in lasts up to 30 days and a password sign-in also remembers your browser for 90. The others go within an hour.</p>
  <h2>Keeping and deleting it</h2>
  <p>Owners can download everything or delete their account in Settings at any time.</p>
  <p>Deleting cancels upcoming bookings, tells the guests and removes the owner's data.</p>
  <p>Their link names are then held for 30 days so nobody else can take them.</p>
  <p>A team's log still says what was done, but not who did it.</p>
  <p>A team meeting page that others have bookings on passes to one of them, closed.</p>${env.ACCOUNT_URL ? "\n  <p>We keep your store account id, to know it was deleted and for any team that suspended you.</p>" : ""}
  <p>Guests who want their details removed can ask the owner they booked with${env.CONTACT_EMAIL ? ", or write to us" : ""}, and the owner can delete them in Settings.</p>
  <p>Meetings already on a calendar or in another service may need removing there.</p>
  <h2>Changes</h2>
  <p>If this policy changes, the date at the top changes too.</p>`);
}

export function termsPage(env: Env): string {
  const app = esc(env.APP_NAME);
  const { who, ask } = operator(env);
  return docPage("Terms of use", "27 December 2026", `
  <p>These terms cover using ${app} on this server, which is run by ${who}. By using it you agree to them.</p>
  ${ask}
  <h2>Your account</h2>
  <p>Keep your sign-in and agent tokens safe. You're responsible for what happens through them, including what your AI does with the tokens you give it.</p>
  <h2>Using it fairly</h2>
  <ul>
    <li>Don't use it to send spam, mislead guests, or collect details you have no right to.</li>
    <li>Don't try to break, overload or get around the limits of the service.</li>
    <li>Meetings you set up are between you and your guests. We aren't part of them.</li>
  </ul>
  <h2>The service</h2>
  <p>We work to keep it running and your data safe, but it's offered as it is, without promises that it will always be available or free of mistakes. As far as the law allows, we aren't liable for missed meetings or other indirect losses.</p>
  <h2>Open source</h2>
  <p>The code is free under the GNU Affero General Public License v3.0. You can run your own copy instead of this one. <a href="${SOURCE_URL}">Source code</a></p>
  <h2>Ending it</h2>
  <p>You can delete your account in Settings at any time. We may close accounts that break these terms, and will tell you why.</p>
  <h2>Changes</h2>
  <p>If these terms change, the date at the top changes too.</p>`);
}
