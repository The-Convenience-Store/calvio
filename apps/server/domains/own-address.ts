// What an owner's own web address serves.
import * as B from "../bookings/booking.ts";
import * as D from "./domains.ts";
import { viewWait } from "../bookings/waitlist.ts";
import { inLang, resay, say, voiceFor } from "../pages/words.ts";
import { err, redirect } from "../pages/replies.ts";
import { capBody, route } from "../index.ts";
import { botCheckInFrame } from "../pages/bot-check.ts";

/** What a guest can reach on an owner's own web address. Everything else, sign-in, the dashboard and MCP included, isn't there. A new guest route is added here and scoped in onOwnAddress. */
const OWN_PATHS = /^\/(manage|once|waitlist|photos)\/|^\/api\/(slots|visit|series|book|waitlist|form|manage)(\/|$)|^\/(privacy|terms|embed\.js)$|^\/app\/(fonts\/|(favicon|calendar)\.svg$)/;
/** Plain words in the visitor's language, with nothing of the app or of any owner. */
const nothingHere = (req: Request, env: B.Env) => new Response(inLang(voiceFor(req, env), () => say("Page not found")), { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });

/**
 * A request on an address that isn't this server's own. Only a live address of one owner gets an answer, and only with that
 * owner's things: the handle in a link is theirs whatever was sent, and every private link is looked up first to see whose it is.
 */
export async function onOwnAddress(req: Request, env: B.Env, url: URL): Promise<Response> {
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
