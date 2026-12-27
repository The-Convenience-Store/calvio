// Event types a team's admin gives to members. Each member gets an ordinary event type under their own link, with their own hours,
// calendar and plan. The admin's settings are kept in managed_types, and what they lock follows every change.
import * as B from "../bookings/booking.ts";
import { need, suspended, UserError, type Env, type EventType, type User } from "../bookings/booking.ts";
import { hosted } from "../auth/auth.ts";
import { LOCKS, LOCK_KEYS, type Lock } from "../shared/locks.ts";
import { needRoom } from "../plan/plan.ts";
import { lacksPlace, pageFor, pickHosts, type TeamPage } from "./team-events.ts";
import { teamFor } from "./teams.ts";

/** The most members one is given to. The account service's teams are no bigger. */
const MAX_PEOPLE = 50;
type Fields = ReturnType<typeof B.sharedFields>;
type Row = { id: string; team_id: string; user_id: string; fields: string; locked: string; updated_at: number };
export type Managed = { page: TeamPage; row: Row; fields: Fields; locked: Lock[] };
type Input = Parameters<typeof B.sharedFields>[0] & { host_ids?: unknown; locked?: unknown; team_id?: unknown; mode?: unknown };
type Member = User & { suspended?: number } & { account_sub?: string | null };

const opened = (r: Row) => ({ row: r, fields: JSON.parse(r.fields) as Fields, locked: JSON.parse(r.locked) as Lock[] });
const memberId = (env: Env, u: Member) => (hosted(env) ? u.account_sub : u.id) ?? u.id;

function checkLocks(v: unknown): Lock[] {
  need(Array.isArray(v) && v.every((k) => LOCK_KEYS.includes(k)), "locked is a list of " + LOCK_KEYS.join(", "));
  return LOCK_KEYS.filter((k) => v.includes(k));
}

/** What someone still has to connect before guests can book this with them. */
async function needsOf(env: Env, u: User, f: { location: unknown }) {
  const place = await lacksPlace(env, u, (f.location as { kind?: string } | null)?.kind);
  return place ? [place] : [];
}

/** The shared event type with this id, for an admin of its team. Null when it's not one. */
export async function managedFor(env: Env, user: User, id: unknown): Promise<Managed | null> {
  const row = await env.DB.prepare("SELECT * FROM managed_types WHERE id = ?").bind(String(id ?? "")).first<Row>();
  return row && { page: await pageFor(env, await teamFor(env, user, row.team_id, true)), ...opened(row) };
}

/** Gives it to each person who doesn't have it. One who can't host it yet gets it hidden. */
async function give(env: Env, id: string, f: Fields, people: User[]) {
  for (const u of people) {
    const hidden = (await needsOf(env, u, f)).length > 0;
    for (let n = 1; ; n++) {
      const slug = n === 1 ? f.slug : f.slug.slice(0, 37) + "-" + n;
      try { await B.createEventType(env.DB, u, { ...f, slug, hidden } as Parameters<typeof B.createEventType>[2], true, true, true, undefined, null, id); break; } catch (e) {
        if (!(e instanceof B.SlugTaken) || n === 50) throw e;
      }
    }
  }
}

const holders = async (env: Env, id: string) =>
  (await env.DB.prepare(`SELECT u.*, ${suspended("(SELECT team_id FROM managed_types WHERE id = ?1)", "u")} AS suspended, e.id AS et_id, e.slug AS et_slug, e.hidden AS et_hidden, e.location AS et_location FROM event_types e JOIN users u ON u.id = e.user_id WHERE e.managed_id = ?1 AND e.active = 1 ORDER BY e.rowid`)
    .bind(id).all<Member & { et_id: string; et_slug: string; et_hidden: number; et_location: string }>()).results;

/** A team's shared event types, with who has each one, for its admins. */
export async function listManaged(env: Env, teamId: string) {
  const rows = (await env.DB.prepare("SELECT * FROM managed_types WHERE team_id = ? ORDER BY created_at, id").bind(teamId).all<Row>()).results.map(opened);
  return Promise.all(rows.map(async ({ row, fields, locked }) => ({ id: row.id, ...fields, active: 1, hidden: 0, team_id: teamId, mode: "each" as const, path: null, locked,
    hosts: await Promise.all((await holders(env, row.id)).map(async (h) => {
      const needs = await needsOf(env, h, { ...h, location: JSON.parse(h.et_location) });
      return { id: memberId(env, h), name: h.name, path: `/${h.handle}/${h.et_slug}`, ...(h.et_hidden ? { hidden: true } : {}), ...(h.suspended ? { suspended: true } : {}), ...(needs.length ? { needs } : {}) };
    })) })));
}

/** For a member's own list, who manages an event type, what they can't change and what they still have to connect. */
export async function managedInfo(env: Env, user: User, types: EventType[]) {
  const mine = types.filter((e) => e.managed_id);
  if (!mine.length) return new Map<string, { team: string; suspended?: true; locked: Lock[]; needs: string[]; places: string[] | null }>();
  const rows = new Map((await env.DB.prepare(`SELECT m.id, m.locked, r.places, p.name, ${suspended("m.team_id", "u")} AS off FROM managed_types m JOIN users u ON u.id = ?2 LEFT JOIN team_pages p ON p.team_id = m.team_id LEFT JOIN team_rules r ON r.team_id = m.team_id WHERE m.id IN (SELECT value FROM json_each(?1))`)
    .bind(JSON.stringify(mine.map((e) => e.managed_id)), user.id).all<{ id: string; locked: string; places: string | null; off: number; name: string | null }>()).results.map((r) => [r.id, r]));
  return new Map(await Promise.all(mine.map(async (e) => {
    const r = rows.get(e.managed_id!)!;
    return [e.id, { team: r.name ?? "your team", ...(r.off ? { suspended: true as const } : {}), locked: JSON.parse(r.locked) as Lock[], needs: await needsOf(env, user, e), places: JSON.parse(r.places ?? "null") as string[] | null }] as const;
  })));
}

export async function createManaged(env: Env, user: User, a: Input) {
  const page = await pageFor(env, await teamFor(env, user, a.team_id, true)), people = await pickHosts(env, page, a.host_ids, MAX_PEOPLE);
  const locked = checkLocks(a.locked ?? ["title", "minutes"]), room = await needRoom(env, page.owner, "event_types");
  const fields = B.sharedFields(a, null), id = "mt_" + crypto.randomUUID(), now = Date.now();
  await B.needPlace(env.DB, page.team_id, fields.location);
  const res = await env.DB.prepare(`INSERT INTO managed_types (id, team_id, user_id, fields, locked, created_at, updated_at) SELECT ?, ?, ?, ?, ?, ?, ? WHERE (${B.TYPES_USED}) < ?`)
    .bind(id, page.team_id, page.owner.id, JSON.stringify(fields), JSON.stringify(locked), now, now, page.owner.id, page.owner.id, Math.min(room?.max ?? B.MAX_EVENT_TYPES, B.MAX_EVENT_TYPES)).run();
  if (res.meta.changes !== 1) throw room && room.max <= B.MAX_EVENT_TYPES ? room.full : new UserError(`You can have up to ${B.MAX_EVENT_TYPES} event types`);
  await give(env, id, fields, people);
  return (await listManaged(env, page.team_id)).find((e) => e.id === id)!;
}

/** Changes it for everyone at once. People no longer in host_ids lose it, so without confirmed that only says who. */
export async function updateManaged(env: Env, user: User, { page, row, fields: cur, locked: was }: Managed, a: Input, confirmed: boolean) {
  need(a.mode === undefined || a.mode === "each", "One given to each member can't become a shared link. Make a new event type for that.");
  const people = a.host_ids === undefined ? null : await pickHosts(env, page, a.host_ids, MAX_PEOPLE), now = await holders(env, row.id);
  const gone = people ? now.filter((h) => !people.some((p) => p.id === h.id)) : [];
  if (gone.length && !confirmed) return { takes_away_from: gone.map((h) => h.name) };
  const locked = a.locked === undefined ? was : checkLocks(a.locked), next = B.sharedFields(a, cur);
  await B.needPlace(env.DB, page.team_id, next.location, cur.location);
  const at = Math.max(Date.now(), row.updated_at + 1), cols = locked.flatMap((k) => LOCKS[k][1] as readonly (keyof Fields)[]);
  const value = (k: keyof Fields) => { const v = next[k]; return k === "questions" || k === "location" ? JSON.stringify(v) : v && typeof v === "object" ? JSON.stringify(v) : v; };
  const own = "managed_id = ? AND active = 1";
  await env.DB.batch([
    env.DB.prepare("UPDATE managed_types SET fields = ?, locked = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(next), JSON.stringify(locked), at, row.id),
    ...(cols.length ? [env.DB.prepare(`UPDATE event_types SET ${cols.map((k) => k + " = ?").join(", ")} WHERE ${own}`).bind(...cols.map(value), row.id)] : []),
    // Never locked, but the admin's page says what guests will see, so moving the switch moves every copy's.
    ...(next.hide_guests !== Boolean(cur.hide_guests) ? [env.DB.prepare(`UPDATE event_types SET hide_guests = ? WHERE ${own}`).bind(Number(next.hide_guests), row.id)] : []),
    ...(locked.includes("confirm") ? [env.DB.prepare(`UPDATE event_types SET release_since = CASE WHEN release_hours IS NULL THEN NULL ELSE COALESCE(release_since, ?) END WHERE ${own}`).bind(at, row.id),
      env.DB.prepare(`UPDATE bookings SET release_at = NULL WHERE release_at IS NOT NULL AND event_type_id IN (SELECT id FROM event_types WHERE ${own} AND release_hours IS NULL)`).bind(row.id)] : []),
  ]);
  if (gone.length) await env.DB.batch(gone.flatMap((h) => takeBack(env, "managed_id = ? AND user_id = ?", row.id, h.id)));
  if (people) await give(env, row.id, next, people);
  // A new place can need an account someone hasn't connected.
  if (locked.includes("location") && JSON.stringify(next.location) !== JSON.stringify(cur.location)) {
    const list = await holders(env, row.id), needs = await Promise.all(list.map((h) => needsOf(env, h, { ...h, location: JSON.parse(h.et_location) })));
    const hide = list.filter((_, i) => needs[i].length).map((h) => h.et_id);
    if (hide.length) await env.DB.prepare("UPDATE event_types SET hidden = 1 WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(hide)).run();
  }
  return (await listManaged(env, page.team_id)).find((e) => e.id === row.id)!;
}

export async function deleteManaged(env: Env, { row, fields }: Managed, confirmed: boolean) {
  if (!confirmed) return { delete: fields.title, takes_away_from: (await holders(env, row.id)).map((h) => h.name) };
  await env.DB.batch([...takeBack(env, "managed_id = ?", row.id), env.DB.prepare("DELETE FROM managed_types WHERE id = ?").bind(row.id)]);
  return { id: row.id, deleted: true };
}

/** Takes copies back. Their bookings stay. */
export const takeBack = (env: Env, where: string, ...args: unknown[]) => [
  env.DB.prepare(`DELETE FROM once_links WHERE used_at IS NULL AND event_type_id IN (SELECT id FROM event_types WHERE ${where})`).bind(...args),
  env.DB.prepare(`UPDATE polls SET status = 'closed', closed_at = ? WHERE status = 'open' AND event_type_id IN (SELECT id FROM event_types WHERE ${where})`).bind(Date.now(), ...args),
  env.DB.prepare(`UPDATE event_types SET slug = CASE WHEN active = 1 THEN slug || '~' || substr(id, 4, 8) ELSE slug END, active = 0, managed_id = NULL WHERE ${where}`).bind(...args)];
/** Copies that came from a team. */
export const OF_TEAM = "managed_id IN (SELECT id FROM managed_types WHERE team_id = ?)";
