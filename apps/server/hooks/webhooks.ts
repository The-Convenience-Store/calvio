// Webhooks: an owner's own addresses hear when bookings change. Each call is signed, queued and retried.
import { UserError, need, slugOf, type Env, type User } from "../bookings/booking.ts";
import { publicUrl } from "../mail/address.ts";

export const EVENTS = ["booked", "requested", "declined", "rescheduled", "cancelled", "email_failed", "no_show", "form_submitted", "guest_deleted"] as const;
export type HookEvent = (typeof EVENTS)[number];
const MAX_HOOKS = 10;
const MAX_TRIES = 6;


const secretOf = () => "whsec_" + btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/[+/=]/g, "");

/** Public https addresses only, so a webhook can't reach this server, the account service or a private network. */
export function checkUrl(v: unknown, env: Pick<Env, "origin" | "ACCOUNT_URL">) {
  const u = publicUrl(v, env, "Webhook addresses");
  need(!/(^|\.)workers\.dev\.?$/.test(u.hostname), "Webhook addresses can't be on workers.dev. Use the address's own domain.");
  return u.toString();
}

export function checkEvents(v: unknown): HookEvent[] {
  need(Array.isArray(v) && v.length, `Pick at least one event. They are ${EVENTS.join(", ")}.`);
  for (const e of v as unknown[]) need(EVENTS.includes(e as HookEvent), `Unknown event ${String(e)}. Use ${EVENTS.join(", ")}.`);
  return EVENTS.filter((e) => (v as unknown[]).includes(e));
}

type Row = { id: string; url: string; events: string; created_at: number; token_id: string | null };
const shown = (r: Row) => ({ id: r.id, url: r.url, events: JSON.parse(r.events) as HookEvent[], created_at: r.created_at, ...(r.token_id ? { zapier: true } : {}) });

export async function listWebhooks(db: D1Database, user: User) {
  const hooks = (await db.prepare("SELECT id, url, events, created_at, token_id FROM webhooks WHERE user_id = ? ORDER BY created_at").bind(user.id).all<Row>()).results;
  // The last 10 per hook, so one busy hook can't push another's out of the list.
  const recent = (await db.prepare(`SELECT id, webhook_id, event, status, attempts, response_code, error, created_at, sent_at FROM (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY webhook_id ORDER BY created_at DESC) AS n FROM webhook_deliveries WHERE user_id = ?)
    WHERE n <= 10 ORDER BY created_at DESC`).bind(user.id).all<{ webhook_id: string }>()).results;
  return hooks.map((h) => ({ ...shown(h), recent: recent.filter((d) => d.webhook_id === h.id).map(({ webhook_id, ...d }) => d) }));
}

/** The secret is returned only here and when it's rolled. `token`: the Zapier key turning it on, which has its own limit. */
export async function addWebhook(env: Env, user: User, a: { url?: unknown; events?: unknown }, { token = null as string | null, max = MAX_HOOKS } = {}) {
  const db = env.DB;
  const n = await db.prepare(`SELECT COUNT(*) AS n FROM webhooks WHERE user_id = ? AND token_id IS ${token ? "NOT NULL" : "NULL"}`).bind(user.id).first<{ n: number }>();
  need((n?.n ?? 0) < max, `You can have up to ${max} webhooks`);
  const hook = { id: "wh_" + crypto.randomUUID(), url: checkUrl(a.url, env), events: checkEvents(a.events ?? [...EVENTS]), secret: secretOf(), created_at: Date.now() };
  await db.prepare("INSERT INTO webhooks (id, user_id, url, events, secret, created_at, token_id) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(hook.id, user.id, hook.url, JSON.stringify(hook.events), hook.secret, hook.created_at, token).run();
  return hook;
}

export async function updateWebhook(env: Env, user: User, id: string, a: { url?: unknown; events?: unknown }) {
  const db = env.DB;
  const cur = await db.prepare("SELECT id, url, events, created_at, token_id FROM webhooks WHERE id = ? AND user_id = ?").bind(String(id ?? ""), user.id).first<Row>();
  need(cur, "No such webhook", 404);
  need(!cur.token_id, "Zapier looks after this one. Change it in your Zap.");
  const url = a.url === undefined ? cur.url : checkUrl(a.url, env);
  const events = a.events === undefined ? JSON.parse(cur.events) : checkEvents(a.events);
  await db.prepare("UPDATE webhooks SET url = ?, events = ? WHERE id = ?").bind(url, JSON.stringify(events), cur.id).run();
  return { ...shown(cur), url, events };
}

export async function rollWebhookSecret(db: D1Database, user: User, id: string) {
  const secret = secretOf();
  const res = await db.prepare("UPDATE webhooks SET secret = ? WHERE id = ? AND user_id = ?").bind(secret, String(id ?? ""), user.id).run();
  need(res.meta.changes === 1, "No such webhook", 404);
  return { id, secret };
}

export async function removeWebhook(db: D1Database, user: User, id: string) {
  const res = await db.prepare("DELETE FROM webhooks WHERE id = ? AND user_id = ?").bind(String(id ?? ""), user.id).run();
  need(res.meta.changes === 1, "No such webhook", 404);
  await db.prepare("DELETE FROM webhook_deliveries WHERE webhook_id = ?").bind(id).run();
  return { id, removed: true };
}

/** What a delivery says about a booking. Never the guest's private manage link. */
export async function payloadFor(env: Env, bookingId: string) {
  const [found, forms] = await env.DB.batch([env.DB.prepare(`SELECT b.*, ${slugOf("e")} AS et_slug, e.title AS et_title, e.team_id, u.name AS host_name, u.email AS host_email, (SELECT t.name FROM team_pages t WHERE t.team_id = e.team_id) AS team_name, (SELECT s.count FROM booking_series s WHERE s.id = b.series_id) AS series_of
    FROM bookings b JOIN event_types e ON e.id = b.event_type_id JOIN users u ON u.id = b.user_id WHERE b.id = ?`)
    .bind(bookingId),
    env.DB.prepare("SELECT id FROM form_responses WHERE booking_id = ?").bind(bookingId)]);
  const b = found.results[0] as any, form = forms.results[0] as { id: string } | undefined;
  if (!b || b.erased_at) return null;
  return {
    user_id: b.user_id as string,
    seq: b.ics_seq as number,
    booking: {
      id: b.id, status: b.status, start: new Date(b.start_utc).toISOString(), end: new Date(b.end_utc).toISOString(),
      event_type: { id: b.event_type_id, slug: b.et_slug, title: b.et_title },
      guest: { name: b.guest_name, email: b.guest_email, timezone: b.guest_tz ?? null },
      answers: JSON.parse(b.answers ?? "[]"), location: JSON.parse(b.location ?? "null"), meeting_url: b.meet_url ?? null,
      cancelled_by: b.cancelled_by ?? null, cancel_reason: b.cancel_reason ?? null, created_at: new Date(b.created_at).toISOString(),
      ...(b.utm ? { utm: JSON.parse(b.utm) } : {}),
      ...(form ? { form_response_id: form.id } : {}),
      ...(b.series_id ? { series: { id: b.series_id, number: b.series_no, of: b.series_of } } : {}),
      ...(b.team_id ? { team: { id: b.team_id, name: b.team_name ?? null }, host: { name: b.host_name, email: b.host_email } } : {}),
    },
  };
}

/** Cloudflare stopped the run from making more calls. Nothing was tried, so it counts against nothing. */
export const outOfCalls = (e: unknown) => /Too many (subrequests|API requests)/.test(`${e} ${(e as { cause?: unknown } | null)?.cause}`);

/** Queues a delivery to each of the owner's webhooks that wants this event, and to those of the host who had it before. Never fails what the guest or owner was doing. */
export async function queueHooks(env: Env, event: Exclude<HookEvent, "guest_deleted" | "form_submitted">, bookingId: string, more: object = {}, before?: string) {
  try {
    const p = await payloadFor(env, bookingId);
    if (p) { const { user_id, seq, ...body } = p;
      // A change is told once however often it's queued. A no-show or a failed email can rightly happen again.
      const once = event === "no_show" || event === "email_failed" ? undefined : `${bookingId}:${event}:${seq}`;
      for (const id of [user_id, ...(before ? [before] : [])]) await queue(env, event, id, { ...body, ...more }, bookingId, once); }
  } catch (e) {
    console.error("webhooks not queued", event, bookingId, e);
    return false;
  }
}

/** Tells the owner's webhooks that a visitor sent a routing form. */
export const queueFormHook = (env: Env, userId: string, responseId: string, body: object) => queue(env, "form_submitted", userId, body, responseId)
  .catch((e) => console.error("webhooks not queued", "form_submitted", responseId, e));

/** Tells the owner's webhooks which bookings lost their guest, so receivers can delete their copies. Never who it was.
 * The timer sends it, after the rest: flushHooks holds it. */
export const queueGuestDeleted = (env: Env, userId: string, bookings: string[]) => queue({ ...env, waitUntil: undefined }, "guest_deleted", userId, { bookings }, null)
  .catch((e) => console.error("webhooks not queued", "guest_deleted", e));

/** bookingId: the booking or form response it's about, so deleting a guest can find it. */
async function queue(env: Env, event: HookEvent, userId: string, body: object, bookingId: string | null, once?: string) {
  const hooks = (await env.DB.prepare("SELECT id, events FROM webhooks WHERE user_id = ?").bind(userId).all<{ id: string; events: string }>()).results
    .filter((h) => (JSON.parse(h.events) as string[]).includes(event));
  if (!hooks.length) return;
  const now = Date.now();
  const ids = hooks.map((h) => "whd_" + (once ? `${once}:${h.id}` : crypto.randomUUID()));
  await env.DB.batch(hooks.map((h, i) => {
    const id = ids[i];
    return env.DB.prepare("INSERT OR IGNORE INTO webhook_deliveries (id, webhook_id, user_id, event, payload, booking_id, next_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, h.id, userId, event, JSON.stringify({ id, event, created_at: new Date(now).toISOString(), ...body }), bookingId, now, now);
  }));
  // Only these rows: anything else due is the cron's, so a short request never strands claimed rows.
  env.waitUntil?.(flushHooks(env, ids.length, ids));
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join("");

/** HMAC-SHA256 of "timestamp.body", so the receiver can check it came from this server and isn't replayed late. */
export async function sign(secret: string, timestamp: number, body: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${body}`)));
}

const KEEP_DAYS = 30;
/** Finished deliveries hold guests' details, so they go after a month. A page at a time, by the index the queue uses. */
export async function pruneHooks(db: D1Database, now = Date.now()) {
  await db.prepare("DELETE FROM webhook_deliveries WHERE id IN (SELECT id FROM webhook_deliveries WHERE status IN ('sent', 'failed') AND next_at < ? LIMIT 1000)")
    .bind(now - KEEP_DAYS * 86_400_000).run();
}

/** Sends what's due, six at a time, so one slow address can't hold up the rest of the batch. Rows are claimed first, so two runs never send the same delivery. */
export async function flushHooks(env: Env, limit = 20, ids?: string[]) {
  const now = Date.now();
  const only = ids ? ` AND id IN (${ids.map(() => "?").join(", ")})` : "";
  const rows = (await env.DB.prepare(`UPDATE webhook_deliveries SET status = 'sending', next_at = ? WHERE id IN
      (SELECT id FROM webhook_deliveries AS d WHERE status IN ('pending', 'sending') AND next_at <= ?${only}
        -- A receiver who deleted their copy mustn't get the guest again, so this waits for all that still names one.
        AND NOT (event = 'guest_deleted' AND EXISTS (SELECT 1 FROM webhook_deliveries w JOIN bookings b ON b.id = w.booking_id
          WHERE w.webhook_id = d.webhook_id AND w.status IN ('pending', 'sending') AND b.erased_at IS NOT NULL))
        ORDER BY next_at LIMIT ?)
      RETURNING id, webhook_id, payload, attempts`)
    .bind(now + 10 * 60_000, now, ...(ids ?? []), limit).all<{ id: string; webhook_id: string; payload: string; attempts: number }>()).results;
  const send = async (r: (typeof rows)[number]) => {
    const hook = await env.DB.prepare("SELECT url, secret, token_id, user_id FROM webhooks WHERE id = ?").bind(r.webhook_id).first<{ url: string; secret: string; token_id: string | null; user_id: string }>();
    if (!hook) { await env.DB.prepare("DELETE FROM webhook_deliveries WHERE id = ?").bind(r.id).run(); return false; }
    const tries = r.attempts + 1;
    let code: number | null = null, error: string | null = null;
    try {
      const ts = Math.floor(Date.now() / 1000);
      const res = await fetch(hook.url, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000),
        headers: { "content-type": "application/json", "webhook-id": r.id, "webhook-timestamp": String(ts), "webhook-signature": "v1=" + await sign(hook.secret, ts, r.payload) },
        body: r.payload,
      });
      code = res.status;
      // Zapier says this once a Zap is gone.
      if (code === 410 && hook.token_id) { await removeWebhook(env.DB, { id: hook.user_id } as User, r.webhook_id).catch(() => {}); return false; }
      if (!res.ok) error = `The address answered ${res.status}`;
    } catch (e) {
      if (outOfCalls(e)) {
        await env.DB.prepare("UPDATE webhook_deliveries SET status = 'pending', next_at = ? WHERE id = ?").bind(now, r.id).run();
        return null;
      }
      error = (e as Error)?.name === "TimeoutError" ? "No answer within 10 seconds" : "Couldn't reach the address";
    }
    if (!error) {
      await env.DB.prepare("UPDATE webhook_deliveries SET status = 'sent', attempts = ?, response_code = ?, error = NULL, sent_at = ? WHERE id = ?").bind(tries, code, Date.now(), r.id).run();
      return true;
    }
    await env.DB.prepare("UPDATE webhook_deliveries SET status = ?, attempts = ?, response_code = ?, error = ?, next_at = ? WHERE id = ?")
      .bind(tries >= MAX_TRIES ? "failed" : "pending", tries, code, error, Date.now() + 2 ** tries * 60_000, r.id).run();
    return false;
  };
  // A Worker holds 6 connections open at once and queues the rest; pull from one list so each timeout starts when its call does.
  // Rows dealt with, failed ones too: the timer asks for another batch after a full one. Those put back for lack of calls don't count.
  let done = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { for (let r = rows.shift(); r; r = rows.shift()) {
    if (await send(r) !== null) done++;
    // A deleted guest's last delivery leaves no copy behind.
    await env.DB.prepare("DELETE FROM webhook_deliveries WHERE id = ? AND status IN ('sent', 'failed') AND booking_id IN (SELECT id FROM bookings WHERE erased_at IS NOT NULL)").bind(r.id).run();
  } }));
  return done;
}
