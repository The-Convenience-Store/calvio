// What Zapier can do with a Zapier key: hear about bookings, look things up, and make a single-use link.
// Nothing here books, moves or cancels. A Zap runs with nobody there to ask first.
import { need, overLimit, UserError, type Env, type User } from "../bookings/booking.ts";
import { hosted, keyOwner } from "../auth/auth.ts";
import { runTool } from "../assistant/mcp.ts";
import { addWebhook, checkUrl, payloadFor, removeWebhook, type HookEvent } from "./webhooks.ts";

/** Which bookings have been through each trigger, for samples. A moved one was scheduled again after it was made. */
const TRIGGERS: Partial<Record<HookEvent, string>> = {
  booked: "b.status = 'confirmed'", rescheduled: "b.status = 'confirmed' AND b.scheduled_at > b.created_at", cancelled: "b.status = 'cancelled'",
};
const MAX_ZAPS = 50, FOUND = 10;

export async function zapierStatus(env: Env, user: User) {
  // The hosted app offers Zapier only when ZAPIER_URL is set. Someone's own server can use the app in apps/zapier.
  const url = env.ZAPIER_URL || null, configured = Boolean(url) || !hosted(env);
  const key = await env.DB.prepare("SELECT id, created_at, last_used_at FROM mcp_tokens WHERE user_id = ? AND scope = 'zapier'").bind(user.id).first<{ id: string; created_at: number; last_used_at: number | null }>();
  const zaps = (await env.DB.prepare("SELECT events, COUNT(*) AS n FROM webhooks WHERE user_id = ? AND token_id IS NOT NULL GROUP BY events").bind(user.id).all<{ events: string; n: number }>()).results;
  return { provider: "zapier", configured, connected: Boolean(key), url, key, listening: Object.fromEntries(zaps.map((z) => [JSON.parse(z.events)[0], z.n])) as Record<string, number> };
}

const MADE_UP = (now: number) => {
  const start = new Date(now + 86_400_000);
  start.setUTCMinutes(0, 0, 0);
  return { booking: {
    id: "bk_sample", status: "confirmed", start: start.toISOString(), end: new Date(start.getTime() + 30 * 60_000).toISOString(), event_type: { id: "et_sample", slug: "intro", title: "Intro call" },
    guest: { name: "Sam Lee", email: "sam@example.com", timezone: "Europe/London" }, answers: [{ question: "What would you like to talk about?", answer: "Onboarding" }],
    location: { kind: "link", url: "https://meet.example.com/sample" }, meeting_url: "https://meet.example.com/sample", cancelled_by: null, cancel_reason: null, created_at: new Date(now).toISOString() } };
};

/** The owner's own bookings, newest first, in the shape a live delivery has. */
async function bookings(env: Env, user: User, where: string, limit: number, ...args: unknown[]) {
  const ids = (await env.DB.prepare(`SELECT b.id FROM bookings b WHERE b.user_id = ? AND b.erased_at IS NULL AND ${where} ORDER BY b.created_at DESC LIMIT ?`).bind(user.id, ...args, limit).all<{ id: string }>()).results;
  const found = await Promise.all(ids.map((b) => payloadFor(env, b.id)));
  return found.flatMap((p) => { if (!p) return []; const { user_id, seq: _, ...body } = p; return [body]; });
}

export async function zapierApi(req: Request, env: Env, parts: string[], url: URL): Promise<Response> {
  const user = await keyOwner(req, env), q = url.searchParams, json = (b: unknown, status = 200) => Response.json(b, { status, headers: { "Cache-Control": "no-store" } });
  if (!user) return json({ error: "That Zapier key doesn't work. Make a new one in Settings." }, 401);
  if (await overLimit(env.DB, "zapier:" + user.id, 120)) throw new UserError("Too many requests. Wait a minute and try again.", 429);
  const body = async () => { const b = await req.json().catch(() => null); need(b && typeof b === "object", "Send JSON"); return b as Record<string, unknown>; };
  const event = (v: unknown) => { need(typeof v === "string" && Object.hasOwn(TRIGGERS, v), `Use one of ${Object.keys(TRIGGERS).join(", ")}`); return v as HookEvent; };

  switch (`${req.method} ${parts[2]}${parts.length === 4 ? "/id" : parts.length > 4 ? "/?" : ""}`) {
    case "GET me": return json({ name: user.name, handle: user.handle });
    case "POST hooks": {
      const b = await body(), to = checkUrl(b.url, env), on = event(b.event);
      need(new URL(to).hostname === "hooks.zapier.com", "Only Zapier's own addresses work here");
      return json({ id: (await addWebhook(env, user, { url: to, events: [on] }, { token: user.token_id, max: MAX_ZAPS })).id }, 201);
    }
    case "DELETE hooks/id": {
      const id = decodeURIComponent(parts[3]);
      need(await env.DB.prepare("SELECT 1 FROM webhooks WHERE id = ? AND token_id = ?").bind(id, user.token_id).first(), "No such webhook", 404);
      return json(await removeWebhook(env.DB, user, id));
    }
    case "GET samples": {
      const on = event(q.get("event")), now = Date.now(), found = await bookings(env, user, TRIGGERS[on]!, 3);
      return json((found.length ? found : [MADE_UP(now)]).map((b) => ({ id: "whd_" + b.booking.id, event: on, created_at: new Date(now).toISOString(), ...b })));
    }
    case "GET event-types":
      return json((await runTool(env, user, "list_event_types", {}, false) as { id: string; title: string; slug: string; minutes: number; paused?: boolean }[]).filter((e) => !e.paused).map((e) => ({ id: e.id, title: e.title, slug: e.slug, minutes: e.minutes })));
    case "GET bookings": {
      const email = (q.get("email") ?? "").trim().toLowerCase();
      need(email, "Send the guest's email");
      return json((await bookings(env, user, "lower(b.guest_email) = ?", FOUND, email)).map((b) => ({ id: b.booking.id, ...b })));
    }
    case "GET slots": {
      const et = await env.DB.prepare("SELECT slug FROM event_types WHERE id = ? AND user_id = ? AND team_id IS NULL AND active = 1").bind(q.get("event_type_id") ?? "", user.id).first<{ slug: string }>();
      need(et, "No such event type", 404);
      const from = q.get("from"), days = Number(q.get("days") || 7);
      need(!from || !Number.isNaN(Date.parse(from)), "from isn't a date we can read");
      need(Number.isInteger(days) && days >= 1 && days <= 62, "Use 1 to 62 days");
      const open = await runTool(env, user, "find_slots", { slug: et.slug, ...(from ? { from } : {}), days }, false) as (string | { start: string; places_left: number })[];
      return json(open.map((s) => (typeof s === "string" ? { id: s, start: s } : { id: s.start, ...s })));
    }
    case "POST single-use-links": {
      const l = await runTool(env, user, "create_single_use_link", { event_type_id: (await body()).event_type_id }, false) as { token: string; url: string; event_type_id: string };
      return json({ id: l.token, url: l.url, event_type_id: l.event_type_id }, 201);
    }
  }
  return json({ error: "Not found" }, 404);
}
