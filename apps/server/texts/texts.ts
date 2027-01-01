// Text reminders. An owner connects their own Twilio account, a guest ticks a box when they book, and each reminder is
// written down before it's sent, so two runs at once send one text and a lost answer doesn't send a second.
import { hosted } from "../auth/auth.ts";
import { guestSite, monthStart, need, overLimit, UserError, type Booking, type Env, type EventType, type User } from "../bookings/booking.ts";
import { emailOn, linkKey, manageToken, render, type Mail } from "../mail/email.ts";
import { planOf } from "../plan/plan.ts";
import { open, seal } from "../shared/seal.ts";
import { fillText } from "../workflows/workflows.ts";
import { inLang, say } from "../pages/words.ts";

const MIN = 60_000, HOUR = 60 * MIN;
const api = (env: Env) => env.TWILIO_API_URL ?? "https://api.twilio.com";
const PHONE = /^\+[1-9]\d{7,14}$/, CODE = /^\+[1-9]\d{0,3}$/;
/** What Twilio itself treats as stop and start. Read from the guest's reply, so it works with or without Twilio's own opt-out settings. */
const STOPS = new Set(["STOP", "UNSUBSCRIBE", "END", "QUIT", "STOPALL", "REVOKE", "OPTOUT", "CANCEL"]), STARTS = new Set(["START", "UNSTOP"]);
/** Twilio's answer when the number has told Twilio to stop. */
const UNSUBSCRIBED = 21610;
/** Texts sent in one run.
 * shortcut: 20 every 5 minutes, since each is a call to Twilio. Raise it when that many are due at once. */
const MAX_RUN = 20;
/** Reminders read at a time, until MAX_RUN is sent or there are no more. */
const PAGE = 200;
/** Texts are polite between 8 in the morning and 9 at night where the guest is. */
const DAY_START = 8 * 60, DAY_END = 21 * 60;
/** Where one moved off the night is aimed: half an hour before the day ends, so six runs of the job can take it. */
const MOVED_TO = DAY_END - 30;

type Conn = { user_id: string; account_sid: string; token: string; sender: string; hook_key: string; countries: string; monthly_cap: number };
type Text = { key: string; booking_id: string; user_id: string; to_phone: string; body: string; status: string; tries: number; sid: string | null; created_at: number; updated_at: number };

export const textsOn = (env: Env) => /^[0-9a-f]{64}$/i.test(env.TOKEN_KEY ?? "");
/** On the hosted app a plan has to include texts. A server someone runs themselves has no plans. */
const inPlan = async (env: Env, user: User) => !env.ACCOUNT_URL || Boolean((await planOf(env, user))?.texts);
const connOf = (env: Env, userId: string) => env.DB.prepare("SELECT * FROM sms_connections WHERE user_id = ?").bind(userId).first<Conn>();
const sentSince = (env: Env, userId: string, since: number) => env.DB.prepare(`SELECT COUNT(*) AS n FROM text_messages WHERE user_id = ? AND created_at >= ? AND ${COUNTS}`).bind(userId, since).first<{ n: number }>().then((r) => r?.n ?? 0);
/** What counts toward the month: everything Twilio took, or may have. One it refused cost nothing. */
const COUNTS = "(status <> 'failed' OR sid IS NOT NULL)";
/** A number as it's kept: a plus, the country code and the digits, with nothing between. */
export const cleanPhone = (v: unknown) => String(v ?? "").replace(/[\s().-]/g, "");

async function twilio(env: Env, c: Pick<Conn, "account_sid" | "token">, path: string, form?: Record<string, string>, token?: string) {
  const res = await fetch(`${api(env)}/2010-04-01/Accounts/${c.account_sid}${path}`, {
    method: form ? "POST" : "GET", signal: AbortSignal.timeout(10_000),
    headers: { authorization: "Basic " + btoa(`${c.account_sid}:${token ?? await open(env, c.token)}`), ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
    body: form && new URLSearchParams(form),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
}

/* The owner's connection */

export async function getSetup(env: Env, user: User, origin = env.origin ?? "") {
  if (!textsOn(env)) return { available: false as const };
  const [c, in_plan] = await Promise.all([connOf(env, user.id), inPlan(env, user)]);
  if (!c) return { available: true as const, in_plan, connected: false as const };
  return { available: true as const, in_plan, connected: true as const, account: "…" + c.account_sid.slice(-4), sender: c.sender, countries: JSON.parse(c.countries) as string[], monthly_cap: c.monthly_cap,
    sent_this_month: await sentSince(env, user.id, monthStart(user.timezone)),
    // Where Twilio tells us a guest replied STOP. The owner pastes it into their number's settings.
    replies_url: `${origin}/sms/events/${c.hook_key}` };
}

export async function connect(env: Env, user: User, a: { account_sid?: unknown; auth_token?: unknown; sender?: unknown }) {
  need(textsOn(env), hosted(env) ? "Texts aren't ready yet" : "Add TOKEN_KEY to the server's settings to send texts");
  need(await inPlan(env, user), "Your plan doesn't include text reminders", 402);
  const account_sid = String(a.account_sid ?? "").trim(), token = String(a.auth_token ?? "").trim(), sender = cleanPhone(a.sender);
  need(/^AC[0-9a-f]{32}$/i.test(account_sid), "Enter your Twilio Account SID. It starts with AC.");
  need(token.length >= 16 && token.length <= 100 && !/\s/.test(token), "Enter your Twilio Auth Token");
  need(PHONE.test(sender) || /^MG[0-9a-f]{32}$/i.test(sender), "Enter the Twilio number texts come from, such as +14155550123, or a Messaging Service SID");
  need(!(await overLimit(env.DB, "texts:" + user.id, 10, 10)), "Too many tries. Wait a few minutes and try again.", 429);
  const ok = await twilio(env, { account_sid, token: "" }, ".json", undefined, token).catch(() => null);
  need(ok, "We couldn't reach Twilio. Try again in a few minutes.");
  need(ok.status === 200, "Twilio didn't accept that Account SID and Auth Token. Check both and try again.");
  // Connecting again keeps the countries, the cap and the address Twilio already reports to.
  await env.DB.prepare(`INSERT INTO sms_connections (user_id, account_sid, token, sender, hook_key, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id) DO UPDATE SET account_sid = excluded.account_sid, token = excluded.token, sender = excluded.sender`)
    .bind(user.id, account_sid, await seal(env, token), sender, crypto.randomUUID().replace(/-/g, ""), Date.now()).run();
  return getSetup(env, user);
}

export async function updateSetup(env: Env, user: User, a: { countries?: unknown; monthly_cap?: unknown }) {
  const c = await connOf(env, user.id);
  need(c, "Connect Twilio first", 404);
  let countries = JSON.parse(c.countries) as string[], cap = c.monthly_cap;
  if (a.countries !== undefined) {
    need(Array.isArray(a.countries) && a.countries.length <= 50, "countries is a list of up to 50 calling codes, such as +1 and +44");
    countries = [...new Set(a.countries.map((x) => String(x).trim()))].sort();
    need(countries.every((x) => CODE.test(x)), "Write each country as its calling code, such as +1 or +44");
  }
  if (a.monthly_cap !== undefined) {
    need(Number.isInteger(a.monthly_cap) && (a.monthly_cap as number) >= 0 && (a.monthly_cap as number) <= 10_000, "monthly_cap is a whole number from 0 to 10,000");
    cap = a.monthly_cap as number;
  }
  await env.DB.prepare("UPDATE sms_connections SET countries = ?, monthly_cap = ? WHERE user_id = ?").bind(JSON.stringify(countries), cap, user.id).run();
  return getSetup(env, user);
}

export async function disconnect(env: Env, user: User, confirm: boolean) {
  const c = await connOf(env, user.id);
  need(c, "Twilio isn't connected", 404);
  if (!confirm) return { disconnect: "Twilio", what_happens: ["No more texts are sent, and guests are no longer asked for a number.", "Your text reminders stay, turned on or off as they are, and start again if you reconnect.", "Emails aren't affected."] };
  await forgetTexts(env, user.id);
  return { connected: false };
}
/** The key goes, and with it any text still on its way. Numbers that said stop are kept, in case the owner connects again. */
export const forgetTexts = (env: Env, userId: string) => env.DB.batch([
  env.DB.prepare("DELETE FROM sms_connections WHERE user_id = ?").bind(userId),
  env.DB.prepare("UPDATE text_messages SET status = 'failed', error = 'Twilio was disconnected', updated_at = ? WHERE user_id = ? AND status IN ('sending', 'unsure')").bind(Date.now(), userId),
]);

/** Everything kept about an owner's texts, for their export. The key itself never leaves. */
export async function textsOf(env: Env, user: User) {
  const all = (sql: string) => env.DB.prepare(sql).bind(user.id).all().then((r) => r.results);
  const [consents, messages, stops] = await Promise.all([all("SELECT booking_id, phone, consent_at, wording FROM text_consents WHERE user_id = ? ORDER BY consent_at"),
    all("SELECT booking_id, to_phone, body, status, error, created_at FROM text_messages WHERE user_id = ? ORDER BY created_at"), all("SELECT phone, stopped_at FROM sms_stops WHERE user_id = ? ORDER BY stopped_at")]);
  return { consents, messages, stops };
}

/* The guest's yes */

/** The calling codes a guest of this event type may give a number for. Null when they aren't asked at all. */
export async function offered(env: Env, user: User, et: EventType): Promise<string[] | null> {
  if (!textsOn(env) || et.team_id) return null;
  const row = await env.DB.prepare(`SELECT s.countries FROM sms_connections s WHERE s.user_id = ?1 AND s.countries <> '[]' AND EXISTS (SELECT 1 FROM workflows w
      WHERE w.user_id = ?1 AND w.channel = 'text' AND w.active = 1 AND (w.event_type_ids IS NULL OR ?2 IN (SELECT value FROM json_each(w.event_type_ids))))`).bind(user.id, et.id).first<{ countries: string }>();
  return row && (await inPlan(env, user)) ? JSON.parse(row.countries) : null;
}

/** What the guest reads next to the box, kept with their yes. */
export const consentWords = (user: User) => say("Text me a reminder before this meeting. {name} sends it to this number. Message and data rates may apply. Reply STOP to end them.", { name: user.name });

/** Refuses a booking whose number can't be right, before anything is booked. A guest who gave none, or didn't tick, books as usual. */
export function checkAsk(a: { text_ok?: unknown; text_phone?: unknown }) {
  need(a.text_ok !== true || PHONE.test(cleanPhone(a.text_phone)), "Enter your mobile number with its country code, such as +14155550123.");
}

/** Keeps a guest's yes for the meetings they just booked. Without the tick, or for a country that isn't on, nothing is kept and no text goes. */
export async function keepYes(env: Env, user: User, et: EventType, bookingIds: string[], a: { text_ok?: unknown; text_phone?: unknown }, lang?: string | null) {
  const phone = cleanPhone(a.text_phone);
  if (a.text_ok !== true || !PHONE.test(phone) || !bookingIds.length) return false;
  const codes = await offered(env, user, et);
  if (!codes?.some((c) => phone.startsWith(c))) return false;
  const now = Date.now(), wording = inLang(lang ?? "en", () => consentWords(user));
  await env.DB.batch([
    ...bookingIds.map((id) => env.DB.prepare("INSERT OR REPLACE INTO text_consents (booking_id, user_id, phone, consent_at, wording) SELECT id, user_id, ?, ?, ? FROM bookings WHERE id = ? AND user_id = ?").bind(phone, now, wording, id, user.id)),
    // Ticking the box again is the guest saying yes again.
    env.DB.prepare("DELETE FROM sms_stops WHERE user_id = ? AND phone = ?").bind(user.id, phone),
  ]);
  return true;
}

/* Good manners */

const minuteOfDay = (at: number, timeZone: string) => {
  const p = new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  return Number(p.find((x) => x.type === "hour")!.value) * 60 + Number(p.find((x) => x.type === "minute")!.value);
};
const tzOr = (tz: string | null | undefined, fallback: string) => { try { new Intl.DateTimeFormat("en-US", { timeZone: tz || fallback }); return tz || fallback; } catch { return fallback; } };
export const polite = (at: number, tz: string) => { const m = minuteOfDay(at, tz); return m >= DAY_START && m < DAY_END; };
/** The moment a text goes. One that would land at night goes the evening before, never later. */
export function politeAt(at: number, tz: string) {
  // More than once, since the night a clock goes back is an hour longer than it looks.
  let t = at;
  for (let i = 0; i < 3 && !polite(t, tz); i++) { const m = minuteOfDay(t, tz); t -= (m >= MOVED_TO ? m - MOVED_TO : m + 24 * 60 - MOVED_TO) * MIN; }
  // And the night it goes forward is an hour shorter, which would send it an hour sooner than it needs to go.
  const m = minuteOfDay(t, tz);
  return t !== at && m < MOVED_TO ? t + (MOVED_TO - m) * MIN : t;
}

/* Sending */

const done = (env: Env, key: string, set: { status: string; sid?: string | null; error?: string | null }, from = "status IN ('sending', 'unsure')") =>
  env.DB.prepare(`UPDATE text_messages SET status = ?, sid = COALESCE(?, sid), error = ?, updated_at = ? WHERE key = ? AND ${from}`).bind(set.status, set.sid ?? null, set.error ?? null, Date.now(), key).run();
const stop = (env: Env, userId: string, phone: string) => env.DB.prepare("INSERT OR IGNORE INTO sms_stops (user_id, phone, stopped_at) VALUES (?, ?, ?)").bind(userId, phone, Date.now()).run();

/** Hands one written-down text to Twilio and records what it said. No answer leaves it unsure, to be asked about next run. */
async function hand(env: Env, c: Conn, t: Pick<Text, "key" | "to_phone" | "body" | "user_id">, origin: string) {
  let r: Awaited<ReturnType<typeof twilio>>;
  try {
    r = await twilio(env, c, "/Messages.json", { To: t.to_phone, Body: t.body, ...(c.sender.startsWith("MG") ? { MessagingServiceSid: c.sender } : { From: c.sender }),
      ...(/^https:/.test(origin) ? { StatusCallback: `${origin}/sms/events/${c.hook_key}` } : {}) });
  } catch (e) { console.error("text not answered", t.key, e); return done(env, t.key, { status: "unsure" }); }
  if (r.status >= 500 || r.status === 429) return done(env, t.key, { status: "unsure" });
  if (r.status >= 400 || typeof r.body.sid !== "string") {
    if (r.body.code === UNSUBSCRIBED) await stop(env, t.user_id, t.to_phone);
    return done(env, t.key, { status: "failed", error: r.body.code === UNSUBSCRIBED ? "This number asked Twilio to stop texts" : r.status === 401 ? "Twilio refused your key. Connect it again in Settings." : String(r.body.message ?? "Twilio refused it").slice(0, 200) });
  }
  return done(env, t.key, { status: "sent", sid: r.body.sid });
}

/** Whether a reminder should still go now: the meeting is still on at that time, hasn't started, and it isn't night for the guest. */
async function stillDue(env: Env, t: Text, now: number) {
  const b = await env.DB.prepare(`SELECT b.start_utc, b.scheduled_at, b.guest_tz, b.origin, u.timezone FROM bookings b JOIN users u ON u.id = b.user_id JOIN text_consents c ON c.booking_id = b.id
      WHERE b.id = ? AND b.status = 'confirmed' AND b.erased_at IS NULL AND b.start_utc > ? AND NOT EXISTS (SELECT 1 FROM sms_stops s WHERE s.user_id = b.user_id AND s.phone = c.phone)`).bind(t.booking_id, now)
    .first<{ start_utc: number; scheduled_at: number; guest_tz: string | null; origin: string | null; timezone: string }>();
  return b && t.key.endsWith(`:${b.start_utc}:${b.scheduled_at}`) && polite(now, tzOr(b.guest_tz, b.timezone)) ? b : null;
}

/** Texts Twilio never answered about. It's asked whether it has them before anything is sent again. */
async function settle(env: Env, now: number) {
  const open = (await env.DB.prepare("SELECT * FROM text_messages WHERE (status = 'unsure' OR (status = 'sending' AND updated_at < ?)) ORDER BY updated_at LIMIT ?").bind(now - 2 * MIN, MAX_RUN).all<Text>()).results;
  for (const t of open) {
    const c = await connOf(env, t.user_id);
    if (!c) { await done(env, t.key, { status: "failed", error: "Twilio was disconnected" }); continue; }
    // shortcut: the last 100 texts to this number, matched on their words, since Twilio takes no reference of ours. Enough unless one number gets over 100 texts between two runs.
    const had = await twilio(env, c, `/Messages.json?To=${encodeURIComponent(t.to_phone)}&PageSize=100`).catch(() => null);
    const same = had?.status === 200 && Array.isArray(had.body.messages) ? had.body.messages.find((m: any) => m.body === t.body && Date.parse(m.date_created) >= t.created_at - 5 * MIN) : null;
    if (same) await done(env, t.key, { status: ["delivered"].includes(same.status) ? "delivered" : ["failed", "undelivered"].includes(same.status) ? "failed" : "sent", sid: same.sid, error: same.error_code ? `Twilio error ${same.error_code}` : null });
    else if (had?.status !== 200) { if (now - t.created_at > HOUR) await done(env, t.key, { status: "failed", error: "Twilio didn't answer" }); else await env.DB.prepare("UPDATE text_messages SET updated_at = ? WHERE key = ?").bind(now, t.key).run(); }
    else {
      // Twilio doesn't have it, so it's safe to send, if it still should go. Claimed again first, so two runs can't both retry.
      const b = t.tries < 3 ? await stillDue(env, t, now) : null;
      if (!b) { await done(env, t.key, { status: "failed", error: "Twilio didn't answer" }); continue; }
      const mine = await env.DB.prepare("UPDATE text_messages SET status = 'sending', tries = tries + 1, updated_at = ? WHERE key = ? AND tries = ? AND updated_at = ?").bind(now, t.key, t.tries, t.updated_at).run();
      if (mine.meta.changes === 1) await hand(env, c, t, b.origin ?? "");
    }
  }
}

/** Tells the owner once a month that their cap was reached. Emails go on as before. */
async function tellCapped(env: Env, user: User, c: Conn, month: number) {
  if (!emailOn(env) || !user.email) return;
  const home = env.APP_URL ? new URL(env.APP_URL).origin : "";
  const mail: Mail = { to: user.email, subject: "Your text reminders have paused for this month", ...render("Your text reminders have paused", `You set a limit of ${c.monthly_cap} texts a month, and this month has reached it.`,
    [{ heading: "What happens now", lines: ["No more texts go out until next month.", "Emails to your guests carry on as before.", "Raise the limit in Settings and texts start again."], ...(home ? { link: { label: "Open Settings", url: home + "/dashboard#settings" } } : {}) }],
    "Texts that already went aren't affected.") };
  await env.DB.prepare("INSERT OR IGNORE INTO emails (id, booking_id, to_addr, mail, next_at, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(`text_cap:${user.id}:${month}`, user.id, mail.to, JSON.stringify(mail), Date.now(), Date.now()).run();
}

type Due = { w: string; body: string; offset_min: number; b: string; start_utc: number; scheduled_at: number; guest_tz: string | null; guest_lang: string | null; guest_name: string; guest_email: string; meet_url: string | null; location: string | null;
  origin: string | null; title: string; phone: string; u: string; at: number };

/** Sends the text reminders that are due. The key holds the meeting time and when it was set, so each goes once per time and a move starts over. */
export async function sendDue(env: Env, now = Date.now()) {
  if (!textsOn(env)) return;
  await settle(env, now).catch((e) => console.error("texts not settled", e));
  const users = new Map<string, { user: User; conn: Conn; month: number; ok: boolean } | null>();
  /** Owners who can't send in this run: no account or plan, or the month is full. Later pages leave them out. */
  const skip: string[] = [];
  let sent = 0, after: [number, string, string] = [0, "", ""];
  // A text not due yet can only go now if it's moved off the night, so only for a guest whose clock says between MOVED_TO and DAY_END.
  const zones = (await env.DB.prepare(`SELECT DISTINCT COALESCE(b.guest_tz, '') AS g, u.timezone AS o
      FROM workflows w JOIN sms_connections s ON s.user_id = w.user_id JOIN users u ON u.id = w.user_id CROSS JOIN bookings b INDEXED BY bookings_user_time
      WHERE w.active = 1 AND w.channel = 'text' AND b.user_id = w.user_id AND b.status = 'confirmed'
        AND b.start_utc > ?1 + w.offset_min * 60000 AND b.start_utc <= ?1 + w.offset_min * 60000 + ${12 * HOUR}`).bind(now).all<{ g: string; o: string }>()).results;
  const evening = zones.filter(({ g, o }) => { const m = minuteOfDay(now, tzOr(g, o)); return m >= MOVED_TO && m < DAY_END; }).map(({ g, o }) => `${g} ${o}`);
  // Paged by the moment each is meant to go, so ones that can't go yet, or at all, never keep another owner's from being read.
  while (sent < MAX_RUN) {
    // A reminder moved off the night can go up to 11 hours early, which the 12 hours above and in ?7 allow for.
    const due = (await env.DB.prepare(`SELECT w.id AS w, w.body, w.offset_min, b.id AS b, b.start_utc, b.scheduled_at, b.guest_tz, b.guest_lang, b.guest_name, b.guest_email, b.meet_url, b.location, b.origin, e.title, c.phone, w.user_id AS u,
          b.start_utc - w.offset_min * 60000 AS at
        FROM workflows w JOIN sms_connections s ON s.user_id = w.user_id JOIN users u ON u.id = w.user_id CROSS JOIN bookings b INDEXED BY bookings_user_time JOIN text_consents c ON c.booking_id = b.id JOIN event_types e ON e.id = b.event_type_id
        WHERE w.active = 1 AND w.channel = 'text' AND b.user_id = w.user_id AND b.status = 'confirmed' AND b.erased_at IS NULL AND e.team_id IS NULL
          AND b.start_utc > ?1 AND b.start_utc <= ?1 + w.offset_min * 60000 + ?7
          AND (b.start_utc <= ?1 + w.offset_min * 60000 OR COALESCE(b.guest_tz, '') || ' ' || u.timezone IN (SELECT value FROM json_each(?6)))
          -- Someone who books later than the moment has only just read the details.
          AND b.scheduled_at < b.start_utc - w.offset_min * 60000 AND b.start_utc - w.offset_min * 60000 >= w.since
          AND (w.event_type_ids IS NULL OR b.event_type_id IN (SELECT value FROM json_each(w.event_type_ids)))
          AND EXISTS (SELECT 1 FROM json_each(s.countries) k WHERE instr(c.phone, k.value) = 1)
          AND NOT EXISTS (SELECT 1 FROM text_messages m WHERE m.key = 'txt:' || w.id || ':' || b.id || ':' || b.start_utc || ':' || b.scheduled_at)
          AND NOT EXISTS (SELECT 1 FROM sms_stops x WHERE x.user_id = w.user_id AND x.phone = c.phone)
          AND w.user_id NOT IN (SELECT value FROM json_each(?2))
          AND (b.start_utc - w.offset_min * 60000, b.id, w.id) > (?3, ?4, ?5)
        ORDER BY at, b.id, w.id LIMIT ${PAGE}`).bind(now, JSON.stringify(skip), ...after, JSON.stringify(evening), evening.length ? 12 * HOUR : 0).all<Due>()).results;
    for (const d of due) {
      if (sent >= MAX_RUN) break;
      if (!users.has(d.u)) {
        const [user, conn] = await Promise.all([env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(d.u).first<User>(), connOf(env, d.u)]);
        users.set(d.u, user && conn && (await inPlan(env, user)) ? { user, conn, month: monthStart(user.timezone, now), ok: true } : null);
        if (!users.get(d.u)) skip.push(d.u);
      }
      const o = users.get(d.u);
      if (!o?.ok) continue;
      const tz = tzOr(d.guest_tz, o.user.timezone);
      // politeAt only ever moves a text earlier, so one already due needs no working out.
      if ((d.at > now && politeAt(d.at, tz) > now) || !polite(now, tz)) continue;
      const key = `txt:${d.w}:${d.b}:${d.start_utc}:${d.scheduled_at}`, site = await guestSite(env, d.u, d.origin ?? "");
      const b = { ...d, end_utc: d.start_utc, location: JSON.parse(d.location ?? "null"), site } as unknown as Booking & { site: string };
      const body = inLang(d.guest_lang ?? "en", () => fillText(d.body, o.user, d.title, b, `${site}/manage/x`)).replace("/manage/x", "/manage/" + await manageToken(linkKey(env)!, d.b));
      // Written down first, and only while the month has room. Whoever writes it sends it.
      const mine = await env.DB.prepare(`INSERT OR IGNORE INTO text_messages (key, booking_id, user_id, workflow_id, to_phone, body, status, created_at, updated_at)
          SELECT ?, ?, ?, ?, ?, ?, 'sending', ?, ? WHERE (SELECT COUNT(*) FROM text_messages WHERE user_id = ? AND created_at >= ? AND ${COUNTS}) < ?`)
        .bind(key, d.b, d.u, d.w, d.phone, body, now, now, d.u, o.month, o.conn.monthly_cap).run();
      if (mine.meta.changes !== 1) {
        // Either another run has it, or the month is full.
        if (!(await env.DB.prepare("SELECT 1 FROM text_messages WHERE key = ?").bind(key).first())) { o.ok = false; skip.push(d.u); await tellCapped(env, o.user, o.conn, o.month); }
        continue;
      }
      sent++;
      await hand(env, o.conn, { key, to_phone: d.phone, body, user_id: d.u }, d.origin ?? "");
    }
    const last = due.at(-1);
    if (due.length < PAGE || !last) return;
    after = [last.at, last.b, last.w];
  }
}

/* Hearing from Twilio */

/** Twilio signs each message with the owner's Auth Token: the address it called, then every field in name order. */
async function signedBy(token: string, url: string, form: URLSearchParams, signature: string) {
  const data = url + [...new Set(form.keys())].sort().map((k) => k + form.getAll(k).join("")).join("");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(token), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const want = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)))));
  let diff = want.length ^ signature.length;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ (signature.charCodeAt(i) || 0);
  return diff === 0;
}

/** A delivery report, or a guest's reply. Anything not signed with that owner's token is refused. */
export async function receive(env: Env, req: Request, hookKey: string) {
  const c = textsOn(env) ? await env.DB.prepare("SELECT * FROM sms_connections WHERE hook_key = ?").bind(hookKey).first<Conn>() : null;
  const form = new URLSearchParams(await req.text());
  if (!c || !(await signedBy(await open(env, c.token), req.url, form, req.headers.get("x-twilio-signature") ?? ""))) return new Response("Not found", { status: 404 });
  const status = form.get("MessageStatus"), sid = form.get("MessageSid") ?? "", code = form.get("ErrorCode");
  if (status) {
    if (status === "delivered") await env.DB.prepare("UPDATE text_messages SET status = 'delivered', error = NULL, updated_at = ? WHERE sid = ? AND user_id = ?").bind(Date.now(), sid, c.user_id).run();
    else if (status === "failed" || status === "undelivered") {
      const t = await env.DB.prepare("UPDATE text_messages SET status = 'failed', error = ?, updated_at = ? WHERE sid = ? AND user_id = ? AND status <> 'delivered' RETURNING to_phone")
        .bind(Number(code) === UNSUBSCRIBED ? "This number asked Twilio to stop texts" : code ? `Twilio error ${code.slice(0, 10)}` : "Not delivered", Date.now(), sid, c.user_id).first<{ to_phone: string }>();
      if (t && Number(code) === UNSUBSCRIBED) await stop(env, c.user_id, t.to_phone);
    }
  } else {
    const from = cleanPhone(form.get("From")), word = (form.get("OptOutType") ?? form.get("Body") ?? "").trim().toUpperCase();
    if (PHONE.test(from) && STOPS.has(word)) await stop(env, c.user_id, from);
    else if (PHONE.test(from) && STARTS.has(word)) await env.DB.prepare("DELETE FROM sms_stops WHERE user_id = ? AND phone = ?").bind(c.user_id, from).run();
  }
  // An empty answer, so Twilio sends the guest nothing more on our behalf.
  return new Response("<Response/>", { headers: { "content-type": "text/xml" } });
}
