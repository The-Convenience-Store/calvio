// Emails owners write themselves: before a meeting, after it, or when the guest didn't show up. They go through the same outbox as the rest.
import { hosted } from "../auth/auth.ts";
import { guestSite, need, overLimit, UserError, type Booking, type Env, type EventType, type User } from "../bookings/booking.ts";
import { brandOf, emailOn, flush, MANAGE, render, mailer, sendsAsOwner, verifiedOwner, type Mail, type Sender } from "../mail/email.ts";
import { bookingNote, guestDetail } from "../events/location.ts";
import { needRoom } from "../plan/plan.ts";
import { esc } from "../pages/theme.ts";
import { queueHooks } from "../hooks/webhooks.ts";
import { ampm, dated, inLang, say } from "../pages/words.ts";

export const TRIGGERS = ["before_start", "after_end", "no_show"] as const;
export const SEND_TO = ["guest", "owner"] as const;
export const VARIABLES = ["guest_name", "event", "start", "end", "timezone", "join_link", "manage_link", "owner_name"] as const;
export const CHANNELS = ["email", "text"] as const;
export const MAX_WORKFLOWS = 20;
/** A text as the owner writes it. Filled in, it mostly fits two messages. */
export const MAX_TEXT = 300;
/** Own emails one owner sends in any 24 hours. The rest wait. */
export const DAILY = 200;
const MAX_OFFSET = 43_200, DAY = 86_400_000;
const noEmail = (env: Env) => (hosted(env) ? "Email isn't ready yet, so these emails can't be sent." : "Email isn't set up on this server, so these emails can't be sent.");

export type Workflow = { id: string; trigger: (typeof TRIGGERS)[number]; offset_min: number; send_to: (typeof SEND_TO)[number]; event_type_ids: string[] | null; subject: string; body: string; active: boolean; channel: (typeof CHANNELS)[number]; /** For a text: how many messages a usual one takes. */ segments?: number };
type Row = Omit<Workflow, "event_type_ids" | "active" | "segments"> & { user_id: string; event_type_ids: string | null; active: number; since: number };
const COLS = "id, trigger, offset_min, send_to, event_type_ids, subject, body, active, channel";
const shown = ({ user_id, since, ...r }: Row, user?: User): Workflow => ({ ...r, event_type_ids: JSON.parse(r.event_type_ids ?? "null"), active: Boolean(r.active), ...(r.channel === "text" && user ? { segments: sampleSegments(r.body, user) } : {}) });

// The letters a text can carry seven bits each. Anything else, an emoji or a curly quote, makes the whole text cost more than twice as much.
const GSM = new Set("@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"), GSM_TWO = new Set("^{}\\[~]|€");
/** How many messages a text is sent as, which is what the provider charges for. */
export function segments(text: string) {
  let n = 0;
  for (const c of text) { if (GSM.has(c)) n += 1; else if (GSM_TWO.has(c)) n += 2; else return Math.ceil(text.length / (text.length <= 70 ? 70 : 67)); }
  return Math.ceil(n / (n <= 160 ? 160 : 153)) || 1;
}

/** Subject and body as they're kept. Unknown variables are refused, so a typo never reaches a guest. */
function checkText(a: { subject?: unknown; body?: unknown; send_to: unknown }) {
  const subject = String(a.subject ?? "").trim(), body = String(a.body ?? "").trim();
  need(subject && body, "Write a subject and a message");
  need(subject.length <= 150 && !/[\r\n]/.test(subject), "Keep the subject to one line of 150 characters or fewer");
  need(body.length <= 5000, "Keep the message to 5,000 characters or fewer");
  for (const [all, name] of (subject + " " + body).matchAll(/\{([^{}]*)\}/g))
    need((VARIABLES as readonly string[]).includes(name), `${all} isn't something we can fill in. Use ${VARIABLES.map((v) => `{${v}}`).join(", ")}.`);
  need(!/\{(join|manage)_link\}/.test(subject), "Links go in the message, not the subject");
  need(a.send_to === "guest" || !body.includes("{manage_link}"), "{manage_link} is the guest's private link, so it only works in emails to guests");
  return { subject, body };
}

/** A whole workflow, checked. With `cur`, only what's given changes. */
export async function checkWorkflow(env: Env, user: User, a: Record<string, unknown>, cur?: Workflow): Promise<Omit<Workflow, "id">> {
  const text = (cur?.channel ?? a.channel ?? "email") === "text";
  need(a.channel === undefined || (CHANNELS as readonly unknown[]).includes(a.channel), "channel is email or text");
  need(!cur || a.channel === undefined || a.channel === cur.channel, "An email can't become a text. Add a new one instead.");
  if (text) need(await env.DB.prepare("SELECT 1 FROM sms_connections WHERE user_id = ?").bind(user.id).first(), "Connect Twilio in Settings before adding a text reminder");
  else {
    need(emailOn(env), noEmail(env));
    need(await verifiedOwner(env, user), "Verify the email you sign in with before writing your own emails");
  }
  const w = { active: true, send_to: "guest", event_type_ids: null, channel: "email", ...cur, ...Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)) } as Workflow;
  need(TRIGGERS.includes(w.trigger), `trigger is one of ${TRIGGERS.join(", ")}`);
  need(SEND_TO.includes(w.send_to), "send_to is guest or owner");
  // A text costs money and needs the guest's yes, so it's only the reminder they agreed to.
  need(!text || (w.trigger === "before_start" && w.send_to === "guest"), "A text is a reminder to the guest before the meeting. Use an email for anything else.");
  const offset_min = w.trigger === "no_show" ? 0 : w.offset_min, least = w.trigger === "before_start" ? 5 : 0;
  need(w.trigger === "no_show" || (Number.isInteger(offset_min) && offset_min >= least && offset_min <= MAX_OFFSET),
    w.trigger === "before_start" ? "Choose 5 minutes to 30 days before the start" : "Choose up to 30 days after the end");
  need(typeof w.active === "boolean", "active is true or false");
  let ids = w.event_type_ids;
  if (a.event_type_ids != null) {
    need(Array.isArray(ids) && ids.length > 0 && ids.length <= 100, "Pick at least one event type, or all of them");
    ids = [...new Set(ids.map(String))];
    const known = await env.DB.prepare("SELECT COUNT(*) AS n FROM event_types WHERE user_id = ? AND active = 1 AND id IN (SELECT value FROM json_each(?))").bind(user.id, JSON.stringify(ids)).first<{ n: number }>();
    need(known?.n === ids.length, "No event type with that id", 404);
  }
  if (!text) return { trigger: w.trigger, offset_min, send_to: w.send_to, event_type_ids: ids, ...checkText(w), active: w.active, channel: "email" };
  const body = String(w.body ?? "").trim();
  need(body && body.length <= MAX_TEXT && !/[\r\n]/.test(body), `Write the text on one line, ${MAX_TEXT} characters or fewer`);
  for (const [all, name] of body.matchAll(/\{([^{}]*)\}/g)) need((VARIABLES as readonly string[]).includes(name), `${all} isn't something we can fill in. Use ${VARIABLES.map((v) => `{${v}}`).join(", ")}.`);
  return { trigger: w.trigger, offset_min, send_to: w.send_to, event_type_ids: ids, subject: "", body, active: w.active, channel: "text", segments: sampleSegments(body, user) };
}

const sentToday = (db: D1Database, userId: string) => db.prepare("SELECT COUNT(*) AS n FROM emails WHERE own_of = ? AND created_at > ?").bind(userId, Date.now() - DAY).first<{ n: number }>().then((r) => r?.n ?? 0);

export async function listWorkflows(env: Env, user: User) {
  const [rows, sent_today] = await Promise.all([env.DB.prepare(`SELECT ${COLS} FROM workflows WHERE user_id = ? ORDER BY created_at, id`).bind(user.id).all<Row>(), sentToday(env.DB, user.id)]);
  return { emails: emailOn(env) ? "on" as const : "off" as const, sent_today, daily_limit: DAILY, workflows: rows.results.map((r) => shown(r, user)) };
}

export async function getWorkflow(env: Env, user: User, id: unknown) {
  const row = await env.DB.prepare(`SELECT ${COLS} FROM workflows WHERE id = ? AND user_id = ?`).bind(String(id ?? ""), user.id).first<Row>();
  need(row, "No email with that id", 404);
  return shown(row, user);
}

const ACTIVE = "(SELECT COUNT(*) FROM workflows WHERE user_id = ? AND active = 1)";

export async function addWorkflow(env: Env, user: User, a: Record<string, unknown>): Promise<Workflow> {
  const w = await checkWorkflow(env, user, a), room = w.active ? await needRoom(env, user, "workflows") : undefined;
  const id = "wf_" + crypto.randomUUID(), now = Date.now();
  // The counts are checked again here, since requests sent together can all pass the checks before.
  const res = await env.DB.prepare(`INSERT INTO workflows (id, user_id, trigger, offset_min, send_to, event_type_ids, subject, body, active, since, created_at, channel)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM workflows WHERE user_id = ?) < ? AND (? IS NULL OR ${ACTIVE} < ?)`)
    .bind(id, user.id, w.trigger, w.offset_min, w.send_to, w.event_type_ids && JSON.stringify(w.event_type_ids), w.subject, w.body, w.active ? 1 : 0, now, now, w.channel,
      user.id, MAX_WORKFLOWS, room?.max ?? null, user.id, room?.max ?? null).run();
  if (res.meta.changes !== 1) {
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM workflows WHERE user_id = ?").bind(user.id).first<{ n: number }>();
    throw room && (n?.n ?? 0) < MAX_WORKFLOWS ? room.full : new UserError(`You can have up to ${MAX_WORKFLOWS} of your own emails`);
  }
  return { id, ...w };
}

/** Emails already waiting to go out are dropped with the workflow that made them. */
const dropQueued = (env: Env, id: string) => env.DB.prepare("DELETE FROM emails WHERE id >= ? AND id < ? AND status = 'pending'").bind(`wf:${id}:`, `wf:${id};`).run();

export async function updateWorkflow(env: Env, user: User, a: Record<string, unknown>): Promise<Workflow> {
  const cur = await getWorkflow(env, user, a.id);
  // Turning one off always works, even once emails are off.
  if (a.active === false && Object.keys(a).every((k) => ["id", "active", "confirm"].includes(k))) {
    await env.DB.prepare("UPDATE workflows SET active = 0 WHERE id = ?").bind(cur.id).run();
    await dropQueued(env, cur.id);
    return { ...cur, active: false };
  }
  const w = await checkWorkflow(env, user, a, cur), on = w.active && !cur.active, room = on ? await needRoom(env, user, "workflows") : undefined;
  const ids = w.event_type_ids && JSON.stringify(w.event_type_ids);
  const fresh = on || w.trigger !== cur.trigger || w.offset_min !== cur.offset_min || w.send_to !== cur.send_to || ids !== (cur.event_type_ids && JSON.stringify(cur.event_type_ids));
  const res = await env.DB.prepare(`UPDATE workflows SET trigger = ?, offset_min = ?, send_to = ?, event_type_ids = ?, subject = ?, body = ?, active = ?, since = CASE WHEN ? THEN ? ELSE since END
      WHERE id = ? AND (? IS NULL OR ${ACTIVE} < ?)`)
    .bind(w.trigger, w.offset_min, w.send_to, ids, w.subject, w.body, w.active ? 1 : 0, fresh ? 1 : 0, Date.now(), cur.id, room?.max ?? null, user.id, room?.max ?? null).run();
  if (res.meta.changes !== 1) throw room?.full ?? new UserError("No email with that id", 404);
  if (!w.active) await dropQueued(env, cur.id);
  return { id: cur.id, ...w };
}

export async function removeWorkflow(env: Env, user: User, id: unknown) {
  const w = await getWorkflow(env, user, id);
  await env.DB.prepare("DELETE FROM workflows WHERE id = ?").bind(w.id).run();
  await dropQueued(env, w.id);
  return { id: w.id, removed: true };
}

type Sent = Pick<Booking, "start_utc" | "end_utc" | "guest_name" | "guest_email" | "meet_url" | "location"> & { guest_tz?: string | null; origin?: string | null; site?: string };

/** One email with its variables filled in. Everything is plain text, and only the two links become clickable. */
const valuesOf = (guest: boolean, user: User, event: string, b: Sent) => {
  const timeZone = (guest && b.guest_tz) || user.timezone;
  const day = dated(b.start_utc, { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone }), time = (at: number) => dated(at, { hour: "numeric", minute: "2-digit", hour12: ampm(user), timeZone });
  const link = b.meet_url && /^https:/.test(b.meet_url) ? b.meet_url : null, manage = `${b.site ?? b.origin ?? ""}/manage/${MANAGE}`;
  const values: Record<string, string> = {
    guest_name: b.guest_name, event, start: say("{day} at {time}", { day, time: time(b.start_utc) }), end: time(b.end_utc), timezone: timeZone.replace(/_/g, " "),
    join_link: link ?? (guest ? guestDetail(b.location ?? null, user.name) : bookingNote(b.location ?? null, user.name, b.guest_name)) ?? "",
    manage_link: guest ? manage : "", owner_name: user.name,
  };
  return { link, manage, fill: (s: string) => s.replace(/\{(\w+)\}/g, (all, k) => (Object.hasOwn(values, k) ? values[k] : all)) };
};

/** One text to a guest with its variables filled in, and how to stop them. manage: their private link. */
export const fillText = (body: string, user: User, event: string, b: Sent, manage: string) =>
  (valuesOf(true, user, event, b).fill(body).replaceAll(MANAGE, manage.split("/").pop()!).replace(/\s+/g, " ").trim() + " " + say("Reply STOP to end texts.")).slice(0, 640);
const sampleSegments = (body: string, user: User) => segments(fillText(body, user, "Sample meeting",
  { start_utc: Date.UTC(2027, 8, 22, 15), end_utc: Date.UTC(2027, 8, 22, 15, 30), guest_name: "Sam Sample", guest_email: "", meet_url: "https://example.com/your-meeting-link", location: null, origin: "https://example.com" }, "0123456789abcdefghijklmnopqrstuv"));

function fillIn(w: Pick<Workflow, "send_to" | "subject" | "body">, user: User, event: string, b: Sent, asOwner: boolean): Mail {
  const guest = w.send_to === "guest", { link, manage, fill } = valuesOf(guest, user, event, b);
  const subject = fill(w.subject).replace(/\s+/g, " ");
  const m = render(subject, fill(w.body), [], guest ? say("Sent for {name}. Reply to reach them.", { name: user.name }) : "Reply to reach your guest.", brandOf(user, b.origin ?? ""));
  for (const url of [link, guest ? manage : null]) if (url) m.html = m.html.replaceAll(esc(url), () => `<a href="${esc(url)}">${esc(url)}</a>`);
  return { to: guest ? b.guest_email : user.email, subject, replyTo: (guest ? user.email : b.guest_email) || undefined, ...m, ...(guest && asOwner ? { fromName: user.name } : {}) };
}

/** Sends a sample to the owner's own address, never one that's passed in. */
export async function testWorkflow(env: Env, user: User, a: { id?: unknown; subject?: unknown; body?: unknown; send_to?: unknown }, send: Sender = mailer(env)) {
  need(emailOn(env), noEmail(env));
  need(await verifiedOwner(env, user), "Verify the email you sign in with before writing your own emails");
  need(user.email, "Add your email in Settings first, so the test has somewhere to go");
  const w = a.id === undefined ? { send_to: a.send_to === "owner" ? "owner" as const : "guest" as const, ...checkText({ ...a, send_to: a.send_to ?? "guest" }) } : await getWorkflow(env, user, a.id);
  need(!(await overLimit(env.DB, "wftest:" + user.id, 10, 60)), "That's a lot of tests. Try again in an hour.", 429);
  const start = Math.ceil(Date.now() / 3_600_000) * 3_600_000 + DAY, origin = env.origin ?? "";
  const m = fillIn(w, user, "Sample meeting", { start_utc: start, end_utc: start + 1_800_000, guest_name: "Sam Sample", guest_email: "", meet_url: "https://example.com/your-meeting-link", location: null, origin }, false);
  const plain = JSON.parse(JSON.stringify(m).replaceAll(MANAGE, "sample")) as Mail;
  try { await send({ ...plain, to: user.email, replyTo: undefined, subject: "Test, " + m.subject }, "wftest:" + crypto.randomUUID()); }
  catch (e) { console.error("test email not sent", e); throw new UserError("The test email didn't send. Try again in a few minutes."); }
  return { sent_to: user.email };
}

const PAGE = 50;
/** Own emails queued in one run, so sending them stays inside the database's limit. The rest go next run.
 * shortcut: a fixed number per run, raise it as use grows. */
const MAX_RUN = 100;
/** How long after its moment a follow-up still goes out, for when the job was down or the day's limit was reached. */
const LATE = 3 * DAY;
const OFFSET = "w.offset_min * 60000";
/** The bookings each trigger is due for at ?1. The time ranges are written so the index can be used. */
const DUE: Record<Workflow["trigger"], { index: string; where: string; order: string }> = {
  // Someone who books later than the moment has only just read the details.
  before_start: { index: "bookings_user_time", order: "b.start_utc", where: `b.start_utc > ?1 AND b.start_utc <= ?1 + ${OFFSET} AND b.scheduled_at < b.start_utc - ${OFFSET} AND b.start_utc - ${OFFSET} >= w.since` },
  // Meetings last 8 hours at most, which bounds the start. A thank-you would be wrong for someone who didn't come.
  after_end: { index: "bookings_user_time", order: "b.end_utc", where: `b.start_utc > ?1 - ${OFFSET} - ${LATE + 8 * 3_600_000} AND b.start_utc <= ?1 - ${OFFSET} AND b.end_utc <= ?1 - ${OFFSET}
    AND b.end_utc + ${OFFSET} >= MAX(w.since, ?1 - ${LATE}) AND b.no_show_at IS NULL` },
  no_show: { index: "bookings_no_show", order: "b.no_show_at", where: `b.no_show_at >= MAX(w.since, ?1 - ${LATE})` },
};
const KEY = "'wf:' || w.id || ':' || w.trigger || ':' || b.id || ':' || b.start_utc || ':' || b.scheduled_at || ':' || w.send_to";

/** Queues own emails that are due. The email's id holds the meeting time and when it was set, so each goes once per time and a move starts over. */
export async function queueWorkflows(env: Env, until = Infinity, only?: { trigger: Workflow["trigger"]; booking: string }) {
  if (!emailOn(env)) return;
  let done = 0;
  for (const trigger of only ? [only.trigger] : TRIGGERS) while (done < MAX_RUN && Date.now() < until) {
    const now = Date.now(), d = DUE[trigger];
    const due = (await env.DB.prepare(`SELECT ${KEY} AS key, w.id AS w, b.id AS b, w.user_id AS u, b.event_type_id AS e
        FROM workflows w CROSS JOIN bookings b INDEXED BY ${d.index} JOIN users u ON u.id = w.user_id
        WHERE w.active = 1 AND w.channel = 'email' AND w.trigger = '${trigger}' AND b.user_id = w.user_id AND b.status = 'confirmed' AND b.erased_at IS NULL AND ${d.where} AND (?2 IS NULL OR b.id = ?2)
          AND (w.event_type_ids IS NULL OR b.event_type_id IN (SELECT value FROM json_each(w.event_type_ids))) AND CASE w.send_to WHEN 'guest' THEN b.guest_email ELSE COALESCE(u.email, '') END <> ''
          AND NOT EXISTS (SELECT 1 FROM emails WHERE id = ${KEY})
          AND (SELECT COUNT(*) FROM emails WHERE own_of = w.user_id AND created_at > ?1 - ${DAY}) < ${DAILY}
        ORDER BY ${d.order} LIMIT ${PAGE}`).bind(now, only?.booking ?? null).all<{ key: string; w: string; b: string; u: string; e: string }>()).results;
    if (!due.length) break;
    const load = async <T extends { id: string }>(table: string, ids: string[]) => new Map((await env.DB.prepare(`SELECT * FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify([...new Set(ids)])).all<T>()).results.map((r) => [r.id, r]));
    const [flows, bookings, users, types] = await Promise.all([load<Row>("workflows", due.map((r) => r.w)), load<Booking & { guest_tz: string | null; guest_lang: string | null; origin: string | null }>("bookings", due.map((r) => r.b)),
      load<User>("users", due.map((r) => r.u)), load<EventType>("event_types", due.map((r) => r.e))]);
    const asOwner = new Map(await Promise.all([...users.values()].map(async (u) => [u.id, await sendsAsOwner(env, u)] as const)));
    const sites = new Map(await Promise.all([...bookings.values()].map(async (b) => [b.id, await guestSite(env, b.user_id, b.origin ?? "")] as const)));
    const adds = due.flatMap((r) => {
      const w = flows.get(r.w), b = bookings.get(r.b), u = users.get(r.u), e = types.get(r.e);
      // Moved or removed since the list was read: the next run sees it as it is now.
      if (!w || !b || !u || !e || !r.key.endsWith(`:${b.start_utc}:${b.scheduled_at}:${w.send_to}`)) return [];
      const m = inLang(w.send_to === "guest" ? b.guest_lang : "en", () => fillIn(w, u, e.title, { ...b, site: sites.get(b.id), location: JSON.parse(String(b.location ?? "null")) }, asOwner.get(u.id)!));
      return [env.DB.prepare(`INSERT OR IGNORE INTO emails (id, booking_id, to_addr, mail, next_at, created_at, own_of)
          SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM emails WHERE own_of = ? AND created_at > ?) < ${DAILY}`)
        .bind(r.key, b.id, m.to, JSON.stringify(m), now, now, u.id, u.id, now - DAY)];
    });
    if (adds.length) await env.DB.batch(adds);
    done += due.length;
    if (due.length < PAGE) break;
  }
}

/** Marks a guest as not having come, once. Sends the owner's no-show emails and tells their webhooks. */
export async function markNoShow(env: Env, user: User, id: unknown) {
  const now = Date.now(), bookingId = String(id ?? "");
  const res = await env.DB.prepare("UPDATE bookings SET no_show_at = ? WHERE id = ? AND user_id = ? AND status = 'confirmed' AND end_utc <= ? AND no_show_at IS NULL").bind(now, bookingId, user.id, now).run();
  if (res.meta.changes === 1) {
    await Promise.all([queueHooks(env, "no_show", bookingId), queueWorkflows(env, Infinity, { trigger: "no_show", booking: bookingId }).catch((e) => console.error("no-show emails not queued", bookingId, e))]);
    env.waitUntil?.(flush(env));
  }
  const b = await env.DB.prepare("SELECT status, no_show_at FROM bookings WHERE id = ? AND user_id = ?").bind(bookingId, user.id).first<{ status: string; no_show_at: number | null }>();
  need(b, "No booking with that id", 404);
  need(b.status === "confirmed", "Only a confirmed meeting can be a no-show");
  need(b.no_show_at, "Wait until the meeting is over");
  return { id: bookingId, no_show_at: b.no_show_at };
}
