// The robot check on the public forms.
import * as B from "../bookings/booking.ts";
import { BOT_CHECK_SCRIPT } from "./page.ts";

/** The Turnstile site key when both its settings are there, else null and the booking form has no check. */
export const turnstileKey = (env: B.Env) => (env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET ? env.TURNSTILE_SITE_KEY : null);
export const TURNSTILE = "https://challenges.cloudflare.com";
/** Lets a booking page load the Turnstile check, when it's on. */
export const withTurnstile = (h: Record<string, string>, on: boolean) =>
  on ? { ...h, "content-security-policy": h["content-security-policy"].replace("script-src", `frame-src ${TURNSTILE}; script-src ${TURNSTILE}`) } : h;
/** Asks Cloudflare whether the guest passed the booking form's Turnstile check. */
export async function passedTurnstile(env: B.Env, token: unknown, ip: string | null) {
  const res = await fetch(TURNSTILE + "/turnstile/v0/siteverify", { method: "POST", signal: AbortSignal.timeout(10_000), body: new URLSearchParams({ secret: env.TURNSTILE_SECRET!, response: String(token ?? ""), ...(ip ? { remoteip: ip } : {}) }) }).catch(() => null);
  return ((await res?.json().catch(() => null)) as { success?: boolean } | null)?.success === true;
}

/** The bot check only works on addresses its widget lists, so on an owner's own address it runs in a small frame from this server's, which hands the answer to the page. */
export async function botCheckInFrame(res: Response, env: B.Env, title: string) {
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
