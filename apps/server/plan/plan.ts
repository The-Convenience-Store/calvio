// The owner's plan and limits. They come from the store's Platform, which keeps every plan detail;
// this app only names what it counts. Self-hosted copies have no Platform, so they have no limits.
import { offerTrial } from "../auth/auth.ts";
import { MONTH_BOOKINGS, monthStart, suspended, TYPES_USED, UserError, type Env, type Room, type User } from "../bookings/booking.ts";
import { MAX_ACCOUNTS, TABLES, tooMany, type Kind } from "../calendar/connections.ts";
import { localDay } from "../slots/slots.ts";
import { inTime } from "../platform/platform.ts";

/** What this app counts against a plan, and how it says each one. Docs list them in docs/plans.md. */
export const METERS = {
  event_types: ["event type", "event types"],
  bookings_per_month: ["new booking this month", "new bookings this month"],
  calendars: ["connected calendar account", "connected calendar accounts"],
  workflows: ["email of your own", "emails of your own"],
  routing_forms: ["routing form", "routing forms"],
} as const;
export type Meter = keyof typeof METERS;

export type Plan = { name: string | null; limits: Partial<Record<Meter, number>>; upgrade_url: string | null; /** Where the plan is changed or cancelled, and where a team's seats are. */ manage_url?: string; team_url?: string; /** Whether the plan comes with the owner's own web address. Not a meter: a plan that doesn't list it doesn't have it. */ own_address?: boolean; /** Platform's words, such as "trialing", and when the period or the trial ends. An answer kept before these were saved has neither. */ status?: string; period_end?: string; /** Whether the plan comes with text reminders, sent through the owner's own provider. Not a meter either. */ texts?: boolean };

const FRESH_MS = 5 * 60_000;
/** An owner back from changing their plan can ask again this soon. */
const REFRESH_MS = 30_000;
const RETRY_MS = 60_000;

/** The last answer as it's kept, marked while Platform isn't answering. */
type Kept = Plan & { down?: boolean; /** Platform still has a free trial to give them. */ trial_available?: boolean };

/** A plan writes unlimited as this or more, so screens and messages show no limit rather than the number. */
export const UNLIMITED = 1_000_000_000;

/** Only the meters this app counts, as whole numbers. One a plan leaves out is 0, never unlimited. */
function limitsFrom(given: Record<string, unknown> | undefined) {
  const limits: Plan["limits"] = {};
  for (const m of Object.keys(METERS) as Meter[]) {
    const n = given?.[m];
    const max = Number.isInteger(n) && (n as number) >= 0 ? (n as number) : 0;
    if (max < UNLIMITED) limits[m] = max;
  }
  return limits;
}

/** Asks under way, by the request's own owner, so no promise is shared between requests. */
const asking = new WeakMap<User, Promise<Plan | null>>();

/** The owner's plan, or null when this server has no plans (self-hosted). Cached for a few minutes per owner; `refresh` asks again sooner, unless Platform is down.
 * Wanted twice at once it's asked for once: a second ask that failed late would write over the first one's answer. */
export function planOf(env: Env, user: User, refresh = false): Promise<Plan | null> {
  if (refresh) return readPlan(env, user, true);
  let plan = asking.get(user);
  if (!plan) asking.set(user, (plan = readPlan(env, user, false).finally(() => asking.delete(user))));
  return plan;
}

async function readPlan(env: Env, user: User, refresh: boolean): Promise<Plan | null> {
  if (!env.ACCOUNT_URL || !env.PLATFORM) return null;
  const row = await env.DB.prepare("SELECT account_sub, plan_json, plan_at FROM users WHERE id = ?").bind(user.id)
    .first<{ account_sub: string | null; plan_json: string | null; plan_at: number }>();
  const cached = row?.plan_json ? (JSON.parse(row.plan_json) as Kept) : null;
  if (row && Date.now() - row.plan_at < (refresh && !cached?.down ? REFRESH_MS : FRESH_MS)) return cached;
  if (!row?.account_sub) return cached;
  const keep = (plan: Kept | null, at: number) =>
    env.DB.prepare("UPDATE users SET plan_json = ?, plan_at = ? WHERE id = ?").bind(plan && JSON.stringify(plan), at, user.id).run();
  try {
    const got = await inTime(env.PLATFORM.allowance(row.account_sub), 5_000);
    const id = got.plan === "none" ? null : got.plan;
    const plan: Kept = { name: id && id[0].toUpperCase() + id.slice(1), limits: limitsFrom(got.limits), upgrade_url: `${env.ACCOUNT_URL}/billing/checkout?app=${env.APP_ID}`,
      manage_url: `${env.ACCOUNT_URL}/billing/portal?app=${env.APP_ID}`, team_url: `${env.ACCOUNT_URL}/account/team?app=${env.APP_ID}`,
      own_address: Number(got.limits.custom_domains) >= 1, texts: Number(got.limits.text_reminders) >= 1, status: got.status, period_end: got.period?.end, trial_available: got.trialAvailable === true };
    await keep(plan, Date.now());
    return plan;
  } catch (e) {
    // The last plan it gave stands, else no limits: a limit is never worth a lost booking. A deleted account comes through the deleteUser hook.
    console.error("plan check failed", e);
    // Back off a minute so an outage doesn't add a timeout to every booking.
    const plan = cached && { ...cached, down: true };
    await keep(plan, Date.now() - FRESH_MS + RETRY_MS);
    return plan;
  }
}

/** How much of each meter the owner uses now. */
export async function usage(env: Env, user: User): Promise<Record<Meter, number>> {
  const n = (sql: string, ...args: unknown[]) => env.DB.prepare(sql).bind(...args).first<{ n: number }>().then((r) => r?.n ?? 0);
  const cal = (kind: Kind) => n(`SELECT COUNT(*) AS n FROM ${TABLES[kind]} WHERE user_id = ?`, user.id);
  const [event_types, bookings_per_month, google, caldav, outlook, workflows, routing_forms] = await Promise.all([
    n(`SELECT ${TYPES_USED} AS n`, user.id, user.id),
    n(`SELECT (${MONTH_BOOKINGS}) AS n`, user.id, monthStart(user.timezone)),
    cal("google"), cal("caldav"), cal("outlook"),
    n("SELECT COUNT(*) AS n FROM workflows WHERE user_id = ? AND active = 1", user.id),
    n("SELECT COUNT(*) AS n FROM forms WHERE user_id = ? AND active = 1", user.id),
  ]);
  return { event_types, bookings_per_month, calendars: google + caldav + outlook, workflows, routing_forms };
}

const guestsWait = (user: User) => new UserError(`${user.name} can't take new bookings right now. Try again later.`, 402);

/** The event types taking new bookings, or null when the plan has no limit on them: the ones the owner chose last, then their oldest.
 * One given by a team counts towards the team owner's plan, so it's live unless the team suspended them. */
export async function liveEventTypes(env: Env, user: User): Promise<Set<string> | null> {
  const off = `SELECT e.id FROM event_types e JOIN managed_types m ON m.id = e.managed_id JOIN users u ON u.id = e.user_id WHERE e.user_id = ?1 AND e.active = 1 AND ${suspended("m.team_id", "u")}`;
  const [plan, stopped] = await Promise.all([planOf(env, user), env.DB.prepare(off + " LIMIT 1").bind(user.id).first()]), max = plan?.limits.event_types;
  if (max === undefined && !stopped) return null;
  const rows = await env.DB.prepare(`SELECT id FROM (SELECT id FROM event_types WHERE user_id = ?1 AND active = 1 AND managed_id IS NULL ORDER BY kept_at IS NULL, kept_at DESC, rowid LIMIT ?2)
    UNION ALL SELECT id FROM event_types WHERE user_id = ?1 AND active = 1 AND managed_id IS NOT NULL AND id NOT IN (${off})`).bind(user.id, max ?? -1).all<{ id: string }>();
  return new Set(rows.results.map((r) => r.id));
}

/** Refuses a new booking of an event type that's paused. Bookings it already has can still be moved and cancelled. */
export async function needLive(env: Env, user: User, id: string, guest = false) {
  const live = await liveEventTypes(env, user);
  if (live && !live.has(id)) throw guest ? guestsWait(user)
    : await env.DB.prepare("SELECT 1 FROM event_types WHERE id = ? AND managed_id IS NOT NULL").bind(id).first() ? new UserError("This event type is paused while you're suspended from the team that gave it to you.", 403)
    : new UserError("This event type is paused on your plan. Keep it live in Event types, or see plans in Settings.", 402);
}

/** What a guest's booking needs from the owner's plan: a live event type, and room this month. */
export async function guestRoom(env: Env, user: User, et: { id: string }) {
  const room = needRoom(env, user, "bookings_per_month", { guest: true });
  // Asked together. A paused event type is said before a full month.
  const [live] = await Promise.allSettled([needLive(env, user, et.id, true), room]);
  if (live.status === "rejected") throw live.reason;
  return room;
}

/** Keeps an event type live. When the plan is full another one pauses, so this names the ones that did. */
export async function keepLive(env: Env, user: User, id: unknown) {
  const before = await liveEventTypes(env, user);
  const res = await env.DB.prepare("UPDATE event_types SET kept_at = ? WHERE id = ? AND user_id = ? AND active = 1").bind(Date.now(), String(id ?? ""), user.id).run();
  if (res.meta.changes !== 1) throw new UserError("No such event", 404);
  const after = await liveEventTypes(env, user), gone = [...(before ?? [])].filter((x) => after && !after.has(x));
  const titles = (await env.DB.prepare("SELECT title FROM event_types WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(gone)).all<{ title: string }>()).results.map((r) => r.title);
  return { live: !after || after.has(String(id)), now_paused: titles };
}

/** Refuses one more of `meter` when the plan is full. */
/** Returns the room left, for the insert to check again, since parallel requests can all pass this count. */
export async function needRoom(env: Env, user: User, meter: Meter, { guest = false } = {}): Promise<Room | undefined> {
  const plan = await planOf(env, user);
  const max = plan?.limits[meter];
  if (max === undefined) return;
  const full = guest ? guestsWait(user) : planFull(plan!, meter, max);
  if ((await usage(env, user))[meter] >= max) throw full;
  return { max, full };
}

function planFull(plan: Plan, meter: Meter, max: number) {
  const [one, many] = METERS[meter];
  return new UserError((max === 0 ? `Your plan doesn't include ${many}.` : `Your plan allows ${max} ${max === 1 ? one : many}.`) + (plan.upgrade_url ? " See plans in Settings to get more." : ""), 402);
}

/** Room for one more calendar account: the plan's limit, or the most any server allows. An owner who has one of this kind may be
 * reconnecting it, which is always allowed, and only signing in tells which account it is. So that's left to the save. */
export async function calendarRoom(env: Env, user: User, kind: Kind): Promise<Room> {
  const plan = await planOf(env, user), max = plan?.limits.calendars ?? MAX_ACCOUNTS;
  const room = max < MAX_ACCOUNTS ? { max, full: planFull(plan!, "calendars", max) } : { max: MAX_ACCOUNTS, full: tooMany() };
  const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${TABLES[kind]} WHERE user_id = ?`).bind(user.id).first<{ n: number }>();
  if (!n?.n && (await usage(env, user)).calendars >= room.max) throw room.full;
  return room;
}

/** Says so when the month's bookings are nearly used (four in five) or all used, since guests are turned away after that. */
function bookingsWarning(user: User, max: number | undefined, used: number) {
  if (!max || used < Math.ceil(max * 0.8)) return null;
  const day = new Date(localDay(Date.now(), user.timezone));
  const month = day.toISOString().slice(0, 7);
  const reset = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" }).format(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 1));
  return used >= max
    ? { level: "full" as const, month, title: "Your bookings are full this month", text: `Your plan's limit is ${max} new bookings a month. New guests are turned away until ${reset}.` }
    : { level: "near" as const, month, title: `You've used ${used} of ${max} new bookings this month`, text: `Once you reach ${max}, new guests are turned away until ${reset}.` };
}

/** The warning to email the owner after a new booking, or null. `key` is the same for one level, month and limit, so each is sent once. */
export async function limitWarning(env: Env, user: User) {
  const plan = await planOf(env, user), max = plan?.limits.bookings_per_month;
  if (!max) return null;
  const row = await env.DB.prepare(`SELECT (${MONTH_BOOKINGS}) AS n`).bind(user.id, monthStart(user.timezone)).first<{ n: number }>();
  const w = bookingsWarning(user, max, row?.n ?? 0);
  return w && { ...w, key: `limit:${w.level}:${user.id}:${w.month}:${max}`, upgrade_url: plan!.upgrade_url };
}

/** Asks again for a trial that never started, and gives the plan as it then stands. It holds the answer 2 seconds at most,
 * and not at all while Platform isn't answering. */
async function askForTrial(env: Env, user: User, plan: Plan | null) {
  const sub = (user as { account_sub?: string | null }).account_sub, kept = plan as Kept | null;
  if (!kept?.trial_available || kept.down || !sub) return plan;
  return inTime((async () => {
    await offerTrial(env, sub, user.id, 2_000);
    return planOf(env, user); // asks Platform again only if the trial started
  })(), 2_000).catch(() => plan);
}

/** The owner's plan with what they use, for Settings and the get_plan tool. `onScreen`: the owner is reading it on the dashboard,
 * the one place a missing trial is asked for: never in front of a guest, and not for an assistant's read-only tool. */
export async function planReport(env: Env, user: User, refresh = false, onScreen = false) {
  let plan = await planOf(env, user, refresh);
  if (onScreen) plan = await askForTrial(env, user, plan);
  if (!plan) return { plan: null, note: "This server has no plans or limits." };
  const [used, own] = await Promise.all([usage(env, user), env.DB.prepare("SELECT COUNT(*) AS n FROM event_types WHERE user_id = ? AND active = 1 AND managed_id IS NULL").bind(user.id).first<{ n: number }>()]);
  return {
    plan: plan.name, status: plan.status, period_end: plan.period_end, trial_available: (plan as Kept).trial_available, upgrade_url: plan.upgrade_url, manage_url: plan.manage_url, team_url: plan.team_url, warning: bookingsWarning(user, plan.limits.bookings_per_month, used.bookings_per_month),
    meters: (Object.keys(METERS) as Meter[]).map((m) => ({ meter: m, label: METERS[m][1], used: used[m], limit: plan.limits[m] ?? null,
      ...(m === "event_types" && { paused: Math.max(0, own!.n - (plan.limits[m] ?? Infinity)) }) })),
  };
}
