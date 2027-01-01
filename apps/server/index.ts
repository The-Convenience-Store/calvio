import { picked } from "./events/lengths.ts";
import { addedTo, colleaguesOn, withAdding } from "./bookings/colleagues.ts";
import { changesClosed, closedWords, movesUsed, movesWords } from "./bookings/cutoff.ts";
import { countBooked, countStep, pruneVisits } from "./insights/visits.ts";
import * as B from "./bookings/booking.ts";
import { calendarRoom, guestRoom, liveEventTypes, needLive, needRoom } from "./plan/plan.ts";
import * as A from "./auth/auth.ts";
import { mayDelete } from "./account/account.ts";
import { MAC_APP, TOO_OLD, tooOld } from "./pages/desktop.ts";
import { getOwner } from "./auth/auth.ts";
import * as S from "./auth/signin.ts";
import { handleMcp, runTool } from "./assistant/mcp.ts";
import { tidyTeamLog } from "./teams/team-log.ts";
import { tidyTeamGuests } from "./teams/team-rules.ts";
import * as D from "./domains/domains.ts";
import * as X from "./texts/texts.ts";
import { BOT_CHECK_SCRIPT, leavePage, bookingPage, formPage, joinPage, managePage, notFoundPage, pollPage, privacyPage, profilePage, termsPage } from "./pages/page.ts";
import { linkZoomMeetings } from "./bookings/zoom-links.ts";
import { bookRun, cancelRun, finishRun, finishRuns, offers, planRun, restOf, rulesFor, runOf } from "./bookings/series.ts";
import { findInvite, inTeam, tidyInvites } from "./teams/teams.ts";
import { findForm, prefill, responseFor, submitForm, tidyForms } from "./forms/forms.ts";
import { userByHandle } from "./account/profile.ts";
import { guestDetail, locationLabel } from "./events/location.ts";
import { addLinks, card } from "./pages/booked.ts";
import { readText } from "./calendar/caldav.ts";
import { calendarInvites, deliveryEvent, emailOn, flush, linkKey, manageToken, notify, queueReminders, queueMissed } from "./mail/email.ts";
import { releaseUnconfirmed } from "./bookings/release.ts";
import { queueWorkflows } from "./workflows/workflows.ts";
import { flushHooks, pruneHooks } from "./hooks/webhooks.ts";
import { EMBED_HEADERS, EMBED_JS, embedPage } from "./pages/embed.ts";
import { HTML_HEADERS, esc } from "./pages/theme.ts";
import { nextUrl } from "./bookings/after.ts";
import { STATE_COOKIE, finishConnect, googleConfigured, startConnect } from "./calendar/google.ts";
import { guestsSee, livePlaces, ownerCalendar, readyPlaces } from "./calendar/calendar.ts";
import type { Kind } from "./calendar/connections.ts";
import { OUTLOOK_STATE, finishOutlook, outlookConfigured, startOutlook } from "./calendar/outlook.ts";
import { zapierApi } from "./hooks/zapier.ts";
import { ZOOM_STATE, finishZoom, startZoom, zoomConfigured } from "./calendar/zoom.ts";
import * as E from "./teams/team-events.ts";
import * as T from "./telemetry/telemetry.ts";
import { tidyPolls, viewPoll, vote } from "./polls/polls.ts";
import { joinWaitlist, leaveWaitlist, offerStands, offerTimes, takesWaiting, viewWait } from "./bookings/waitlist.ts";
import { fromHeader, inLang, langsOn, resay, say, voiceFor } from "./pages/words.ts";

// Google Meet and Teams only show while a calendar is connected to make the meeting.
const shownLocation = (et: B.EventType, user: B.User, ready: { meet: boolean; teams: boolean }) =>
  (et.location?.kind === "google_meet" && !ready.meet) || (et.location?.kind === "teams" && !ready.teams) ? null : locationLabel(et.location, user.name);

/** What a confirmed booking's answer adds, the owner's message or page, so neither shows before someone books. go: the guest has their manage link by email too, so the page can move on by itself. */
const afterBooked = ({ after_booking: after, ...et }: B.EventType, start: number, go: boolean) =>
  after?.kind === "message" ? { note: { text: after.text, links: after.links } } : after ? { next: { url: nextUrl(after, et, start), go } } : {};

/** What a guest can book as a run. */
async function runFor(env: B.Env, handle: string, slug: string, a: { minutes?: unknown; place?: unknown }) {
  const { user, et: type } = await B.findPublic(env.DB, handle, slug), et = picked(await livePlaces(env, user, type), a);
  await needLive(env, user, et.id, true);
  return { user, et, rules: rulesFor(env, et, true) };
}

const err = (status: number, error: string, code?: string) => Response.json({ error, code }, { status });
const html = (body: string, status = 200, extra: Record<string, string> = {}) =>
  new Response(body, { status, headers: { ...HTML_HEADERS, ...extra } });
const redirect = (to: string, cookie?: string) =>
  new Response(null, { status: 303, headers: { Location: to, ...(cookie ? { "Set-Cookie": cookie } : {}) } });

/** A page that shows a line, then moves on. A page rather than a redirect after a step that began on another site, where a SameSite=Strict cookie isn't sent on a redirect. */
const movePage = (to: string, title: string, text: string, seconds: number, h = new Headers()) => {
  for (const [k, v] of Object.entries(HTML_HEADERS)) h.set(k, v);
  return new Response(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="${seconds};url=${esc(to)}"><title>${esc(title)}</title>
<body style="font-family:system-ui;background:#000;color:#f2f2f2;display:grid;place-items:center;height:100vh;margin:0"><p>${esc(text)}</p>`, { headers: h });
};
/** Holds an invite while the person signs in. */
const JOIN = "join_team";
/** Asks before a desktop sign-in goes to the app on this computer. Pressing the button posts to /auth/desktop/confirm. */
const confirmDesktopPage = (app: string, h: Headers) => {
  for (const [k, v] of Object.entries(HTML_HEADERS)) h.set(k, v);
  h.set("Cache-Control", "no-store");
  return new Response(`<!doctype html><meta charset="utf-8"><title>Sign in to ${esc(app)}</title>
<body style="font-family:system-ui;background:#000;color:#f2f2f2;display:grid;place-items:center;height:100vh;margin:0"><form method="post" action="/auth/desktop/confirm" style="text-align:center">
<p>Sign in to the ${esc(app)} desktop app on this computer?</p><p style="color:#999">Only continue if you just chose Sign in in the app.</p>
<button type="submit" style="font:inherit;padding:8px 16px">Sign in to the app</button></form>`, { headers: h });
};
const hop = (to: string, h: Headers) => movePage(to, "Signing in", "Signing you in…", 0, h);

type Service = {
  name: string; title: string; back: string; cookie: string; calendar?: Kind; configured: (env: B.Env) => boolean; start: typeof startConnect;
  finish: (env: B.Env, url: URL, userId: string, room: B.Room | undefined) => Promise<unknown>;
};
// Connecting an outside service: each has a start that sends the owner off, and a callback that brings them back.
const CONNECT: Record<"google" | "microsoft" | "zoom", Service> = {
  // `calendar` is set for calendar accounts, which are limited in number.
  google: { name: "Google Calendar", title: "Calendar", back: "hours", cookie: STATE_COOKIE, configured: googleConfigured, start: startConnect, finish: finishConnect, calendar: "google" },
  microsoft: { name: "Outlook", title: "Calendar", back: "hours", cookie: OUTLOOK_STATE, configured: outlookConfigured, start: startOutlook, finish: finishOutlook, calendar: "outlook" },
  zoom: { name: "Zoom", title: "Zoom", back: "settings", cookie: ZOOM_STATE, configured: zoomConfigured, start: startZoom, finish: finishZoom },
};

/** The built dashboard page and its build id. The page names its hashed bundles, so its hash changes whenever the dashboard is rebuilt with changes. */
async function appPage(req: Request, env: B.Env) {
  const page = env.ASSETS && (await env.ASSETS.fetch(new URL("/app/", req.url)));
  if (!page || !page.ok) return null;
  const text = await page.text();
  return { text, build: (await B.hashToken(text)).slice(0, 12) };
}

// The owner app, built from apps/web/ into apps/web/dist. The Worker fills in the page's settings, so the app name is never hard-coded.
async function ownerApp(req: Request, env: B.Env, config: { page: "signin" | "dashboard"; error?: string; hosted?: boolean; local?: boolean; desktop?: string | null; signin?: SignInConfig }, status = 200): Promise<Response> {
  const page = await appPage(req, env);
  if (!page) return new Response("The owner app isn't built. Run npm run build.", { status: 503 });
  const title = config.page === "signin" ? "Sign in" : env.APP_NAME;
  const json = JSON.stringify({ ...config, appName: env.APP_NAME, build: page.build }).replace(/</g, "\\u003c");
  return html(page.text.replace("%TITLE%", esc(title)).replace("%CONFIG%", json), status,
    // Only this server's own script; inline styles are kept for the components' positioning.
    { "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" });
}

// `local`: setup needs no code. `updates`: this server reports, so the product-updates box shows.
type SignInConfig = { setup: boolean; desktop: string | null; methods: ReturnType<typeof S.methods>; local: boolean; updates: boolean };
/** The sign-in page. On a self-hosted server it carries which methods are on, whether the server still needs its setup, and the desktop app's request. */
async function signInPage(req: Request, env: B.Env, desktop: string | null, error?: string, status = 200) {
  if (A.hosted(env)) return ownerApp(req, env, { page: "signin", hosted: true, error, desktop }, status);
  return ownerApp(req, env, { page: "signin", hosted: false, error, signin: { setup: await S.needsSetup(env), desktop, methods: S.methods(env), local: S.setupOpen(env), updates: T.telemetryOn(env) } }, status);
}

/**
 * A sign-in for the desktop app starts with a click on this site. A provider or Access can sign the visitor in with no
 * screen of its own, so otherwise any site could send them to the link and have the code go to whatever listens on that port.
 */
const desktopClick = (env: B.Env, action: string, desktop: string) => html(`<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Sign in</title>
<body style="font-family:system-ui;background:#000;color:#f2f2f2;display:grid;place-items:center;height:100vh;margin:0">
<form method="post" action="${esc(action)}"><input type="hidden" name="desktop" value="${esc(desktop)}"><button style="font:inherit;padding:.6em 1.2em">Sign in to the ${esc(env.APP_NAME)} app</button></form>`, 200, { "Cache-Control": "no-store" });

/** A finished sign-in: to the desktop app's loopback address, or into the dashboard with a session. JSON for the page's own calls. */
async function signedIn(req: Request, env: B.Env, userId: string, desktop: string | null, json: boolean) {
  const { to, cookie } = await S.landing(req, env, userId, desktop);
  const h = new Headers({ "Cache-Control": "no-store" });
  if (cookie) h.append("Set-Cookie", cookie);
  if (json) return Response.json({ to }, { headers: h });
  h.append("Set-Cookie", A.clearLoginState(req));
  if (desktop) { h.set("Location", to); return new Response(null, { status: 303, headers: h }); }
  return hop(to, h);
}

/** The Turnstile site key when both its settings are there, else null and the booking form has no check. */
const turnstileKey = (env: B.Env) => (env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET ? env.TURNSTILE_SITE_KEY : null);
const TURNSTILE = "https://challenges.cloudflare.com";
/** Lets a booking page load the Turnstile check, when it's on. */
const withTurnstile = (h: Record<string, string>, on: boolean) =>
  on ? { ...h, "content-security-policy": h["content-security-policy"].replace("script-src", `frame-src ${TURNSTILE}; script-src ${TURNSTILE}`) } : h;
/** Asks Cloudflare whether the guest passed the booking form's Turnstile check. */
async function passedTurnstile(env: B.Env, token: unknown, ip: string | null) {
  const res = await fetch(TURNSTILE + "/turnstile/v0/siteverify", { method: "POST", signal: AbortSignal.timeout(10_000), body: new URLSearchParams({ secret: env.TURNSTILE_SECRET!, response: String(token ?? ""), ...(ip ? { remoteip: ip } : {}) }) }).catch(() => null);
  return ((await res?.json().catch(() => null)) as { success?: boolean } | null)?.success === true;
}

/** A public page, or with ?embed=1 its version other sites may frame. Nothing else can be framed. */
const guestPage = (page: string, url: URL, turnstile = false, status = 200) =>
  url.searchParams.get("embed") === "1" ? new Response(embedPage(page), { status, headers: withTurnstile(EMBED_HEADERS, turnstile) }) : html(page, status, withTurnstile(HTML_HEADERS, turnstile));

/** The team in a booking page's handle, such as team/studio-one, or null for a person's. */
/** Work the answer doesn't wait for. A failure is logged and changes nothing else. */
const later = (env: B.Env, work: () => Promise<unknown>) => { const done = work().catch((e) => console.error("visit count failed", e)); env.waitUntil?.(done); };
const linkOf = (user: B.User, et: { id: string; min_notice: number }) => ({ id: et.id, minNotice: et.min_notice, ownerId: user.id, tz: user.timezone });
const teamHandle = (h: unknown) => typeof h === "string" && h.startsWith("team/") ? h.slice(5) : null;
/** Every host's accounts were checked when the team's event type was saved. */
const ALL_READY = { meet: true, teams: true };

/** Whether the owner's plan has paused this event type, and what guests see then. */
/** The plan leaves nothing of theirs open, as with no plan at all. */
const nothingLive = async (env: B.Env, user: B.User) => (await liveEventTypes(env, user))?.size === 0;
const paused = async (env: B.Env, user: B.User, et: B.EventType) => { const live = await liveEventTypes(env, user); return Boolean(live && !live.has(et.id)); };
const pausedPage = (user: B.User) => notFoundPage(say("Not taking bookings right now"), say("{name} can't take new bookings here at the moment. Try again later.", { name: user.name }), say("Not taking bookings"), user);

/** What a guest's page asks for. The answers and errors are in the page's language, which it sends along. */
const GUEST_API = /^\/api\/(slots|series|book|waitlist|form|manage|poll)(\/|$)/;
async function inGuestWords(req: Request, env: B.Env, res: Response) {
  const voice = voiceFor(req, env);
  if (res.status < 400 || voice.lang === "en" || !GUEST_API.test(new URL(req.url).pathname)) return res;
  const { error, code } = await res.json<{ error: string; code?: string }>();
  return err(res.status, inLang(voice, () => resay(error)), code);
}

/** The request with its body checked against max bytes, or null when it's bigger. Bodies are read whole later, so this runs first. */
export async function capBody(req: Request, max: number): Promise<Request | null> {
  const len = req.headers.get("content-length");
  if (len !== null) return Number(len) > max ? null : req;
  if (!req.body) return req;
  // No length given (a chunked upload): count while reading and stop once it's over.
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of req.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > max) return null;
    chunks.push(chunk);
  }
  return new Request(req, { body: new Blob(chunks) });
}

/** What a guest can reach on an owner's own web address. Everything else, sign-in, the dashboard and MCP included, isn't there. A new guest route is added here and scoped in onOwnAddress. */
const OWN_PATHS = /^\/(manage|once|waitlist|photos)\/|^\/api\/(slots|visit|series|book|waitlist|form|manage)(\/|$)|^\/(privacy|terms|embed\.js)$|^\/app\/(fonts\/|(favicon|calendar)\.svg$)/;
/** Plain words in the visitor's language, with nothing of the app or of any owner. */
const nothingHere = (req: Request, env: B.Env) => new Response(inLang(voiceFor(req, env), () => say("Page not found")), { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });

/**
 * A request on an address that isn't this server's own. Only a live address of one owner gets an answer, and only with that
 * owner's things: the handle in a link is theirs whatever was sent, and every private link is looked up first to see whose it is.
 */
async function onOwnAddress(req: Request, env: B.Env, url: URL): Promise<Response> {
  const owner = await D.ownerAt(env, url.hostname), parts = url.pathname.split("/").filter(Boolean);
  if (!owner || (req.method !== "GET" && req.method !== "POST")) return nothingHere(req, env);
  try { parts.forEach(decodeURIComponent); } catch { return nothingHere(req, env); }
  let path = url.pathname;
  if (!OWN_PATHS.test(path)) {
    if (req.method !== "GET") return nothingHere(req, env);
    // The handle is left out here, so a link that still has it moves to the short one.
    // shortcut: an event type that ended in the owner's handle, privacy or terms before needOpens refused those can't be opened here, only on this server's address.
    if (parts[0] === owner.handle) return redirect("/" + parts.slice(1).join("/") + url.search);
    if (parts.length > 1 && !(parts[0] === "form" && parts.length === 2)) return nothingHere(req, env);
    path = "/" + owner.handle + (parts.length ? path : "");
  }
  const capped = await capBody(req, 64_000);
  if (!capped) return err(413, "That request is too large");
  const body = req.method === "POST" ? ((await capped.json().catch(() => null)) as Record<string, unknown> | null) : null, q = url.searchParams;
  const sent: Record<string, unknown> = body && typeof body === "object" ? body : Object.fromEntries(q), text = (v: unknown) => (typeof v === "string" && v ? v : null);
  if (body && typeof body === "object" && "handle" in body) body.handle = owner.handle;
  if (q.has("handle")) q.set("handle", owner.handle);
  const part = (i: number) => (parts[i] ? decodeURIComponent(parts[i]) : null), api = parts[0] === "api" ? parts[1] : null;
  const manage = parts[0] === "manage" ? part(1) : api === "manage" ? part(2) : null, once = parts[0] === "once" ? part(1) : text(sent.once);
  const wait = parts[0] === "waitlist" ? parts.slice(1) : api === "waitlist" && parts.length === 4 ? parts.slice(2) : null;
  const whose = await Promise.all([
    manage && B.findByToken(env.DB, manage).then((f) => f?.user.id),
    once && B.findOnce(env.DB, once).then((f) => f?.user.id),
    wait && wait.length === 2 && viewWait(env, decodeURIComponent(wait[0]), decodeURIComponent(wait[1])).then((v) => v?.waiting?.user.id),
    // A photo's folder ends with its owner's id.
    parts[0] === "photos" && (part(1)?.endsWith(owner.id) ? owner.id : "nobody"),
  ]);
  if (whose.some((id) => id && id !== owner.id)) return nothingHere(req, env);
  const res = await route(new Request(new URL(path + (q.size ? "?" + q : ""), url.origin), { method: req.method, headers: req.headers, body: req.method === "POST" ? JSON.stringify(body) : undefined }),
    { ...env, only: owner.id, site: url.origin });
  const title = inLang(voiceFor(req, env, owner), () => resay("Confirm you're not a robot, then try again."));
  // Sign-in lives on this server's address only.
  if (res.headers.has("set-cookie")) { const h = new Headers(res.headers); h.delete("set-cookie"); return botCheckInFrame(new Response(res.body, { status: res.status, headers: h }), env, title); }
  return botCheckInFrame(res, env, title);
}

/** The bot check only works on addresses its widget lists, so on an owner's own address it runs in a small frame from this server's, which hands the answer to the page. */
async function botCheckInFrame(res: Response, env: B.Env, title: string) {
  if (!turnstileKey(env) || !res.headers.get("content-type")?.includes("text/html")) return res;
  const page = await res.text(), headers = new Headers(res.headers), home = new URL(env.APP_URL!).origin;
  if (!page.includes(BOT_CHECK_SCRIPT)) return new Response(page, { status: res.status, headers });
  headers.set("content-security-policy", (headers.get("content-security-policy") ?? "").replace(`frame-src ${TURNSTILE}`, `frame-src ${home}`).replace(`script-src ${TURNSTILE}`, "script-src"));
  const shim = `(function(){var home=${JSON.stringify(home)},all=[];
function boot(){document.querySelectorAll(".cf-turnstile").forEach(function(d,i){var f=document.createElement("iframe"),v=document.createElement("input");
f.src=home+"/botcheck?at="+encodeURIComponent(location.host)+"&i="+i;f.title=${JSON.stringify(title)};f.style.cssText="border:0;width:300px;max-width:100%;height:70px";v.type="hidden";v.name="cf-turnstile-response";d.append(f,v);all.push({d:d,f:f,v:v});});}
addEventListener("message",function(e){var x=e.data&&all[e.data.i];if(e.origin===home&&x&&e.source===x.f.contentWindow&&typeof e.data.botcheck==="string")x.v.value=e.data.botcheck;});
window.turnstile={reset:function(sel){all.forEach(function(x){if(sel&&!x.d.matches(sel))return;x.v.value="";x.f.contentWindow.postMessage({botcheck:"reset"},home);});}};
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot);else boot();})();`;
  return new Response(page.replace(BOT_CHECK_SCRIPT, `<script>${shim}</script>`), { status: res.status, headers });
}

async function route(req: Request, env: B.Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const parts = path.split("/").filter(Boolean);
  // A broken escape such as %E0%A4 names no page. Checked once here, so every route below can decode its part.
  try { parts.forEach(decodeURIComponent); } catch { return html(notFoundPage(), 404); }

  // Room for a 2 MB photo in base64 on the owner's routes; everything else, guests' included, is small.
  const capped = await capBody(req, path === "/mcp" || path === "/api/action" ? 3_500_000 : path === "/api/telemetry" ? 16_000 : 64_000);
  if (!capped) return err(413, "That request is too large");
  req = capped;

  if (path === "/mcp") {
    if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
    // A token only, never the sign-in cookie: a page on a neighbouring address could have the browser send that.
    const owner = req.headers.get("Authorization")?.startsWith("Bearer ") ? await getOwner(req, env) : null;
    if (!owner) return err(401, "Sign in required");
    return handleMcp(req, { ...env, site: await B.guestSite(env, owner.id, env.origin ?? "") }, owner);
  }

  // Owner screens
  if ((path.startsWith("/app/assets/") || path.startsWith("/app/fonts/") || ["/app/favicon.svg", "/app/calendar.svg", "/app/hero.svg"].includes(path)) && env.ASSETS) {
    const res = await env.ASSETS.fetch(req);
    // An open page can ask for a file an update has replaced. Kept, that answer would still be there after going back to the old version.
    if (res.status === 404) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
    if (!res.ok) return res;
    // Built files carry a hash of their content in the name, so they never change. Fonts, the icon and the sign-in art keep their names, so a day.
    const out = new Response(res.body, res);
    out.headers.set("Cache-Control", path.startsWith("/app/assets/") ? "public, max-age=31536000, immutable" : "public, max-age=86400");
    return out;
  }
  if (path === "/" && req.method === "GET") return redirect("/dashboard");
  if (path === "/login" && req.method === "GET") {
    const desktop = A.checkDesktop(url.searchParams.get("desktop"));
    if (!desktop && (await getOwner(req, env))) return redirect("/dashboard");
    if (!A.hosted(env)) {
      // Behind Cloudflare Access, the person is already known: sign them straight in, unless they just signed out.
      if (S.methods(env).cloudflare && req.headers.has("Cf-Access-Jwt-Assertion") && !url.searchParams.has("out") && !(await S.needsSetup(env)))
        return redirect("/auth/cloudflare" + (desktop ? "?desktop=" + desktop : ""));
      return signInPage(req, env, desktop);
    }
    // Our own page comes first, and also after signing out, so the account service doesn't sign them straight back in.
    const way = url.searchParams.get("provider");
    if (way !== "google" && way !== "email") return signInPage(req, env, desktop);
    const { to, cookie } = await A.startLogin(req, env, desktop, way);
    return redirect(to, cookie);
  }
  // Self-hosted sign-in. The page's own calls are JSON from this site only, so another site can't sign a visitor in to its account.
  if (parts[0] === "auth" && !A.hosted(env) && req.method === "POST" && ["setup", "password", "signup", "magic-link", "passkey-options", "passkey"].includes(parts[1] ?? "") && parts.length === 2) {
    if (req.headers.get("Origin") !== url.origin) return err(403, "Not allowed");
    if (!req.headers.get("content-type")?.startsWith("application/json")) return err(415, "Send JSON");
    const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, any>;
    const desktop = A.checkDesktop(body.desktop);
    const ip = await B.ipKey(env.DB, req.headers.get("cf-connecting-ip") ?? "local");
    if (parts[1] === "setup") return signedIn(req, env, await S.setUp(env, ip, body), desktop, true);
    if (parts[1] === "password") {
      if (await S.needsSetup(env)) return err(409, "This server isn't set up yet. Whoever runs it sets it up first.");
      const done = await S.passwordSignIn(req, env, ip, body.email, body.password);
      const res = await signedIn(req, env, done.userId, desktop, true);
      if (done.device) res.headers.append("Set-Cookie", done.device);
      return res;
    }
    if (parts[1] === "signup") {
      const made = await S.passwordSignUp(req, env, ip, body, desktop);
      if (made.userId) return signedIn(req, env, made.userId, desktop, true);
      return Response.json({ sent: true }, { headers: { "Set-Cookie": made.cookie! } });
    }
    if (parts[1] === "magic-link") return Response.json({ sent: true }, { headers: { "Set-Cookie": await S.sendMagicLink(req, env, ip, body.email, desktop) } });
    if (parts[1] === "passkey-options") {
      if (await B.overLimit(env.DB, "passkey:" + ip, 30)) return err(429, "Too many requests. Wait a minute and try again.");
      return Response.json(await S.passkeySignInOptions(req, env, desktop), { headers: { "Cache-Control": "no-store" } });
    }
    const done = await S.passkeySignIn(req, env, body.response);
    return signedIn(req, env, done.userId, done.desktop, true);
  }
  // A magic link opens a page with one button, so a mail scanner that follows links doesn't use it up.
  if (path === "/auth/magic" && !A.hosted(env) && req.method === "GET") {
    const t = url.searchParams.get("t") ?? "";
    return html(`<!doctype html><meta charset="utf-8"><meta name="referrer" content="same-origin"><meta name="robots" content="noindex"><title>Sign in</title>
<body style="font-family:system-ui;background:#000;color:#f2f2f2;display:grid;place-items:center;height:100vh;margin:0">
<form method="post" action="/auth/magic"><input type="hidden" name="t" value="${esc(t)}"><button style="font:inherit;padding:.6em 1.2em">Continue to ${esc(env.APP_NAME)}</button></form>`, 200, { "Cache-Control": "no-store", "Referrer-Policy": "same-origin" });
  }
  if (path === "/auth/magic" && !A.hosted(env) && req.method === "POST") {
    if (req.headers.get("Origin") !== url.origin) return err(403, "Not allowed");
    try {
      const done = await S.redeemMagicLink(req, env, String((await req.formData().catch(() => null))?.get("t") ?? ""));
      return signedIn(req, env, done.userId, done.desktop, false);
    } catch (e) {
      if (!(e instanceof B.UserError)) throw e;
      return signInPage(req, env, null, e.message, 400);
    }
  }
  if (path === "/auth/cloudflare" && !A.hosted(env) && (req.method === "GET" || req.method === "POST")) {
    let desktop: string | null = null;
    try {
      // A signed-in owner adds Access back in Settings.
      if (req.method === "GET" && url.searchParams.has("link")) {
        const owner = await A.ownerFromSession(req, env);
        if (!owner) return redirect("/login");
        if (!(await A.freshSession(req, env))) throw S.again();
        await S.cloudflareLink(req, env, owner.id);
        return hop("/dashboard#settings", new Headers());
      }
      if (req.method === "POST") {
        if (req.headers.get("Origin") !== url.origin) return err(403, "Not allowed");
        desktop = A.checkDesktop(String((await req.formData().catch(() => null))?.get("desktop") ?? ""));
      } else desktop = A.checkDesktop(url.searchParams.get("desktop"));
      if (desktop && req.method === "GET") return desktopClick(env, "/auth/cloudflare", desktop);
      return await signedIn(req, env, await S.cloudflareSignIn(req, env), desktop, false);
    } catch (e) {
      if (!(e instanceof B.UserError)) throw e;
      return signInPage(req, env, desktop, e.message, 400);
    }
  }
  if (parts[0] === "auth" && parts.length === 3 && ["google", "github", "oidc"].includes(parts[1]) && !A.hosted(env) && (req.method === "GET" || (req.method === "POST" && parts[2] === "start"))) {
    if (parts[2] === "start") {
      let desktop: string | null;
      if (req.method === "POST") {
        if (req.headers.get("Origin") !== url.origin) return err(403, "Not allowed");
        desktop = A.checkDesktop(String((await req.formData().catch(() => null))?.get("desktop") ?? ""));
      } else desktop = A.checkDesktop(url.searchParams.get("desktop"));
      // GitHub and company logins can come straight back with no screen of their own, as Access does.
      if (desktop && req.method === "GET") return desktopClick(env, path, desktop);
      if (await B.overLimit(env.DB, "oauth:" + await B.ipKey(env.DB, req.headers.get("cf-connecting-ip") ?? "local"), 30)) return err(429, "Too many requests. Wait a minute and try again.");
      if (await S.needsSetup(env)) return signInPage(req, env, desktop, "This server isn't set up yet. Whoever runs it sets it up first.", 409);
      // ?link: a signed-in owner adds this provider in Settings.
      const linkTo = url.searchParams.has("link") ? (await A.ownerFromSession(req, env))?.id : null;
      if (linkTo === undefined) return redirect("/login");
      if (linkTo && !(await A.freshSession(req, env))) return signInPage(req, env, null, S.again().message, 403);
      const { to, cookie } = await S.startOAuth(req, env, parts[1], desktop, linkTo);
      return redirect(to, cookie);
    }
    if (parts[2] === "callback") {
      try {
        const done = await S.finishOAuth(req, env, parts[1]);
        if (done.linked) return hop("/dashboard#settings", new Headers({ "Set-Cookie": A.clearLoginState(req) }));
        return await signedIn(req, env, done.userId, done.desktop, false);
      } catch (e) {
        if (!(e instanceof B.UserError)) console.error(e);
        return signInPage(req, env, (e as { desktop?: string | null }).desktop ?? null, e instanceof B.UserError ? e.message : "Sign-in didn't finish. Try again.", 400);
      }
    }
  }
  if (path === "/auth/callback" && req.method === "GET" && A.hosted(env)) {
    try {
      const done = await A.finishLogin(req, env);
      const h = new Headers({ "Set-Cookie": A.clearLoginState(req) });
      // Ask before handing the code to the app: the desktop link may have come from someone else.
      if (done.desktop) {
        h.append("Set-Cookie", await A.holdDesktop(req, env, done.user.id, done.desktop, done.from));
        return confirmDesktopPage(env.APP_NAME, h);
      }
      h.append("Set-Cookie", A.sessionCookie(req, await A.startSession(env, done.user.id, done.from), 30 * 86_400));
      return hop("/dashboard", h);
    } catch (e) {
      if (!(e instanceof B.UserError)) console.error(e);
      return signInPage(req, env, A.askedDesktop(req), e instanceof B.UserError ? e.message : "Sign-in didn't finish. Try again.", 400);
    }
  }
  // The button on the page above. The SameSite cookie only comes with a POST from this site.
  if (path === "/auth/desktop/confirm" && req.method === "POST") {
    const to = A.confirmedDesktop(req);
    const origin = req.headers.get("origin");
    if (!to || (origin && origin !== url.origin)) return signInPage(req, env, null, "That desktop sign-in has expired. Start again from the app.", 400);
    return redirect(to, A.clearDesktop(req));
  }
  if (path === "/api/desktop-version" && req.method === "GET") return Response.json(MAC_APP, { headers: { "Cache-Control": "public, max-age=300" } });
  // The desktop app swaps its one-time code and proof key for a session token.
  if (path === "/auth/desktop" && req.method === "POST") {
    const body = (await req.json().catch(() => null)) as { code?: string; verifier?: string; version?: unknown } | null;
    if (tooOld(body?.version)) return err(426, TOO_OLD);
    const token = await A.redeemDesktopCode(env, String(body?.code ?? ""), String(body?.verifier ?? ""));
    return token ? Response.json({ token }, { headers: { "Cache-Control": "no-store" } }) : err(400, "That code didn't work. Sign in again.");
  }
  // The desktop app brings back the session from its keychain into its window. Only that window (its bundled page,
  // or this server's page in it) may post here, so another site can't sign a visitor's browser into its own account.
  if (path === "/auth/resume" && req.method === "POST") {
    const from = req.headers.get("Origin");
    if (from !== url.origin && !["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"].includes(from ?? "")) return err(403, "Not allowed");
    const form = await req.formData(), token = String(form.get("token") ?? "");
    if (tooOld(form.get("version"))) return signInPage(req, env, null, TOO_OLD, 426);
    if (!(await A.sessionValid(env, token))) return redirect("/login?out");
    return hop("/dashboard", new Headers({ "Set-Cookie": A.sessionCookie(req, token) }));
  }
  if (path === "/logout" && req.method === "POST") {
    // Browsers send Origin with every form post, so another site can't sign a visitor out.
    const from = req.headers.get("Origin");
    if (from && from !== url.origin) return err(403, "Not allowed");
    await A.endSession(req, env, url.searchParams.has("all"));
    return redirect("/login?out", A.clearSession(req));
  }
  // Sessions and MCP tokens. A signed-in person only, never an MCP token, so a token can't make or keep others.
  if (path === "/api/account" && req.method === "POST") {
    if (!req.headers.get("content-type")?.startsWith("application/json")) return err(415, "Send JSON");
    const owner = await A.ownerFromSession(req, env);
    if (!owner) return err(401, "Sign in required");
    const body = (await req.json().catch(() => null)) as ({ op?: string; name?: unknown; id?: unknown; response?: unknown } & Record<string, unknown>) | null;
    if (body?.op === "list_tokens") return Response.json({ result: await A.listTokens(env, owner) });
    // A token outlives the sessions a password change ends, so a copied session that isn't fresh can't make one. Hosted
    // sessions come from the account service, which no password change here ends.
    if (body?.op === "create_token" || body?.op === "create_zapier_key") {
      if (A.hosted(env)) await A.checkAtPlatform(req, env);
      else if (!(await A.freshSession(req, env))) throw new B.UserError("Sign out and in again to make a token.", 403);
      return Response.json({ result: body.op === "create_token" ? await A.createToken(env, owner, body.name) : await A.createToken(env, owner, "Zapier", "zapier") });
    }
    if (body?.op === "revoke_token") return Response.json({ result: await A.revokeToken(env, owner, body.id) });
    if (A.hosted(env) && (body?.op === "assistants" || body?.op === "disconnect_assistant" || body?.op === "delete_account")) {
      // Platform locks the account as soon as it starts, so what would block Calvio's part is refused here.
      if (body.op === "delete_account") await mayDelete(env, owner);
      return Response.json({ result: await A.accountOp(req, env, body.op, body.client_id) });
    }
    // Sign-in methods, on a self-hosted server. The hosted version's are kept by its account service.
    if (!A.hosted(env)) {
      const ip = await B.ipKey(env.DB, req.headers.get("cf-connecting-ip") ?? "local");
      if (body?.op === "sign_in_methods") return Response.json({ result: await S.signInMethods(env, owner) });
      // A new password or one less way in ends the other sessions, so whoever had the old way is out.
      const fresh = await A.freshSession(req, env);
      if (["remove_method", "passkey_options", "add_passkey"].includes(body?.op ?? "") && !fresh) throw S.again();
      if (body?.op === "set_password" || body?.op === "remove_method") {
        const result = body.op === "set_password" ? await S.setPassword(env, ip, owner, body, fresh) : await S.removeMethod(env, owner, body.id);
        await A.endOtherSessions(req, env, owner);
        return Response.json({ result });
      }
      if (body?.op === "passkey_options") return Response.json({ result: await S.passkeyOptions(req, env, owner) });
      if (body?.op === "add_passkey") return Response.json({ result: await S.addPasskey(req, env, owner, body.response, body.name) });
      if (body?.op === "set_updates") return Response.json({ result: await T.setUpdates(env, owner.id, owner.email, body.on === true) });
      if (body?.op === "confirm_email") return Response.json({ result: { sent: true } }, { headers: { "Set-Cookie": await S.confirmEmail(req, env, ip, owner) } });
    }
    return err(400, "Say which action");
  }
  // An invite to a team, on a self-hosted server. Someone who has to sign in first comes back here from the dashboard.
  if (parts[0] === "join" && parts.length === 2 && req.method === "GET" && /^[\w-]{43}$/.test(parts[1])) {
    const [invite, me] = await Promise.all([findInvite(env, parts[1]), A.ownerFromSession(req, env)]);
    if (!invite) return html(notFoundPage("This invite doesn't work any more", "It may have been used already, or stopped. Ask for a new one.", "Invite"), 404);
    // Coming from another site, the browser holds back the session, so the page opens itself again from here.
    if (!me && req.headers.get("Sec-Fetch-Site") === "cross-site") return movePage(path, "Invite", "Opening your invite…", 0, new Headers({ "Cache-Control": "no-store" }));
    const page = html(joinPage(env.APP_NAME, invite, parts[1], me, Boolean(me && (await inTeam(env, invite.team_id, me.id)))), 200, { ...HTML_HEADERS, "Cache-Control": "no-store" });
    if (!me) page.headers.append("Set-Cookie", `${JOIN}=${parts[1]}; Path=/dashboard; HttpOnly; SameSite=Lax; Max-Age=3600${A.secure(req)}`);
    return page;
  }
  if (path === "/dashboard" && req.method === "GET") {
    const join = A.readCookie(req, JOIN);
    if (join && /^[\w-]{43}$/.test(join) && (await getOwner(req, env))) return redirect("/join/" + join, `${JOIN}=; Path=/dashboard; HttpOnly; SameSite=Lax; Max-Age=0${A.secure(req)}`);
    return (await getOwner(req, env)) ? ownerApp(req, env, { page: "dashboard", hosted: A.hosted(env), local: Boolean(env.local) }) : redirect("/login");
  }
  if ((path === "/app" || path === "/app/") && req.method === "GET") return redirect("/dashboard");
  // An open dashboard polls this to notice the server was updated, and offers a reload.
  if (path === "/api/version" && req.method === "GET") {
    const page = await appPage(req, env);
    return Response.json({ build: page?.build ?? null }, { headers: { "Cache-Control": "no-store" } });
  }
  if (parts[0] === "api" && parts[1] === "zapier" && parts[2]) return zapierApi(req, env, parts, url);
  if (path === "/api/action" && req.method === "POST") {
    // JSON only: a cross-site form can't send it, which with the SameSite cookie blocks CSRF.
    if (!req.headers.get("content-type")?.startsWith("application/json")) return err(415, "Send JSON");
    const owner = await getOwner(req, env);
    if (!owner) return err(401, "Sign in required");
    const body = (await req.json().catch(() => null)) as { tool?: string; args?: Record<string, unknown> } | null;
    if (!body?.tool) return err(400, "Say which action");
    const person = !req.headers.get("Authorization")?.startsWith("Bearer ");
    if (person && body.tool === "export_data" && A.hosted(env)) await A.checkAtPlatform(req, env);
    return Response.json({ result: await runTool({ ...env, site: await B.guestSite(env, owner.id, env.origin ?? "") }, owner, body.tool, body.args ?? {}, person) });
  }

  const service = parts[0] === "oauth" && parts.length === 3 && req.method === "GET" && Object.hasOwn(CONNECT, parts[1]) ? CONNECT[parts[1] as keyof typeof CONNECT] : undefined;
  if (service && parts[2] === "start") {
    // Connecting an account takes a signed-in person, never an agent's token.
    const owner = await A.ownerFromSession(req, env);
    if (!owner) return redirect("/login");
    if (!service.configured(env)) return redirect("/dashboard#" + service.back);
    if (service.calendar) {
      try {
        await calendarRoom(env, owner, service.calendar);
      } catch (e) {
        if (!(e instanceof B.UserError)) throw e;
        return movePage("/dashboard#" + service.back, service.title, e.message + " Taking you back…", 4, new Headers());
      }
    }
    // The owner is kept on the server against this state, so the callback never takes it from the browser.
    const state = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM connect_states WHERE expires_at < ?").bind(Date.now()),
      env.DB.prepare("INSERT INTO connect_states (state, user_id, expires_at, session_hash) VALUES (?, ?, ?, ?)").bind(state, owner.id, Date.now() + 600_000, await B.hashToken(A.readCookie(req, A.COOKIE)!)),
    ]);
    const { url: to, cookie } = service.start(env, owner, url.origin, url.protocol === "https:", state);
    return redirect(to, cookie);
  }
  if (service && parts[2] === "callback") {
    const cookie = req.headers.get("Cookie")?.match(new RegExp(`(?:^|; )${service.cookie}=([^;]+)`))?.[1];
    const state = url.searchParams.get("state") ?? "";
    let msg = `${service.name} is connected.`;
    try {
      // The state must match this browser's cookie and a connect this server started; each is used once.
      if (!cookie || decodeURIComponent(cookie) !== state) throw new Error("state mismatch");
      const started = await env.DB.prepare("DELETE FROM connect_states WHERE state = ? RETURNING user_id, expires_at, session_hash").bind(state).first<{ user_id: string; expires_at: number; session_hash: string | null }>();
      if (!started || started.expires_at < Date.now()) throw new Error("state unknown or expired");
      // The session cookie is Strict, so it isn't sent on the way back. The session that started this has to be signed in still.
      if (!(await env.DB.prepare("SELECT 1 FROM sessions WHERE id_hash = ? AND user_id = ? AND expires_at > ?").bind(started.session_hash, started.user_id, Date.now()).first())) throw new B.UserError("You were signed out. Sign in and connect again.");
      // Checked again: another calendar may have been connected since this one was started.
      let room: B.Room | undefined;
      if (service.calendar) {
        const owner = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(started.user_id).first<B.User>();
        if (!owner) throw new Error("owner is gone");
        room = await calendarRoom(env, owner, service.calendar);
      }
      if (!(await service.finish(env, url, started.user_id, room))) msg = `${service.name} was not connected.`;
    } catch (e) {
      if (!(e instanceof B.UserError)) console.error(e);
      msg = e instanceof B.UserError ? e.message : `${service.name} could not be connected. Try again.`;
    }
    return movePage("/dashboard#" + service.back, service.title, msg + " Taking you back…", 1,
      new Headers({ "Set-Cookie": `${service.cookie}=; Path=/oauth; HttpOnly; SameSite=Lax; Max-Age=0` }));
  }

  // Install reports from other self-hosted servers, only where this server is set to take them.
  if (path === "/api/telemetry" && req.method === "POST" && env.TELEMETRY_RECEIVE === "on") {
    // Limited mainly per install id: every Workers-hosted server reaches here from the same Cloudflare address.
    return Response.json(await T.receive(env, await req.json().catch(() => null), req.headers.get("CF-Connecting-IP") ?? ""));
  }

  // The bot check for a page on an owner's own web address, in a frame only that address may show.
  if (path === "/botcheck" && req.method === "GET") {
    const at = url.searchParams.get("at") ?? "", key = turnstileKey(env), i = Math.floor(Number(url.searchParams.get("i"))) || 0;
    if (!key || !B.ownAddresses(env) || !(await D.ownerAt(env, at))) return err(404, "Not found");
    const to = JSON.stringify("https://" + at.toLowerCase());
    return new Response(`<!doctype html><meta charset="utf-8"><title>Robot check</title><style>:root{color-scheme:light dark}html,body{margin:0;background:transparent}</style><div id="w"></div><script>
var id;function go(){id=turnstile.render("#w",{sitekey:${JSON.stringify(key)},callback:function(t){parent.postMessage({botcheck:t,i:${i}},${to})},"expired-callback":function(){parent.postMessage({botcheck:"",i:${i}},${to})}})}
addEventListener("message",function(e){if(e.origin===${to}&&e.data&&e.data.botcheck==="reset"&&window.turnstile)turnstile.reset(id)});</script>
<script src="${TURNSTILE}/turnstile/v0/api.js?render=explicit&onload=go" async defer></script>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex",
      "content-security-policy": `default-src 'none'; script-src ${TURNSTILE} 'unsafe-inline'; frame-src ${TURNSTILE}; style-src 'unsafe-inline'; frame-ancestors https://${at.toLowerCase()}` } });
  }

  // Twilio's delivery reports and guests' replies, each signed with the owner's own token.
  if (parts[0] === "sms" && parts[1] === "events" && parts.length === 3 && req.method === "POST") return X.receive(env, req, parts[2]);

  if (path === "/privacy" && req.method === "GET") return html(privacyPage(env));
  if (path === "/terms" && req.method === "GET") return html(termsPage(env));

  /** Makes something in this guest's language. saved: what their booking has. */
  const theirs = <T>(user: B.User | null, make: () => T, saved?: string | null) => {
    // On an owner's own web address, nothing of another owner's is ever made.
    if (env.only && user && user.id !== env.only) throw new B.UserError("Not found", 404);
    return inLang(voiceFor(req, env, user, saved), make);
  }, lang = voiceFor(req, env).lang;
  // Someone opening a link gets a page; only a page's own requests get JSON.
  const slowDown = () => parts[0] === "api" ? err(429, "Too many requests. Wait a minute and try again.") : html(theirs(null, () => notFoundPage(say("Too many requests. Wait a minute and try again."), "", say("Too many requests. Wait a minute and try again."))), 429, { "Cache-Control": "no-store" });

  // Public booking. Rate-limited per address: each slots call asks the owner's calendars, and each booking sends emails.
  const ip = await B.ipKey(env.DB, req.headers.get("cf-connecting-ip") ?? "local");
  if (path === "/api/slots" && req.method === "GET") {
    const q = url.searchParams;
    // The limit check and the lookup don't wait for each other.
    const [over, found] = await Promise.all([
      B.overLimit(env.DB, "slots:" + ip, 60),
      q.has("once") ? B.findOnce(env.DB, q.get("once")!) : teamHandle(q.get("handle")) ? E.findTeamEvent(env, teamHandle(q.get("handle"))!, q.get("slug") ?? "").catch((e) => e as Error) : B.findPublic(env.DB, q.get("handle") ?? "", q.get("slug") ?? "").catch((e) => e as Error),
    ]);
    if (over) return err(429, "Too many requests. Wait a minute and try again.");
    if (found instanceof Error) throw found;
    if (!found) return err(404, "No such link");
    if ("link" in found && found.link.used_at) return err(410, "This link has already been used");
    if ("team" in found) {
      const [slots] = await Promise.all([E.teamSlots(env, found, q.get("from") ? Date.parse(q.get("from")!) : Date.now(), Number(q.get("days") ?? 7)), needLive(env, found.team.owner, found.et.id, true)]);
      return Response.json({ slots, places: {}, timezone: found.team.owner.timezone });
    }
    const { user } = found, et = picked(found.et, { minutes: q.get("minutes") });
    const from = q.get("from") ? Date.parse(q.get("from")!) : Date.now();
    const [open] = await Promise.all([
      B.openSlots(env.DB, ownerCalendar(env), user, et, from, Number(q.get("days") ?? 7)),
      needLive(env, user, et.id, true),
    ]);
    return Response.json({ ...open, timezone: user.timezone });
  }

  // Every date of a run before it's booked, with what's taken. Each asks the owner's calendars for months, so fewer are allowed than for a day's times.
  if (path === "/api/series" && req.method === "GET") {
    if (await B.overLimit(env.DB, "series:" + ip, 20)) return err(429, "Too many requests. Wait a minute and try again.");
    const q = url.searchParams, { user, et, rules } = await runFor(env, q.get("handle") ?? "", q.get("slug") ?? "", { minutes: q.get("minutes") });
    return Response.json({ dates: await planRun(env, user, et, { start: Number(q.get("start")), every: Number(q.get("every")), count: Number(q.get("count")) }, rules) });
  }

  // The booking page says it was seen, or that a time was picked. It's counted after the answer has gone, so it never slows or breaks a page.
  if (path === "/api/visit" && req.method === "POST") {
    // JSON only, so another site can't have its own visitors send this.
    if (!req.headers.get("content-type")?.startsWith("application/json")) return err(415, "Send JSON");
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (body && typeof body === "object") later(env, async () => {
      const slug = String(body.slug ?? ""), team = teamHandle(body.handle);
      // A link that isn't there is nobody's fault to fix, and anyone can ask for one, so it isn't logged.
      const found = await (team ? E.findTeamEvent(env, team, slug).then((f) => ({ user: f.team.owner, et: f.et })) : B.findPublic(env.DB, String(body.handle ?? ""), slug))
        .catch((e) => { if (e instanceof B.UserError && e.status === 404) return null; throw e; });
      if (found) await countStep(env, req, ip, linkOf(found.user, found.et), body);
    });
    return new Response(null, { status: 204 });
  }

  if (path === "/api/book" && req.method === "POST") {
    if (await B.overLimit(env.DB, "book:" + ip, 10)) return err(429, "Too many requests. Wait a minute and try again.");
    const body = (await req.json().catch(() => null)) as any;
    if (!body || typeof body !== "object" || [body.handle ?? "", body.slug ?? ""].some((v) => typeof v !== "string")) return err(400, "Send JSON, with handle and slug as text");
    if (turnstileKey(env) && !(await passedTurnstile(env, body.turnstile, req.headers.get("cf-connecting-ip")))) return err(403, "Confirm you're not a robot, then try again.");
    // After the robot check, so only real tries count. Counted against what's really booked: a team's page, else the owner.
    // A one-use link needs no limit of its own, but only when it's the link that gets booked.
    const byTeam = teamHandle(body.handle);
    const tried = async (who: string) => { if (await B.overLimit(env.DB, `day:${who}:${ip}`, B.VISITOR_TRIES_PER_DAY, 1440)) throw new B.UserError("You've tried to book many times today. Try again tomorrow.", 429); };
    if (byTeam) await tried(String(body.handle).toLowerCase());
    body.guest_lang = lang;
    // Anything but a list is refused with the booking, before a made-up length can lower the count.
    if (Array.isArray(body.guests) && body.guests.length) {
      if (!colleaguesOn(env)) return err(400, "Adding guests isn't open yet");
      if (await B.overLimit(env.DB, "adds:" + ip, 30, 1440, body.guests.length)) return err(429, "Too many requests. Wait a minute and try again.");
    }
    X.checkAsk(body);
    if (body.repeat && !body.once && !teamHandle(body.handle)) {
      const { user, et, rules } = await runFor(env, body.handle ?? "", String(body.slug ?? ""), body);
      await tried(user.id);
      const [room, from] = await Promise.all([needRoom(env, user, "bookings_per_month", { guest: true }), responseFor(env, user, et.id, body.form_response)]);
      const run = await bookRun(env, user, et, body, rules, true, { room, from }), first = run.bookings[0];
      // Each meeting counts, once they're booked: a time taken meanwhile costs one try, not the whole run.
      await B.overLimit(env.DB, `day:${user.id}:${ip}`, Infinity, 1440, run.bookings.length - 1);
      await Promise.all([X.keepYes(env, user, et, run.bookings.map((b) => b.id), body, lang), ...run.bookings.map((b) => B.keepUtm(env, b.id, body.utm))]);
      if (body.seen) later(env, () => countBooked(env, req, linkOf(user, et), body.seen));
      const list = await finishRun(env, run.id), invited = emailOn(env) || list.some(calendarInvites), b = list.find((x) => x.id === first.id);
      return Response.json({ id: first.id, ...(body.guests?.length ? { guests: await addedTo(env.DB, first.id) } : {}), starts: run.bookings.map((x) => x.start), start: first.start, end: first.end, invited, ...afterBooked(et, first.start, invited),
        // Each meeting has its own link unless they all happen at the same one.
        where: b && theirs(user, () => guestDetail(b.location ?? null, user.name)), card: b && theirs(user, () => card(b, user)), link: b && list.every((x) => x.meet_url === b.meet_url) ? b.meet_url ?? null : null, manage_url: url.origin + "/manage/" + await manageToken(linkKey(env)!, first.id) }, { status: 201 });
    }
    const team = teamHandle(body.handle) ? await E.findTeamEvent(env, teamHandle(body.handle)!, String(body.slug ?? "")) : null, got = team && await E.bookTeam(env, team, body, true);
    const { user, et, b }: { user: B.User; et: B.EventType; b: Awaited<ReturnType<typeof B.book>> } = got ? { user: got.host, et: team!.et, b: got.b } : body.once
      ? await B.bookOnce(env.DB, ownerCalendar(env), String(body.once), body, linkKey(env), (owner, et) => guestRoom(env, owner, et), true, (owner, et) => livePlaces(env, owner, et))
      : await B.findPublic(env.DB, body.handle ?? "", body.slug ?? "").then(async ({ user, et }) => {
        // By owner, not by the address typed: an old one still works, and would count apart.
        // The plan and the form's answers are read beside the count, and the count's refusal still comes first.
        const reads = Promise.all([guestRoom(env, user, et), responseFor(env, user, et.id, body.form_response)]);
        const [counted] = await Promise.allSettled([tried(user.id), reads]);
        if (counted.status === "rejected") throw counted.reason;
        const [room, from] = await reads;
        const one = picked(await livePlaces(env, user, et), body);
        return { user, et: one, b: await B.book(env.DB, ownerCalendar(env), user, one, body, linkKey(env), true, room, from) };
      });
    await Promise.all([X.keepYes(env, user, et, [b.id], body, lang), B.keepUtm(env, b.id, body.utm)]);
    if (body.seen && !body.once) later(env, () => countBooked(env, req, linkOf(team ? team.team.owner : user, et), body.seen));
    await notify(env, b.status === "pending" ? "requested" : "booked", b.id, { origin: env.origin });
    const invited = emailOn(env) || calendarInvites(b);
    return Response.json({ id: b.id, ...(body.guests?.length ? { guests: await addedTo(env.DB, b.id) } : {}), pending: b.status === "pending", start: b.start_utc, end: b.end_utc, invited, ...(team ? { host: theirs(user, () => B.nameList([user, ...(got!.mates)].map((u) => u.name))) } : {}),
      ...(b.status === "confirmed" ? afterBooked(et, b.start_utc, invited) : {}),
      // A request shows no place or link until the owner approves it.
      card: theirs(user, () => b.status === "pending" ? { ...card(b, user), place: locationLabel(b.location ?? null, user.name), zone: b.location?.kind === "in_person" ? user.timezone : undefined } : card(b, user)),
      ...(b.status === "confirmed" && !invited ? { add: theirs(user, () => addLinks(b, et, user, env.APP_NAME, url.origin)) } : {}),
      where: b.status === "pending" ? null : theirs(user, () => guestDetail(b.location ?? null, user.name)), link: b.status === "pending" ? null : b.meet_url ?? null, manage_url: url.origin + "/manage/" + b.manage_token }, { status: 201 });
  }

  // A guest who found no time asks to hear when one opens up. The same checks as booking.
  if (path === "/api/waitlist" && req.method === "POST") {
    if (await B.overLimit(env.DB, "book:" + ip, 10)) return err(429, "Too many requests. Wait a minute and try again.");
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return err(400, "Send JSON");
    if (turnstileKey(env) && !(await passedTurnstile(env, body.turnstile, req.headers.get("cf-connecting-ip")))) return err(403, "Confirm you're not a robot, then try again.");
    const { user, et } = await B.findPublic(env.DB, String(body.handle ?? ""), String(body.slug ?? ""));
    // The list holds a limited number of people, so one visitor can't fill it.
    if (await B.overLimit(env.DB, `wait:${user.id}:${ip}`, B.VISITOR_TRIES_PER_DAY, 1440)) return err(429, "You've joined many times today. Try again tomorrow.");
    await joinWaitlist(env, user, et, { ...body, guest_lang: lang }, env.origin ?? url.origin);
    return Response.json({ waiting: true });
  }
  // Leaving takes a click on the page, as mail scanners open links too.
  if ((parts[0] === "waitlist" && parts.length === 3 && req.method === "GET") || (path.startsWith("/api/waitlist/") && parts.length === 4 && req.method === "POST")) {
    if (await B.overLimit(env.DB, "manage:" + ip, 30)) return slowDown();
    const [id, token] = parts.slice(-2).map(decodeURIComponent), noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
    if (req.method === "POST") { await leaveWaitlist(env, id, token); return Response.json({ waiting: false }, { headers: noStore }); }
    const v = await viewWait(env, id, token);
    return !v ? html(theirs(null, () => notFoundPage()), 404, noStore) : !v.waiting ? html(theirs(null, () => notFoundPage(say("You're off the waitlist"), say("You won't get any more emails about it."), say("Off the waitlist"))), 200, noStore)
      : html(theirs(v.waiting.user, () => leavePage(v.waiting!.user, v.waiting!.et, id, token), v.lang), 200, { ...HTML_HEADERS, ...noStore });
  }

  // A visitor's answers to a routing form. The same checks as booking, plus a box people can't see, which only scripts fill in.
  if (path === "/api/form" && req.method === "POST") {
    if (await B.overLimit(env.DB, "form:" + ip, 10)) return err(429, "Too many requests. Wait a minute and try again.");
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return err(400, "Send JSON");
    if (body.leave_empty) return Response.json({ message: theirs(null, () => say("Thanks for your answers.")) });
    if (turnstileKey(env) && !(await passedTurnstile(env, body.turnstile, req.headers.get("cf-connecting-ip")))) return err(403, "Confirm you're not a robot, then try again.");
    const done = await submitForm(env, String(body.handle ?? ""), String(body.slug ?? ""), body.answers);
    return Response.json("message" in done ? { message: theirs(null, () => resay(done.message)) } : done, { headers: { "Cache-Control": "no-store" } });
  }

  // A guest managing their booking through its private link. Rate-limited per address, since the token is the only key.
  if ((parts[0] === "manage" && parts.length >= 2) || (path.startsWith("/api/manage/") && parts.length === 4)) {
    if (await B.overLimit(env.DB, "manage:" + ip, 30)) return slowDown();
    const api = parts[0] === "api";
    const token = decodeURIComponent(parts[api ? 2 : 1]);
    const action = parts[api ? 3 : 2] ?? "";
    const found = await B.findByToken(env.DB, token);
    if (!found) return api ? err(404, "This link doesn't match a booking") : html(theirs(null, () => notFoundPage()), 404);
    const { b, et, user } = found, voice = voiceFor(req, env, user, b.guest_lang), host = { ...user, name: inLang(voice, () => B.nameList(found.names)) };
    const open = (b.status === "confirmed" || b.status === "pending") && b.end_utc > Date.now();
    const cal = ownerCalendar(env);
    const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
    if (!api && req.method === "GET" && action === "") {
      const [guests, run, rest] = await Promise.all([addedTo(env.DB, b.id), runOf(env, b), open && b.series_id ? restOf(env, b.series_id, b.id, "guest") : null]);
      return html(inLang(voice, () => managePage(host, et, { ...b, guests }, token, guestDetail(b.location ?? null, host.name) ?? (b.meet_url ? "Google Meet" : null), emailOn(env), run, rest)), 200, noStore);
    }
    if (!api && req.method === "GET" && action === "reschedule") {
      if (!open || changesClosed(b) || movesUsed(b) || b.status === "pending" || et.seats > 1 || et.requires_approval) return redirect("/manage/" + encodeURIComponent(token));
      const hosts = et.mode === "round_robin" ? await E.takers(env, user, b.id) : null;
      // The place they booked, which needn't be the type's first.
      return html(inLang(voice, () => bookingPage(host, et, url.origin, locationLabel(b.location ?? null, host.name) ?? (b.meet_url ? "Google Meet" : null), { token, start: b.start_utc, inPerson: b.location?.kind === "in_person", online: card(b, host).online, place: card(b, host).place }, null, emailOn(env) || calendarInvites(b), null, null, hosts && E.whoHosts({ et, hosts }))), 200, noStore);
    }
    if (api && !open) return err(409, { cancelled: "This booking was already cancelled", declined: "This request was declined" }[b.status] ?? "This meeting has already happened");
    // Saying you're coming still works.
    if (api && action !== "confirm" && changesClosed(b)) return err(409, inLang(voice, () => resay(closedWords(b, user, et))));
    if (api && (action === "slots" || action === "reschedule") && movesUsed(b)) return err(409, inLang(voice, () => resay(movesWords(user))));
    if (api && b.status === "pending" && action !== "cancel") return err(409, `Wait for ${user.name} to confirm before moving it`);
    if (api && action === "reschedule" && et.requires_approval) return err(409, `${user.name} approves each time. Cancel this booking, then ask for another time.`);
    // They changed the language on the page, so what they get from here on is in it too.
    const reads = api && req.method === "POST" && !user.guest_lang ? fromHeader(req.headers.get("accept-language"), langsOn(env)) : null;
    if (reads && reads !== (b.guest_lang ?? "en")) await env.DB.prepare("UPDATE bookings SET guest_lang = ? WHERE id = ?").bind(reads, b.id).run();
    if (api && action === "slots" && req.method === "GET") {
      const from = url.searchParams.get("from") ? Date.parse(url.searchParams.get("from")!) : Date.now();
      const slots = await E.moveSlots(env, user, b, et, found.mates, from, Number(url.searchParams.get("days") ?? 7));
      // The booking's own time can't be picked as the new one.
      return Response.json({ slots: slots.filter((s) => s !== b.start_utc), timezone: user.timezone });
    }
    if (api && action === "reschedule" && req.method === "POST") {
      const body = (await req.json().catch(() => null)) as { start?: string | number; timezone?: unknown } | null;
      const { moved, from } = await E.moveBooking(env, user, b.id, body?.start ?? "", "guest", body?.timezone);
      await notify(env, "moved", b.id, { by: "guest", origin: env.origin, from });
      return Response.json(moved);
    }
    // Only this POST confirms: mail scanners open links, so opening the page changes nothing.
    if (api && action === "confirm" && req.method === "POST") {
      const body = (await req.json().catch(() => null)) as { start?: unknown } | null;
      return Response.json(await B.markComing(env.DB, b.id, user.id, Number(body?.start) || 0));
    }
    if (api && action === "cancel" && req.method === "POST") {
      const body = (await req.json().catch(() => null)) as { reason?: string; rest?: boolean } | null;
      if (body?.rest === true && b.series_id) return Response.json({ id: b.id, status: "cancelled", ...await cancelRun(env, user, b.series_id, b.id, "guest", body.reason) });
      const done = await B.cancelBooking(env.DB, cal, user, b.id, "guest", body?.reason);
      await notify(env, "cancelled", b.id, { by: "guest", reason: String(body?.reason ?? "").trim() || null, origin: env.origin });
      return Response.json(done);
    }
    return api ? err(404, "Not found") : html(theirs(null, () => notFoundPage()), 404);
  }

  if (parts[0] === "once" && parts.length === 2 && req.method === "GET") {
    const found = await B.findOnce(env.DB, decodeURIComponent(parts[1]));
    const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
    if (!found) return html(theirs(null, () => notFoundPage()), 404, noStore);
    if (found.link.used_at) return html(theirs(found.user, () => notFoundPage(say("This link has been used"), say("It was for one booking. Ask {name} for a new link if you need another time.", { name: found.user.name }), say("Link used"), found.user)), 410, noStore);
    if (await paused(env, found.user, found.et)) return html(theirs(found.user, () => pausedPage(found.user)), 404, noStore);
    const [ready, texts, et] = await Promise.all([readyPlaces(env, found.user), X.offered(env, found.user, found.et), livePlaces(env, found.user, found.et)]);
    const seen = et.seats > 1 && await guestsSee(env, found.user, et);
    return html(theirs(found.user, () => bookingPage(found.user, { ...withAdding(env, et), guests_seen: seen }, url.origin, shownLocation(et, found.user, ready), null, found.link.token, emailOn(env), turnstileKey(env), null, null, null, false, texts)), 200, { ...noStore, ...withTurnstile(HTML_HEADERS, Boolean(turnstileKey(env))) });
  }

  // A poll about times, and /poll/<token>/<private part> to change one answer.
  if (parts[0] === "poll" && (parts.length === 2 || parts.length === 3) && req.method === "GET") {
    if (await B.overLimit(env.DB, "poll:" + ip, 60)) return slowDown();
    const edit = parts.length === 3 ? decodeURIComponent(parts[2]) : undefined;
    const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
    const v = await viewPoll(env, decodeURIComponent(parts[1]), edit);
    if (!v) return html(theirs(null, () => notFoundPage()), 404, noStore);
    return html(theirs(v.user, () => pollPage(v, edit ?? null, turnstileKey(env), emailOn(env))), 200, { ...withTurnstile(HTML_HEADERS, Boolean(turnstileKey(env))), ...noStore });
  }
  if (path.startsWith("/api/poll/") && parts.length === 3 && req.method === "POST") {
    if (await B.overLimit(env.DB, "vote:" + ip, 10)) return err(429, "Too many requests. Wait a minute and try again.");
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return err(400, "Send JSON");
    if (turnstileKey(env) && !(await passedTurnstile(env, body.turnstile, req.headers.get("cf-connecting-ip")))) return err(403, "Confirm you're not a robot, then try again.");
    const token = decodeURIComponent(parts[2]);
    // A poll has few places, so one visitor can't take them all in a day.
    if (await B.overLimit(env.DB, `day:poll:${token}:${ip}`, B.VISITOR_TRIES_PER_DAY, 1440)) return err(429, "You've joined many times today. Try again tomorrow.");
    const done = await vote(env, token, { ...body, guest_lang: lang });
    return Response.json({ edit: done.edit }, { status: done.changed ? 200 : 201, headers: { "Cache-Control": "no-store" } });
  }

  // Delivery results from the email provider, signed with a shared secret.
  if (path === "/email/events" && req.method === "POST" && env.RESEND_WEBHOOK_SECRET) {
    const body = await readText(req, 64 * 1024);
    return new Response(null, { status: body === null ? 413 : await deliveryEvent(env, req.headers, body) });
  }

  if (path === "/embed.js" && req.method === "GET") {
    return new Response(EMBED_JS, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" } });
  }

  if (parts[0] === "photos" && parts.length === 3 && req.method === "GET") {
    const obj = await env.PHOTOS?.get(parts[1] + "/" + parts[2]);
    if (!obj) return err(404, "Not found");
    const headers = new Headers({ "X-Content-Type-Options": "nosniff" });
    obj.writeHttpMetadata(headers);
    return new Response(obj.body, { headers });
  }

  // A team's page, and one of its shared links.
  if (parts[0] === "team" && (parts.length === 2 || parts.length === 3) && req.method === "GET") {
    const handle = decodeURIComponent(parts[1]), t = await E.findTeam(env, handle);
    if (!t) return html(theirs(null, () => notFoundPage()), 404);
    const face = E.asHost(t);
    if (parts.length === 2) { const types = await E.openTypes(env, t); if (!types.length && await nothingLive(env, t.owner)) return guestPage(theirs(face, () => pausedPage(face)), url, false, 404); return guestPage(theirs(face, () => profilePage(face, types.map((et) => ({ ...et, where: shownLocation(et, face, ALL_READY) })), url.origin)), url); }
    const found = await E.findTeamEvent(env, handle, decodeURIComponent(parts[2])).catch((e) => {
      if (e instanceof B.UserError) return null;
      throw e;
    });
    if (!found) return html(theirs(null, () => notFoundPage()), 404);
    if (await paused(env, t.owner, found.et)) return guestPage(theirs(face, () => pausedPage(face)), url, false, 404);
    return guestPage(theirs(face, () => bookingPage(face, withAdding(env, found.et), url.origin, shownLocation(found.et, face, ALL_READY), null, null, emailOn(env), turnstileKey(env), null, E.whoHosts(found))), url, Boolean(turnstileKey(env)));
  }

  if (parts.length === 1 && req.method === "GET") {
    const handle = decodeURIComponent(parts[0]);
    const user = await userByHandle(env.DB, handle);
    if (!user) return html(theirs(null, () => notFoundPage()), 404);
    if (user.handle !== handle) return new Response(null, { status: 301, headers: { Location: "/" + user.handle + url.search } });
    const [ready, live] = await Promise.all([readyPlaces(env, user), liveEventTypes(env, user)]);
    const all = await B.listEventTypes(env.DB, user), events = all.filter((et) => !et.hidden && (!live || live.has(et.id)));
    if (all.length && live?.size === 0) return guestPage(theirs(user, () => pausedPage(user)), url, false, 404);
    return guestPage(theirs(user, () => profilePage(user, events.map((et) => ({ ...et, where: shownLocation(et, user, ready) })), url.origin)), url);
  }

  if (parts.length === 2 && req.method === "GET") {
    const handle = decodeURIComponent(parts[0]);
    const found = await B.findPublic(env.DB, handle, decodeURIComponent(parts[1])).catch((e) => {
      if (e instanceof B.UserError) return null;
      throw e;
    });
    if (!found) return html(theirs(null, () => notFoundPage()), 404);
    const { user, et } = found;
    // An old handle: send people to the current link for good.
    if (user.handle !== handle) return new Response(null, { status: 301, headers: { Location: "/" + user.handle + "/" + parts[1] + url.search } });
    // Asked beside the plan check, and only looked at once that has let the page through, so a failed read can't hide a paused page.
    const reads = Promise.all([url.searchParams.has("r") ? responseFor(env, user, et.id, url.searchParams.get("r")) : null, readyPlaces(env, user), X.offered(env, user, et), livePlaces(env, user, et)]);
    const [off] = await Promise.all([paused(env, user, et), reads.catch(() => {})]);
    if (off) return guestPage(theirs(user, () => pausedPage(user)), url, false, 404);
    const [from, ready, texts, live] = await reads;
    const seen = live.seats > 1 && await guestsSee(env, user, live);
    const page = guestPage(theirs(user, () => bookingPage(user, { ...withAdding(env, live), guests_seen: seen }, url.origin, shownLocation(live, user, ready), null, null, emailOn(env), turnstileKey(env), from && prefill(from, et.questions), null, offers(env, et), takesWaiting(env, et), texts)), url, Boolean(turnstileKey(env)));
    // It holds the visitor's own answers, so no copy is kept and no other site is told its address.
    if (from) { page.headers.set("Cache-Control", "no-store"); page.headers.set("Referrer-Policy", "no-referrer"); }
    return page;
  }

  if (parts.length === 3 && parts[1] === "form" && req.method === "GET") {
    const handle = decodeURIComponent(parts[0]), found = await findForm(env, handle, decodeURIComponent(parts[2])), site = turnstileKey(env);
    if (!found) return html(theirs(null, () => notFoundPage()), 404);
    const { user, form } = found;
    if (user.handle !== handle) return new Response(null, { status: 301, headers: { Location: `/${user.handle}/form/${parts[2]}${url.search}` } });
    if (!form.active) return guestPage(theirs(user, () => notFoundPage(say("This form is closed"), say("Ask {name} how to book a time.", { name: user.name }), say("Form closed"), user)), url, false, 404);
    return guestPage(theirs(user, () => formPage(user, form, url.origin, site)), url, Boolean(site));
  }

  // A person who opened a wrong address gets a page; programs keep the JSON.
  if (req.method === "GET" && parts[0] !== "api" && req.headers.get("accept")?.includes("text/html")) return html(theirs(null, () => notFoundPage()), 404);
  return err(404, "Not found");
}

/** What every answer carries. A page that sets its own referrer rule keeps it. Only our own host says to stay on https:
 * an owner's address is theirs to decide for. */
function hardened(req: Request, env: B.Env, res: Response) {
  const out = new Response(res.body, res), url = new URL(req.url);
  out.headers.set("X-Content-Type-Options", "nosniff");
  if (!out.headers.has("Referrer-Policy")) out.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  if (url.protocol === "https:" && URL.canParse(env.APP_URL ?? "") && url.host === new URL(env.APP_URL!).host) out.headers.set("Strict-Transport-Security", "max-age=31536000");
  return out;
}

export default {
  async fetch(req: Request, env: B.Env, ctx: ExecutionContext): Promise<Response> {
    try {
      const url = new URL(req.url), per = { ...env, origin: new URL(URL.canParse(env.APP_URL ?? "") ? env.APP_URL! : req.url).origin, waitUntil: (p: Promise<unknown>) => ctx.waitUntil(p), local: S.isLocal(env, req.url) };
      // With owners' own web addresses on, any address but this server's is one of theirs or nothing.
      const own = B.ownAddresses(env) && url.host !== new URL(env.APP_URL!).host;
      return hardened(req, env, await inGuestWords(req, env, own ? await onOwnAddress(req, per, url) : await route(req, per)));
    } catch (e) {
      if (!(e instanceof B.UserError)) console.error(e);
      return hardened(req, env, await inGuestWords(req, env, e instanceof B.UserError ? err(e.status, e.message, e.code) : err(500, "Something went wrong")));
    }
  },
  // Every few minutes: send what's waiting, retries included, then decline requests nobody answered, queue due reminders and send those.
  async scheduled(event: ScheduledController, env: B.Env, ctx: ExecutionContext) {
    // The every-minute run has its own share of database queries. It only queues and sends.
    // shortcut: about 500 reminders in 5 minutes, 50 a minute with the EMAIL binding; past that, move to Cloudflare Queues.
    if (event.cron === "* * * * *") return ctx.waitUntil((async () => {
      await queueReminders(env);
      const until = Date.now() + 50_000;
      // With the EMAIL binding a send is one of the run's 1,000 calls to Cloudflare, and a mail that can't be marked sent goes
      // twice. So it sends one batch a run. Resend is stopped earlier, by the limit on calls out.
      while (await flush(env, undefined, 50, offerStands) === 50 && !env.EMAIL && Date.now() < until);
    })().catch((e) => console.error("reminder job failed", e)));
    ctx.waitUntil((async () => {
      // Each step stands alone: one that fails is logged, the rest still run, and the next run tries it again.
      const each = async (steps: [string, () => unknown][]) => {
        for (const [name, step] of steps) try { await step(); } catch (e) { console.error("background step failed", name, e); }
      };
      // Keep sending while full batches go out, for a few minutes, so a busy hour doesn't wait for later runs.
      const drain = (batch: () => Promise<number>) => async () => { while (await batch() === 50 && Date.now() < until); };
      const email = () => flush(env, undefined, 50, offerStands), webhooks = () => flushHooks(env, 50);
      // Calendar retries go before any sending: a run only gets so many calls out, and waiting mail would use them all.
      await each([["visitor addresses", () => B.forgetAddresses(env.DB)], ["old visits", () => pruneVisits(env.DB)],
        ["calendar retries", () => B.retryCalendar(env.DB, ownerCalendar(env), Date.now(), (...a) => notify(env, ...a))],
        ["zoom links", () => linkZoomMeetings(env.DB, ownerCalendar(env))]]);
      // Counted from here, so slow calendars don't take the time the rest of the run has.
      const until = Date.now() + 4 * 60_000;
      // One batch first, so a run that stops early in the work below has already sent what was waiting longest.
      await each([["email", email], ["webhooks", webhooks]]);
      await each([
        ["expired requests", async () => { for (const id of await B.expireRequests(env.DB)) await notify(env, "declined", id, { by: "owner", reason: B.EXPIRED }); }],
        ["domains", () => D.checkDue(env)],
        ["repeating bookings", () => finishRuns(env)],
        ["missed emails", () => queueMissed(env)],
        ["reminders", () => queueReminders(env)],
        ["workflows", () => queueWorkflows(env, until)],
        ["texts", () => X.sendDue(env)],
        ["unconfirmed", () => releaseUnconfirmed(env)],
        ["waitlist", () => offerTimes(env, until)],
      ]);
      // The rest of what's waiting, now that the work above has had its share. No second batch with the EMAIL binding, as above.
      await each([["email", env.EMAIL ? () => {} : drain(email)], ["webhooks", drain(webhooks)]]);
      await each([
        ["old webhooks", () => pruneHooks(env.DB)],
        ["polls", () => tidyPolls(env.DB)],
        ["forms", () => tidyForms(env)],
        ["invites", () => tidyInvites(env)],
        ["teams", () => E.checkTeams(env)],
        ["team log", () => tidyTeamLog(env)],
        ["team guests", () => tidyTeamGuests(env)],
        // Last, so a backlog never keeps anything else waiting. Running out of calls ends it.
        ["more calendar retries", async () => { while (Date.now() < until && await B.retryCalendar(env.DB, ownerCalendar(env), Date.now(), (...a) => notify(env, ...a))); }],
      ]);
    })().catch((e) => console.error("email job failed", e)));
    ctx.waitUntil(T.report(env).catch((e) => console.error("install report failed", e)));
  },
} satisfies ExportedHandler<B.Env>;
