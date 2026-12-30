// Routing forms: a few questions on a public page, then each visitor goes to the right event type, a page or a message.
import { publicUrl } from "../mail/address.ts";
import { monthStart, need, siteOf, SLUG, uniqueSlug, type Env, type FromForm, type User } from "../bookings/booking.ts";
import { liveEventTypes, needRoom } from "../plan/plan.ts";
import { userByHandle } from "../account/profile.ts";
import { checkAnswers, checkQuestions, FORM_KINDS, type Answer, type Question } from "../events/questions.ts";
import { OPS, pickOutcome, type Action, type Condition, type Rule } from "../events/routing.ts";
import { queueFormHook } from "../hooks/webhooks.ts";

const MAX_FORMS = 50, MAX_RULES = 30, MAX_CONDITIONS = 10;
/** Past this many stored answers in a month a form still sends visitors on, but keeps nothing, so a script can't fill the database. */
const MAX_STORED = 5000;
export const PAGE = 50;
const DAY = 86_400_000;
/** How long a visitor's answers stay on their way into a booking. */
const USE_WITHIN = DAY;

type Row = { id: string; user_id: string; slug: string; title: string; fields: string; rules: string; fallback: string; active: number; created_at: number; updated_at: number };
export type Form = Omit<Row, "fields" | "rules" | "fallback"> & { fields: Question[]; rules: Rule[]; fallback: Action };
type Input = { slug?: unknown; title?: unknown; fields?: unknown; rules?: unknown; fallback?: unknown; active?: unknown };
type Targets = Map<string, { slug: string; title: string }>;

const parsed = (r: Row): Form => ({ ...r, fields: JSON.parse(r.fields), rules: JSON.parse(r.rules), fallback: JSON.parse(r.fallback) });
const text = (v: unknown, max: number, msg: string) => { const s = typeof v === "string" ? v.trim() : ""; need(s && s.length <= max, msg); return s; };

async function eventTypes(env: Env, user: User): Promise<Targets> {
  const rows = (await env.DB.prepare("SELECT id, slug, title FROM event_types WHERE user_id = ? AND team_id IS NULL AND active = 1").bind(user.id).all<{ id: string; slug: string; title: string }>()).results;
  return new Map(rows.map((r) => [r.id, r]));
}

function checkAction(v: any, env: Env, events: Targets): Action {
  if (v?.kind === "event") {
    need(events.has(v.event_type_id), "A rule or the last step sends people to an event type that isn't there. Pick another.");
    return { kind: "event", event_type_id: v.event_type_id };
  }
  if (v?.kind === "url") return { kind: "url", url: publicUrl(v.url, env, "Addresses for visitors").toString(), pass_answers: v.pass_answers === true };
  need(v?.kind === "message" || v?.kind === "disqualify", "Each rule and the last step must go to an event, a url, a message or disqualify");
  return { kind: v.kind, text: text(v.text, 1000, "Write the message to show, up to 1000 characters") };
}

function checkCondition(c: any, fields: Question[]): Condition {
  const f = fields.find((x) => x.id === c?.field);
  need(f, "A rule uses a question that isn't on the form");
  need(OPS[f.kind].includes(c.op), `"${f.label}" can be checked with ${OPS[f.kind].join(", ")}`);
  const value = (v: unknown) => {
    const s = text(typeof v === "number" ? String(v) : v, 200, `Say what to look for in "${f.label}", up to 200 characters`);
    need(f.kind !== "choice" || f.options!.some((o) => o.toLowerCase() === s.toLowerCase()), `"${s}" isn't one of the choices for "${f.label}"`);
    need(f.kind !== "number" || Number.isFinite(Number(s)), `Give a number to look for in "${f.label}"`);
    return s;
  };
  switch (c.op as Condition["op"]) {
    case "free_email": return { field: f.id, op: "free_email" };
    case "between": {
      const min = c.min ?? null, max = c.max ?? null;
      need([min, max].every((n) => n === null || Number.isFinite(n)) && (min !== null || max !== null), `Give a smallest number, a largest or both for "${f.label}"`);
      need(min === null || max === null || min <= max, `The smallest number for "${f.label}" is above the largest`);
      return { field: f.id, op: "between", min, max };
    }
    case "in": case "email_domain": {
      need(Array.isArray(c.value) && c.value.length >= 1 && c.value.length <= 50, `Give 1 to 50 things to look for in "${f.label}"`);
      const list: string[] = [...new Set<string>(c.value.map(value))];
      if (c.op === "in") return { field: f.id, op: "in", value: list };
      const domains = list.map((d) => d.toLowerCase().replace(/^@/, ""));
      for (const d of domains) need(/^[^\s@.]+(\.[^\s@.]+)+$/.test(d), `"${d}" isn't an email domain. Write it like example.com.`);
      return { field: f.id, op: "email_domain", value: domains };
    }
    default: return { field: f.id, op: c.op, value: value(c.value) };
  }
}

/** The questions, rules and last step together, since each rule names a question and most name an event type. */
export function checkRouting(env: Env, events: Targets, a: Input) {
  const fields = checkQuestions(a.fields, FORM_KINDS);
  need(fields.length, "Add at least one question");
  need(new Set(fields.map((f) => f.id)).size === fields.length, "Two questions have the same id");
  const rules = a.rules ?? [];
  need(Array.isArray(rules) && rules.length <= MAX_RULES, `Rules must be a list of up to ${MAX_RULES}`);
  return {
    fields, fallback: checkAction(a.fallback, env, events),
    rules: rules.map((r: any): Rule => {
      need(Array.isArray(r?.when) && r.when.length >= 1 && r.when.length <= MAX_CONDITIONS, `Each rule needs 1 to ${MAX_CONDITIONS} checks`);
      need(r.match === undefined || r.match === "all" || r.match === "any", "A rule's match must be all or any");
      return { match: r.match ?? "all", when: r.when.map((c: any) => checkCondition(c, fields)), then: checkAction(r.then, env, events) };
    }),
  };
}

const checkSlug = (v: unknown) => { need(typeof v === "string" && SLUG.test(v), "Slug must be lowercase letters, digits and dashes"); return v; };
const checkTitle = (v: unknown) => text(v, 100, "Title is required, up to 100 characters");

const shape = (env: Env, user: User, f: Form, events: Targets) => {
  const gone = [...f.rules.map((r) => r.then), f.fallback].filter((a) => a.kind === "event" && !events.has(a.event_type_id)).length;
  return { id: f.id, slug: f.slug, title: f.title, url: `${siteOf(env)}/${user.handle}/form/${f.slug}`, active: Boolean(f.active), fields: f.fields, rules: f.rules, fallback: f.fallback, created_at: f.created_at,
    // Visitors these would send there get the last step instead.
    ...(gone ? { deleted_event_types: gone } : {}) };
};

export async function formOf(env: Env, user: User, id: unknown) {
  const row = await env.DB.prepare("SELECT * FROM forms WHERE id = ? AND user_id = ?").bind(String(id ?? ""), user.id).first<Row>();
  need(row, "No such form", 404);
  return parsed(row);
}

export async function createForm(env: Env, user: User, a: Input) {
  const room = await needRoom(env, user, "routing_forms"), events = await eventTypes(env, user);
  const now = Date.now();
  const f: Form = { id: "form_" + crypto.randomUUID(), user_id: user.id, slug: checkSlug(a.slug), title: checkTitle(a.title), ...checkRouting(env, events, a), active: 1, created_at: now, updated_at: now };
  const res = await uniqueSlug(() => env.DB.prepare(`INSERT INTO forms (id, user_id, slug, title, fields, rules, fallback, active, created_at, updated_at) SELECT ?, ?, ?, ?, ?, ?, ?, 1, ?, ?
    WHERE (SELECT COUNT(*) FROM forms WHERE user_id = ?) < ? AND (? IS NULL OR (SELECT COUNT(*) FROM forms WHERE user_id = ? AND active = 1) < ?)`)
    .bind(f.id, user.id, f.slug, f.title, JSON.stringify(f.fields), JSON.stringify(f.rules), JSON.stringify(f.fallback), now, now, user.id, MAX_FORMS, room?.max ?? null, user.id, room?.max ?? null).run());
  // Two at once can both pass the plan's check above, so the insert has the last word.
  if (res.meta.changes !== 1) { await needRoom(env, user, "routing_forms"); need(false, `You can have up to ${MAX_FORMS} forms`); }
  return shape(env, user, f, events);
}

export async function updateForm(env: Env, user: User, a: Input & { id?: unknown }) {
  const cur = await formOf(env, user, a.id), events = await eventTypes(env, user);
  // Checked together, but only when one changes, so a form whose event type was deleted can still be renamed or turned off.
  const routed = a.fields !== undefined || a.rules !== undefined || a.fallback !== undefined ? checkRouting(env, events, { fields: a.fields ?? cur.fields, rules: a.rules ?? cur.rules, fallback: a.fallback ?? cur.fallback }) : {};
  need(a.active === undefined || typeof a.active === "boolean", "active must be true or false");
  const f: Form = { ...cur, ...routed, slug: a.slug === undefined ? cur.slug : checkSlug(a.slug), title: a.title === undefined ? cur.title : checkTitle(a.title), active: a.active === undefined ? cur.active : a.active ? 1 : 0 };
  const room = f.active && !cur.active ? await needRoom(env, user, "routing_forms") : undefined;
  const res = await uniqueSlug(() => env.DB.prepare(`UPDATE forms SET slug = ?, title = ?, fields = ?, rules = ?, fallback = ?, active = ?, updated_at = ? WHERE id = ? AND user_id = ?
    AND (? IS NULL OR (SELECT COUNT(*) FROM forms WHERE user_id = ? AND active = 1) < ?)`)
    .bind(f.slug, f.title, JSON.stringify(f.fields), JSON.stringify(f.rules), JSON.stringify(f.fallback), f.active, Date.now(), f.id, user.id, room?.max ?? null, user.id, room?.max ?? null).run());
  if (room && res.meta.changes !== 1) throw room.full;
  need(res.meta.changes === 1, "No such form", 404);
  return shape(env, user, f, events);
}

/** Without confirm it only says what would go. Bookings made from the form keep their copy of the answers. */
export async function deleteForm(env: Env, user: User, id: unknown, confirm: boolean) {
  const f = await formOf(env, user, id);
  const { n } = (await env.DB.prepare("SELECT COUNT(*) AS n FROM form_responses WHERE form_id = ?").bind(f.id).first<{ n: number }>())!;
  if (confirm) await env.DB.batch([env.DB.prepare("DELETE FROM form_responses WHERE form_id = ?").bind(f.id), env.DB.prepare("DELETE FROM forms WHERE id = ? AND user_id = ?").bind(f.id, user.id)]);
  return { id: f.id, title: f.title, responses: n, ...(confirm ? { deleted: true } : {}) };
}

export async function listForms(env: Env, user: User) {
  const [rows, counts, events] = await Promise.all([
    env.DB.prepare("SELECT * FROM forms WHERE user_id = ? ORDER BY created_at DESC").bind(user.id).all<Row>(),
    env.DB.prepare(`SELECT form_id, COUNT(*) AS n, COUNT(booking_id) AS booked FROM form_responses WHERE user_id = ? AND created_at >= ? GROUP BY form_id`).bind(user.id, monthStart(user.timezone)).all<{ form_id: string; n: number; booked: number }>(),
    eventTypes(env, user),
  ]);
  return rows.results.map((r) => {
    const c = counts.results.find((x) => x.form_id === r.id);
    return { ...shape(env, user, parsed(r), events), this_month: { responses: c?.n ?? 0, booked: c?.booked ?? 0 } };
  });
}

const SHOW = { booked: "AND booking_id IS NOT NULL", not_booked: "AND booking_id IS NULL AND outcome <> 'disqualified'", disqualified: "AND outcome = 'disqualified'" };

/** What visitors answered, newest first, a page at a time. */
export async function listResponses(env: Env, user: User, a: { form_id?: unknown; show?: unknown; offset?: unknown }) {
  const f = await formOf(env, user, a.form_id), skip = Math.max(0, Math.floor(Number(a.offset) || 0));
  need(a.show === undefined || Object.hasOwn(SHOW, String(a.show)), `show must be ${Object.keys(SHOW).join(", ")} or left out`);
  const rows = (await env.DB.prepare(`SELECT id, answers, outcome, target, booking_id, created_at FROM form_responses WHERE form_id = ? ${SHOW[a.show as keyof typeof SHOW] ?? ""} ORDER BY created_at DESC, id LIMIT ? OFFSET ?`)
    .bind(f.id, PAGE, skip).all<{ id: string; answers: string; outcome: string; target: string | null; booking_id: string | null; created_at: number }>()).results;
  return rows.map((r) => ({ ...r, answers: JSON.parse(r.answers) as Answer[] }));
}

const valuesOf = (fields: Question[], given: any): Record<string, string> => Object.fromEntries(fields.map((f) => [f.id, String(given?.[f.id] ?? "").trim()]));

async function route(env: Env, user: User, f: Pick<Form, "fields" | "rules" | "fallback">, given: unknown) {
  const answers = checkAnswers(f.fields, given);
  const [events, live] = await Promise.all([eventTypes(env, user), liveEventTypes(env, user)]);
  return { answers, events, ...pickOutcome(f.fields, f.rules, f.fallback, valuesOf(f.fields, given),
    // With nothing open at all, the form still leads there, so the guest is told that page takes no bookings.
    (id) => events.has(id) && (!live?.size || live.has(id))) };
}

/** Shown when the last step itself can't be used, since its event type was deleted or is paused. */
const NOWHERE = (user: User) => `Thanks for your answers. Ask ${user.name} how to book a time.`;

/** Where these answers would lead, for a saved form or one still being written. Stores nothing and tells nobody. */
export async function testForm(env: Env, user: User, a: Input & { id?: unknown; answers?: unknown }) {
  const base = a.id === undefined ? {} : await formOf(env, user, a.id);
  const f = checkRouting(env, await eventTypes(env, user), { fields: a.fields ?? (base as Form).fields, rules: a.rules ?? (base as Form).rules, fallback: a.fallback ?? (base as Form).fallback });
  const { action, rule, events } = await route(env, user, f, a.answers);
  return { matched_rule: rule === null ? null : rule + 1, goes_to: action?.kind === "event" ? { ...action, event_title: events.get(action.event_type_id)!.title } : action ?? { kind: "message", text: NOWHERE(user) } };
}

/** The form at a public address, or null. */
export async function findForm(env: Env, handle: string, slug: string) {
  const user = await userByHandle(env.DB, handle);
  const row = user && (await env.DB.prepare("SELECT * FROM forms WHERE user_id = ? AND slug = ?").bind(user.id, slug).first<Row>());
  return row ? { user, form: parsed(row) } : null;
}

/** The owner's address with the visitor's answers added, only when the owner asked for it. Long answers stay behind, as they don't fit in an address. */
function withAnswers(url: string, fields: Question[], given: Record<string, string>) {
  const u = new URL(url);
  const add = new URLSearchParams(fields.filter((f) => f.kind !== "long" && given[f.id]).map((f) => [f.label, given[f.id]])).toString();
  if (add) u.search = (u.search ? u.search + "&" : "?") + add;
  return u.toString();
}

/** A visitor sends a form: their answers are kept for the owner, and they're told where to go. */
export async function submitForm(env: Env, handle: string, slug: string, given: unknown): Promise<{ url: string; outside?: true } | { message: string }> {
  const found = await findForm(env, handle, slug);
  need(found?.form.active, "This form isn't taking answers any more", 404);
  const { user, form } = found, { answers, action, events } = await route(env, user, form, given);
  const outcome = action?.kind === "disqualify" ? "disqualified" : action?.kind ?? "message";
  const target = action?.kind === "event" ? action.event_type_id : action?.kind === "url" ? action.url : null;
  const id = "fr_" + crypto.randomUUID(), now = Date.now();
  const saved = await env.DB.prepare(`INSERT INTO form_responses (id, form_id, user_id, answers, outcome, target, created_at) SELECT ?, ?, ?, ?, ?, ?, ?
    WHERE (SELECT COUNT(*) FROM form_responses WHERE form_id = ? AND created_at >= ?) < ?`)
    .bind(id, form.id, user.id, JSON.stringify(answers), outcome, target, now, form.id, monthStart(user.timezone), MAX_STORED).run();
  const kept = saved.meta.changes === 1;
  if (kept) await queueFormHook(env, user.id, id, { form: { id: form.id, slug: form.slug, title: form.title }, response: { id, answers, outcome, target, created_at: new Date(now).toISOString() } });
  if (action?.kind === "event") return { url: `/${user.handle}/${events.get(action.event_type_id)!.slug}${kept ? "?r=" + id : ""}` };
  if (action?.kind === "url") return { url: action.pass_answers ? withAnswers(action.url, form.fields, valuesOf(form.fields, given)) : action.url, outside: true };
  return { message: action?.text ?? NOWHERE(user) };
}

/** A visitor's answers on their way into a booking of the event type the form sent them to: used once, within a day.
 * Null when they can't be used. The booking then goes ahead without them, as anyone can book that event type directly. */
export async function responseFor(env: Env, user: User, eventTypeId: string, id: unknown): Promise<FromForm | null> {
  if (typeof id !== "string" || !id.startsWith("fr_")) return null;
  const r = await env.DB.prepare("SELECT id, answers FROM form_responses WHERE id = ? AND user_id = ? AND outcome = 'event' AND target = ? AND booking_id IS NULL AND created_at > ?")
    .bind(id, user.id, eventTypeId, Date.now() - USE_WITHIN).first<{ id: string; answers: string }>();
  return r && { id: r.id, answers: JSON.parse(r.answers) };
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** What the booking page can fill in already: name, email, phone, and any question with the same words. */
export function prefill(r: FromForm, questions: Question[]) {
  const find = (ok: (a: Answer) => boolean) => r.answers.find(ok)?.answer ?? "";
  const answers = questions.flatMap((q) => { const v = find((a) => same(a.question, q.label)); try { return v && checkAnswers([q], { [q.id]: v }).length ? [[q.id, v]] : []; } catch { return []; } });
  return { id: r.id, name: find((a) => /^(your |full )*name$/i.test(a.question.trim())).slice(0, 100), email: find((a) => /^[^\s@]+@[^\s@]+$/.test(a.answer)), phone: find((a) => /phone|mobile/i.test(a.question)).slice(0, 30), answers: Object.fromEntries(answers) as Record<string, string> };
}

/** How many days answers from visitors who never booked are kept. */
export const keepDays = (env: Env) => (Number(env.FORM_RETENTION_DAYS) > 0 ? Number(env.FORM_RETENTION_DAYS) : 180);
/** Deletes those older than that, some at a time. */
export const tidyForms = (env: Env, now = Date.now()) => env.DB.prepare(
  "DELETE FROM form_responses WHERE id IN (SELECT id FROM form_responses WHERE booking_id IS NULL AND created_at < ? ORDER BY created_at LIMIT 500)").bind(now - keepDays(env) * DAY).run();

/** Every form and answer, for the owner's export. */
export async function allForms(env: Env, user: User) {
  const [forms, responses] = await Promise.all([
    env.DB.prepare("SELECT * FROM forms WHERE user_id = ? ORDER BY created_at").bind(user.id).all<Row>(),
    env.DB.prepare("SELECT id, form_id, answers, outcome, target, booking_id, created_at FROM form_responses WHERE user_id = ? ORDER BY created_at").bind(user.id).all<{ answers: string }>(),
  ]);
  return { forms: forms.results.map((r) => { const { user_id, ...f } = parsed(r); return f; }), form_responses: responses.results.map((r) => ({ ...r, answers: JSON.parse(r.answers) })) };
}
