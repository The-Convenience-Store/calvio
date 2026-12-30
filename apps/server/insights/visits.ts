// Visits to booking pages, for their owner: daily totals by source. No cookie, and nothing kept on the guest's device.
import { getOwner } from "../auth/auth.ts";
import { isoDay, type Env } from "../bookings/booking.ts";
import { localDay } from "../slots/slots.ts";

const DAY = 86_400_000, SOON = 7 * DAY, KEEP_DAYS = 100, TAG_FROM = 5, SOURCES_A_DAY = 10;
/** New visits counted in a day on the whole server, unless VISITS_A_DAY says otherwise. Keeps counting from using up the database writes bookings need. */
const A_DAY = 2500;
/** With this much minimum notice (minutes) nothing is ever free in the next 7 days, so there's no number to give. */
const NEVER_SOON = 7 * 24 * 60;

/** The link a visit is to. ownerId and tz are whose page it is. */
export type Link = { id: string; minNotice: number; ownerId: string; tz: string };
/** What the page says about where the visit came from. It's a stranger's text. */
export type Seen = { tag?: unknown; site?: unknown };
type Add = { visits?: number; noTime?: number; picked?: number; booked?: number };

const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
function sourceOf(seen: Seen, here: string): [string, string] {
  const tag = typeof seen.tag === "string" && !seen.tag.includes("@") ? seen.tag.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(0, 40) : "";
  if (tag) return ["tag", tag];
  const site = typeof seen.site === "string" ? seen.site.toLowerCase() : "";
  return HOST.test(site) && site !== here ? ["site", site.slice(-40)] : ["direct", ""];
}

export const aDay = (env: Env) => env.VISITS_A_DAY === "off" ? Infinity : /^\d+$/.test(env.VISITS_A_DAY ?? "") ? Number(env.VISITS_A_DAY) : A_DAY;

const today = (link: Link) => localDay(Date.now(), link.tz) / DAY;

/** True once the day has its number of visits. From then on nothing about a visit is written: not the visit, the pick or the booking. */
async function stopped(env: Env, link: Link) {
  const most = aDay(env);
  if (most === Infinity) return false;
  return ((await env.DB.prepare("SELECT n FROM visit_days WHERE day = ?").bind(today(link)).first<{ n: number }>())?.n ?? 0) >= most;
}

/** Takes one of the day's places, in one statement, so visits that arrive together can't pass the number. */
async function claim(env: Env, link: Link) {
  const most = aDay(env);
  return most === Infinity || !!await env.DB.prepare("INSERT INTO visit_days (day, n) VALUES (?1, 1) ON CONFLICT(day) DO UPDATE SET n = n + 1 WHERE n < ?2 RETURNING n").bind(today(link), most).first();
}

// The cap on tags and sites is decided inside the one statement, so calls at the same moment can't pass it.
async function add(db: D1Database, link: Link, [kind, source]: [string, string], n: Add) {
  await db.prepare(`INSERT INTO visits (event_type_id, day, kind, source, visits, no_time, picked, booked)
    SELECT ?1, ?2, CASE WHEN room THEN ?3 ELSE 'other' END, CASE WHEN room THEN ?4 ELSE '' END, ?5, ?6, ?7, ?8 FROM (SELECT ?3 = 'direct'
      OR EXISTS (SELECT 1 FROM visits WHERE event_type_id = ?1 AND day = ?2 AND kind = ?3 AND source = ?4)
      OR (SELECT COUNT(*) FROM visits WHERE event_type_id = ?1 AND day = ?2 AND kind IN ('tag', 'site')) < ${SOURCES_A_DAY} AS room) WHERE true
    ON CONFLICT DO UPDATE SET visits = visits + excluded.visits, no_time = no_time + excluded.no_time, picked = picked + excluded.picked, booked = booked + excluded.booked`)
    .bind(link.id, localDay(Date.now(), link.tz) / DAY, kind, source, n.visits ?? 0, n.noTime ?? 0, n.picked ?? 0, n.booked ?? 0).run();
}

/** The owner looking at their own page, signed in, in this browser. A team link has several: every host. */
async function own(env: Env, req: Request, link: Link) {
  const me = req.headers.has("cookie") ? await getOwner(req, env) : null;
  return !!me && (me.id === link.ownerId || !!await env.DB.prepare("SELECT 1 FROM event_type_hosts WHERE event_type_id = ? AND user_id = ?").bind(link.id, me.id).first());
}

/**
 * The page's message: it was seen (with the first free time, or "none"), or a time was picked. A reload within 30 minutes isn't
 * counted again, picked counts once a day and only after a visit from the same address, so there are never more picks than visits.
 */
export async function countStep(env: Env, req: Request, ip: string, link: Link, body: Seen & { step?: unknown; first?: unknown }) {
  const step = body.step === "picked" ? "picked" : "visit", db = env.DB;
  if (await stopped(env, link) || await own(env, req, link)) return;
  const key = (of: string) => `seen:${of}:${link.id}:${ip}`;
  if (step === "picked" && !await db.prepare("SELECT 1 FROM rate_limits WHERE key = ?").bind(key("visit")).first()) return;
  // Read before writing, so a reload writes nothing.
  // One statement, which writes nothing for a reload, however many arrive at once.
  const minutes = step === "picked" ? 1440 : 30, minute = Math.floor(Date.now() / 60_000);
  if (!await db.prepare("INSERT INTO rate_limits (key, n, at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET at = excluded.at WHERE at <> excluded.at RETURNING n")
    .bind(key(step), minute - (minute % minutes)).first()) return;
  if (step === "visit" && !await claim(env, link)) return;
  // A first time that isn't ahead of now says nothing either way.
  const now = Date.now(), first = body.first, noTime = link.minNotice < NEVER_SOON && (first === "none" || typeof first === "number" && first > now + SOON);
  await add(db, link, sourceOf(body, new URL(req.url).hostname), step === "picked" ? { picked: 1 } : { visits: 1, noTime: noTime ? 1 : 0 });
}

/** A booking made on the page itself. No reload rule: the booking limits already hold it. */
export async function countBooked(env: Env, req: Request, link: Link, seen: Seen) {
  if (!await stopped(env, link) && !await own(env, req, link)) await add(env.DB, link, sourceOf(seen, new URL(req.url).hostname), { booked: 1 });
}

/** Once a day is enough, and it reads the whole table. */
export async function pruneVisits(db: D1Database, now = Date.now()) {
  if (now % DAY >= 5 * 60_000) return;
  for (const table of ["visits", "visit_days"]) await db.prepare(`DELETE FROM ${table} WHERE day < ?`).bind(Math.floor(now / DAY) - KEEP_DAYS).run();
}

type Row = { event_type_id: string; kind: string; source: string; visits: number; no_time: number; picked: number; booked: number };

/** The totals for these links between two days (both as UTC midnight of the date, both included), each step capped at the one before. */
async function totals(db: D1Database, types: { id: string }[], from: number, to: number) {
  return (await db.prepare(`SELECT event_type_id, kind, source, SUM(visits) AS visits, SUM(no_time) AS no_time, SUM(picked) AS picked, SUM(booked) AS booked FROM visits
    WHERE event_type_id IN (SELECT value FROM json_each(?1)) AND day BETWEEN ?2 AND ?3 GROUP BY event_type_id, kind, source`)
    .bind(JSON.stringify(types.map((t) => t.id)), from / DAY, to / DAY).all<Row>()).results
    .map((r) => { const picked = Math.min(r.picked, r.visits); return { ...r, picked, booked: Math.min(r.booked, picked) }; });
}

/** What the owner is shown from those totals. A tag is named only from 5 visits, since a tag made for one person would say who came. */
function shape(rows: Row[], types: { id: string; min_notice: number }[]) {
  const sum = (list: Row[], key: "visits" | "no_time" | "picked" | "booked") => list.reduce((t, r) => t + r[key], 0);
  const hidden = new Set(types.filter((t) => t.min_notice >= NEVER_SOON).map((t) => t.id));
  const counts = (list: Row[], none: boolean) => ({ total: sum(list, "visits"), picked_time: sum(list, "picked"), booked: sum(list, "booked"), no_free_time: none ? null : sum(list.filter((r) => !hidden.has(r.event_type_id)), "no_time") });

  const named = new Map<string, Row[]>(), shown = new Map<string, { kind: string; name: string | null; list: Row[] }>();
  for (const r of rows) named.set(r.kind + " " + r.source, [...named.get(r.kind + " " + r.source) ?? [], r]);
  for (const list of named.values()) {
    const { kind: was, source } = list[0]!, kind = was === "tag" && sum(list, "visits") < TAG_FROM ? "other" : was, name = kind === "tag" || kind === "site" ? source : null;
    // One line for a name, whether the page saw it as a site or a link carried it.
    // A space can't be in a name, so direct and other never meet a source called that.
    const as = name ?? " " + kind, at = shown.get(as) ?? { kind, name, list: [] };
    if (kind === "site") at.kind = kind;
    at.list.push(...list);
    shown.set(as, at);
  }
  return {
    all: { ...counts(rows, types.length > 0 && hidden.size === types.length), sources: [...shown.values()].map((s) => ({ kind: s.kind, name: s.name, visits: sum(s.list, "visits"), picked_time: sum(s.list, "picked"), booked: sum(s.list, "booked") }))
      .filter((s) => s.visits).sort((a, b) => b.visits - a.visits || String(a.name).localeCompare(String(b.name))) },
    of: (id: string) => counts(rows.filter((r) => r.event_type_id === id), hidden.has(id)),
  };
}

export async function visitReport(db: D1Database, types: { id: string; min_notice: number }[], from: number, to: number, most = Infinity) {
  const shown = shape(await totals(db, types, from, to), types);
  // The days counting stopped on, from the day's count. The number is the server's, whoever's links were asked for.
  const full = most === Infinity || !most ? [] : (await db.prepare("SELECT day FROM visit_days WHERE day BETWEEN ? AND ? AND n >= ? ORDER BY day").bind(from / DAY, to / DAY, most).all<{ day: number }>()).results;
  return { ...shown, stopped: full.map((r) => isoDay(r.day * DAY)) };
}

/** For the account export: each event type over everything that's kept, under the same rules as the screen. Asked for all of them at once. */
export async function visitExport(db: D1Database, ownerId: string) {
  const types = (await db.prepare("SELECT id, min_notice FROM event_types WHERE user_id = ? ORDER BY rowid").bind(ownerId).all<{ id: string; min_notice: number }>()).results;
  const today = Math.floor(Date.now() / DAY) * DAY, rows = await totals(db, types, today - KEEP_DAYS * DAY, today + DAY);
  return types.map((t) => ({ event_type_id: t.id, ...shape(rows.filter((r) => r.event_type_id === t.id), [t]).all })).filter((v) => v.total);
}
