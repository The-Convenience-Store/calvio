// A routing form's page.
import { type User } from "../bookings/booking.ts";
import { esc } from "./theme.ts";
import { say } from "./words.ts";
import { type Form } from "../forms/forms.ts";
import { MAX_ANSWER, type Question } from "../events/questions.ts";
import { BOT_CHECK_SCRIPT, shareTags, cardPage } from "./layout.ts";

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
