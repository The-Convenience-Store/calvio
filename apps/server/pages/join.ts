// Joining a team and leaving a waitlist.
import { type EventType, type User } from "../bookings/booking.ts";
import { esc } from "./theme.ts";
import { say } from "./words.ts";
import type { findInvite } from "../teams/teams.ts";
import { cardPage } from "./layout.ts";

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
