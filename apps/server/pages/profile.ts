// The owner's page, with every event type.
import { type EventType, type User } from "../bookings/booking.ts";
import { THEME, brandStyle, esc, icon, marks, tabIcon } from "./theme.ts";
import { say } from "./words.ts";
import { shareTags, PAGE_CSS, legal, inWords } from "./layout.ts";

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
