// Visits to booking pages, for their owner: daily totals by source. No cookie, and nothing kept on the guest's device.
import { getOwner } from "../auth/auth.ts";
import type { Env } from "../bookings/booking.ts";
import { localDay } from "../slots/slots.ts";
import { ask } from "../rust/engine.ts";
import type { Shown } from "./report.ts";

const DAY = 86_400_000, SOON = 7 * DAY, KEEP_DAYS = 100, SOURCES_A_DAY = 10;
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

/** For the account export: each event type over everything that's kept, under the same rules as the screen. Asked for all of them at once. */
export const visitExport = (db: D1Database, ownerId: string) => ask<({ event_type_id: string } & Shown)[]>((rust) => rust.visit_export(db, ownerId, Date.now()));
