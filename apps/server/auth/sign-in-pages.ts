// The sign-in, dashboard and connect pages.
import * as B from "../bookings/booking.ts";
import * as A from "./auth.ts";
import * as S from "./signin.ts";
import * as T from "../telemetry/telemetry.ts";
import { HTML_HEADERS, esc } from "../pages/theme.ts";
import { STATE_COOKIE, finishConnect, googleConfigured, startConnect } from "../calendar/google.ts";
import { type Kind } from "../calendar/connections.ts";
import { OUTLOOK_STATE, finishOutlook, outlookConfigured, startOutlook } from "../calendar/outlook.ts";
import { ZOOM_STATE, finishZoom, startZoom, zoomConfigured } from "../calendar/zoom.ts";
import { html, movePage } from "../pages/replies.ts";

/** Holds an invite while the person signs in. */
export const JOIN = "join_team";
/** Asks before a desktop sign-in goes to the app on this computer. Pressing the button posts to /auth/desktop/confirm. */
export const confirmDesktopPage = (app: string, h: Headers) => {
  for (const [k, v] of Object.entries(HTML_HEADERS)) h.set(k, v);
  h.set("Cache-Control", "no-store");
  return new Response(`<!doctype html><meta charset="utf-8"><title>Sign in to ${esc(app)}</title>
<body style="font-family:system-ui;background:#000;color:#f2f2f2;display:grid;place-items:center;height:100vh;margin:0"><form method="post" action="/auth/desktop/confirm" style="text-align:center">
<p>Sign in to the ${esc(app)} desktop app on this computer?</p><p style="color:#999">Only continue if you just chose Sign in in the app.</p>
<button type="submit" style="font:inherit;padding:8px 16px">Sign in to the app</button></form>`, { headers: h });
};
export const hop = (to: string, h: Headers) => movePage(to, "Signing in", "Signing you in…", 0, h);

type Service = {
  name: string; title: string; back: string; cookie: string; calendar?: Kind; configured: (env: B.Env) => boolean; start: typeof startConnect;
  finish: (env: B.Env, url: URL, userId: string, room: B.Room | undefined) => Promise<unknown>;
};
// Connecting an outside service: each has a start that sends the owner off, and a callback that brings them back.
export const CONNECT: Record<"google" | "microsoft" | "zoom", Service> = {
  // `calendar` is set for calendar accounts, which are limited in number.
  google: { name: "Google Calendar", title: "Calendar", back: "hours", cookie: STATE_COOKIE, configured: googleConfigured, start: startConnect, finish: finishConnect, calendar: "google" },
  microsoft: { name: "Outlook", title: "Calendar", back: "hours", cookie: OUTLOOK_STATE, configured: outlookConfigured, start: startOutlook, finish: finishOutlook, calendar: "outlook" },
  zoom: { name: "Zoom", title: "Zoom", back: "settings", cookie: ZOOM_STATE, configured: zoomConfigured, start: startZoom, finish: finishZoom },
};

/** The built dashboard page and its build id. The page names its hashed bundles, so its hash changes whenever the dashboard is rebuilt with changes. */
export async function appPage(req: Request, env: B.Env) {
  const page = env.ASSETS && (await env.ASSETS.fetch(new URL("/app/", req.url)));
  if (!page || !page.ok) return null;
  const text = await page.text();
  return { text, build: (await B.hashToken(text)).slice(0, 12) };
}

// The owner app, built from apps/web/ into apps/web/dist. The Worker fills in the page's settings, so the app name is never hard-coded.
export async function ownerApp(req: Request, env: B.Env, config: { page: "signin" | "dashboard"; error?: string; hosted?: boolean; local?: boolean; desktop?: string | null; signin?: SignInConfig }, status = 200): Promise<Response> {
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
export async function signInPage(req: Request, env: B.Env, desktop: string | null, error?: string, status = 200) {
  if (A.hosted(env)) return ownerApp(req, env, { page: "signin", hosted: true, error, desktop }, status);
  return ownerApp(req, env, { page: "signin", hosted: false, error, signin: { setup: await S.needsSetup(env), desktop, methods: S.methods(env), local: S.setupOpen(env), updates: T.telemetryOn(env) } }, status);
}

/**
 * A sign-in for the desktop app starts with a click on this site. A provider or Access can sign the visitor in with no
 * screen of its own, so otherwise any site could send them to the link and have the code go to whatever listens on that port.
 */
export const desktopClick = (env: B.Env, action: string, desktop: string) => html(`<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Sign in</title>
<body style="font-family:system-ui;background:#000;color:#f2f2f2;display:grid;place-items:center;height:100vh;margin:0">
<form method="post" action="${esc(action)}"><input type="hidden" name="desktop" value="${esc(desktop)}"><button style="font:inherit;padding:.6em 1.2em">Sign in to the ${esc(env.APP_NAME)} app</button></form>`, 200, { "Cache-Control": "no-store" });

/** A finished sign-in: to the desktop app's loopback address, or into the dashboard with a session. JSON for the page's own calls. */
export async function signedIn(req: Request, env: B.Env, userId: string, desktop: string | null, json: boolean) {
  const { to, cookie } = await S.landing(req, env, userId, desktop);
  const h = new Headers({ "Cache-Control": "no-store" });
  if (cookie) h.append("Set-Cookie", cookie);
  if (json) return Response.json({ to }, { headers: h });
  h.append("Set-Cookie", A.clearLoginState(req));
  if (desktop) { h.set("Location", to); return new Response(null, { status: 303, headers: h }); }
  return hop(to, h);
}
