// A team's shared booking links: its address, its event types and who hosts them. A booking belongs to one host, on their own
// calendar and plan. "round_robin" picks a free host for each one, "collective" finds a time when every host is free.
import { isBlocked } from "../bookings/blocked.ts";
import * as B from "../bookings/booking.ts";
import { need, suspended, UserError, type Env, type EventType, type User } from "../bookings/booking.ts";
import { hosted } from "../auth/auth.ts";
import { ownerCalendar, readyPlaces } from "../calendar/calendar.ts";
import { linkKey } from "../mail/email.ts";
import { listManaged, OF_TEAM, takeBack } from "./managed.ts";
import { liveEventTypes, needRoom } from "../plan/plan.ts";
import { checkHandle, handleHeld } from "../account/profile.ts";
import { ask, dropRules, rulesOf, teamFor, teamsOf, type Ref, type Role } from "./teams.ts";
import { say } from "../pages/words.ts";
import { zoomReady } from "../calendar/zoom.ts";

const MAX_HOSTS = 10, HOLD_DAYS = 90;
/** People are asked for again within a minute, and the last answer stands for a day when the account service can't be reached. */
const FRESH_MS = 50_000, KEEP_MS = 24 * 3_600_000;

type Page = { team_id: string; handle: string; name: string; owner_id: string; people: string | null; asked_at: number; answered_at: number };
/** A team as guests see it, with its owner. */
export type TeamPage = Page & { owner: User };

const pageRow = (env: Env, by: "team_id" | "handle", v: string) => env.DB.prepare(`SELECT * FROM team_pages WHERE ${by} = ?`).bind(v).first<Page>();
const userById = (env: Env, id: string) => env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<User>();

/** Asks who's in each hosted team that gives members event types, so someone who left there loses theirs even when nobody opens the team here. */
export async function checkTeams(env: Env) {
  if (!hosted(env)) return;
  const old = (await env.DB.prepare("SELECT * FROM team_pages p WHERE asked_at < ? AND EXISTS (SELECT 1 FROM managed_types m WHERE m.team_id = p.team_id) ORDER BY asked_at LIMIT 10").bind(Date.now() - 3_600_000).all<Page>()).results;
  await Promise.allSettled(old.map((p) => peopleNow(env, p)));
}

/** Account id to role for everyone in a hosted team. Null on a self-hosted server, where the team's own table says. */
async function peopleNow(env: Env, p: Page): Promise<Record<string, Role> | null> {
  if (!hosted(env)) return null;
  const now = Date.now(), last = p.people && now - p.answered_at < KEEP_MS ? JSON.parse(p.people) as Record<string, Role> : {};
  if (now - p.asked_at < FRESH_MS) return last;
  const left = (subs: string[]) => dropOthers(env, p.team_id, subs);
  const owner = await userById(env, p.owner_id);
  try {
    const got = await ask<{ members: { sub: string; role: Role }[] }>(env, owner!, "/teams/members", { team: p.team_id });
    const people = Object.fromEntries(got.members.map((m) => [m.sub, m.role]));
    await env.DB.prepare("UPDATE team_pages SET people = ?, asked_at = ?, answered_at = ? WHERE team_id = ?").bind(JSON.stringify(people), now, now, p.team_id).run();
    await left(Object.keys(people));
    return people;
  } catch (e) {
    // Its own word that the team is gone empties it. Otherwise it only waits, so an outage doesn't slow every guest down.
    const gone = e instanceof UserError && e.status === 404;
    await env.DB.prepare(`UPDATE team_pages SET asked_at = ?${gone ? ", people = NULL" : ""} WHERE team_id = ?`).bind(now, p.team_id).run();
    if (gone) await left([]);
    return gone ? {} : last;
  }
}
/** Takes back what the team gave to anyone who isn't in it any more. */
async function dropOthers(env: Env, teamId: string, subs: string[]) {
  const where = OF_TEAM + " AND user_id NOT IN (SELECT id FROM users WHERE account_sub IN (SELECT value FROM json_each(?)))", args = [teamId, JSON.stringify(subs)];
  if (await env.DB.prepare(`SELECT 1 FROM event_types WHERE ${where} LIMIT 1`).bind(...args).first()) await env.DB.batch(takeBack(env, where, ...args));
}

/** Who hosts an event type now, in order. Someone who left the team, is suspended or can only view it doesn't. */
async function hostsOf(env: Env, p: Page, etId: string, known?: Record<string, Role> | null) {
  const people = known === undefined ? await peopleNow(env, p) : known;
  const rows = (await env.DB.prepare(`SELECT u.* FROM event_type_hosts h JOIN users u ON u.id = h.user_id
    WHERE h.event_type_id = ?1 AND NOT ${suspended("?2", "u")} ${people ? "" : "AND EXISTS (SELECT 1 FROM team_members m WHERE m.team_id = ?2 AND m.user_id = u.id AND m.role <> 'read_only')"} ORDER BY h.position`)
    .bind(etId, p.team_id).all<User & { account_sub: string | null }>()).results;
  return people ? rows.filter((u) => u.account_sub && Object.hasOwn(people, u.account_sub) && people[u.account_sub] !== "read_only") : rows;
}

const typesOf = async (env: Env, teamId: string) =>
  (await env.DB.prepare("SELECT * FROM event_types WHERE team_id = ? AND active = 1 ORDER BY minutes, title").bind(teamId).all<EventType>()).results.map((e) => ({ ...e, slug: e.slug.split("~")[0], ...jsonOf(e) }));
const jsonOf = (e: EventType) => Object.fromEntries((["questions", "location", "after_booking", "write_calendar", "repeats"] as const).map((k) => [k, JSON.parse(String(e[k] ?? (k === "questions" ? "[]" : "null")))])) as Pick<EventType, "questions" | "location" | "after_booking" | "write_calendar" | "repeats">;

/* What guests see */

export async function findTeam(env: Env, handle: string): Promise<TeamPage | null> {
  const p = await pageRow(env, "handle", handle);
  return p && { ...p, owner: (await userById(env, p.owner_id))! };
}

/** The team in place of a person, for pages made for one. The owner's logo and colours are the team's. A team is made on purpose, so search engines may list it whether or not its owner has copied a link. */
export const asHost = (t: TeamPage): User => ({ ...t.owner, name: t.name, handle: "team/" + t.handle, welcome: "", photo_key: null, shared_at: 1 });

/** The event types a guest can pick on the team's page. */
export async function openTypes(env: Env, t: TeamPage) {
  const [types, live] = await Promise.all([typesOf(env, t.team_id), liveEventTypes(env, t.owner)]);
  return types.filter((e) => !e.hidden && (!live || live.has(e.id)));
}

/** A team event type from its link, with who hosts it. known is its team, when it is already read. */
export async function findTeamEvent(env: Env, handle: string, slug: string, known?: TeamPage) {
  const team = known ?? await findTeam(env, handle), et = team && (await typesOf(env, team.team_id)).find((e) => e.slug === slug);
  need(team && et, "No such event", 404);
  return { team, et, hosts: await hostsOf(env, team, et.id) };
}
type Found = Awaited<ReturnType<typeof findTeamEvent>>;

/** Who the guest will meet, for the booking page. */
export const whoHosts = ({ et, hosts }: { et: EventType; hosts: User[] }) => {
  const names = B.nameList(hosts.map((h) => h.name));
  return !names ? null : et.mode === "round_robin" && hosts.length > 1 ? say("You'll meet one of {names}", { names }) : say("With {names}", { names });
};

/** Open times. For a free host, any of them being open is enough, and one whose calendar can't be checked is left out unless nobody's can. exclude is a booking being moved. */
export async function teamSlots(env: Env, { et, hosts }: { et: EventType; hosts: User[] }, from: number, days: number, exclude = "") {
  if (!hosts.length) return [];
  const cal = ownerCalendar(env);
  if (et.mode === "collective") return (await B.sharedSlots(env.DB, cal, hosts, et, from, days, exclude)).slots;
  const all = await B.openSlotsOf(env.DB, cal, hosts.map((h): [User, EventType] => [h, et]), from, days, exclude);
  all.forEach((r, i) => { if (r.status === "rejected") console.error("team times: a host was left out", hosts[i].id, r.reason); });
  const open = all.flatMap((r) => r.status === "fulfilled" ? [r.value.slots] : []);
  if (!open.length) throw (all[0] as PromiseRejectedResult).reason;
  return [...new Set(open.flat())].sort((a, b) => a - b);
}

/** Whose turn it is: the fewest bookings for this team this month, then the order they were chosen in. */
async function inTurn(env: Env, { team, hosts }: { team: Pick<TeamPage, "team_id" | "owner">; hosts: User[] }) {
  // By host, and +status: looked up by status, this read every booking anybody had ever made.
  const rows = (await env.DB.prepare(`SELECT b.user_id AS id, COUNT(*) AS n FROM bookings b JOIN event_types e ON e.id = b.event_type_id
    WHERE b.user_id IN (SELECT value FROM json_each(?)) AND b.created_at >= ? AND e.team_id = ? AND +b.status IN ('confirmed', 'pending') GROUP BY b.user_id`)
    .bind(B.idsOf(hosts), B.monthStart(team.owner.timezone), team.team_id).all<{ id: string; n: number }>()).results;
  const of = new Map(rows.map((r) => [r.id, r.n])), n = (u: User) => of.get(u.id) ?? 0;
  // The sort keeps the chosen order between people with as many.
  return [...hosts].sort((a, b) => n(a) - n(b));
}

/** Books a team event type. When the host whose turn it is can't take it, the next one is tried, so a guest is only turned away when nobody can. */
export async function bookTeam(env: Env, found: Found, a: Parameters<typeof B.book>[4], guest: boolean) {
  const { team, et, hosts } = found, cal = ownerCalendar(env), key = linkKey(env);
  need(hosts.length, "Nobody can take this booking right now. Try again later.", 409);
  const live = await liveEventTypes(env, team.owner);
  need(!live || live.has(et.id), `${team.name} can't take new bookings right now. Try again later.`, 402);
  const take = async (h: User, mates: User[] = []) => ({ host: h, mates, b: await B.book(env.DB, cal, h, et, a, key, guest, await needRoom(env, h, "bookings_per_month", { guest: true }), null, mates) });
  if (et.mode === "collective") return take(hosts[0], hosts.slice(1));
  const order = await inTurn(env, found), free = new Set<string>();
  let why: UserError | undefined, asked = false;
  for (let i = 0; i < order.length; i++) {
    // The busy are only tried to find something better to say than a full plan.
    if (asked && why!.status !== 402 && !free.has(order[i].id)) break;
    try { return await take(order[i]); } catch (e) {
      if (!(e instanceof UserError)) throw e;
      // Being too busy says more to a guest than a host's plan being full.
      if (!why || e.status !== 402) why = e;
    }
    if (i === 0 && order.length > 1) {
      // Everyone left is asked together, so each busy one doesn't cost the guest another wait. If that fails they are tried in turn.
      const rest = order.slice(1), start = typeof a.start === "number" ? a.start : Date.parse(a.start);
      const times = await B.openSlotsOf(env.DB, cal, rest.map((h): [User, EventType] => [h, et]), start, 1).catch(() => null);
      if (!times) continue;
      rest.forEach((h, j) => { const t = times[j]; if (t.status === "fulfilled" && t.value.slots.includes(start)) free.add(h.id); });
      order.splice(1, rest.length, ...rest.sort((x, y) => Number(free.has(y.id)) - Number(free.has(x.id))));
      asked = true;
    }
  }
  throw why;
}

/* Changing a team's booking */

/** Whose booking to act on: the user's own, or for an admin of its team, the host who holds it. For anyone else it stays their own, so they learn nothing about it. */
export async function holderOf(env: Env, user: User, bookingId: unknown): Promise<User> {
  const b = await env.DB.prepare("SELECT b.user_id, e.team_id FROM bookings b JOIN event_types e ON e.id = b.event_type_id WHERE b.id = ?").bind(String(bookingId ?? "")).first<{ user_id: string; team_id: string | null }>();
  if (!b?.team_id || b.user_id === user.id) return user;
  try { await teamFor(env, user, b.team_id, true); } catch (e) {
    if (e instanceof UserError && (e.status === 403 || e.status === 404)) return user;
    throw e;
  }
  return (await userById(env, b.user_id))!;
}

/** Everyone who could take a confirmed booking when it moves, starting with the host who has it. When the guest moves it, nobody who blocked them takes it over. */
export async function takers(env: Env, host: User, bookingId: string, by: "owner" | "guest" = "owner"): Promise<User[]> {
  const b = await env.DB.prepare(`SELECT b.event_type_id, b.guest_email, e.team_id FROM bookings b JOIN event_types e ON e.id = b.event_type_id
    WHERE b.id = ? AND b.user_id = ? AND b.status = 'confirmed' AND e.mode = 'round_robin' AND e.active = 1`).bind(bookingId, host.id).first<{ event_type_id: string; guest_email: string; team_id: string }>();
  const p = b && await pageRow(env, "team_id", b.team_id);
  if (!p) return [host];
  const others: User[] = [];
  for (const h of await hostsOf(env, p, b.event_type_id)) if (h.id !== host.id && (by === "owner" || !await isBlocked(env.DB, [h.id], b.guest_email.toLowerCase()))) others.push(h);
  return [host, ...others.length ? await inTurn(env, { team: { team_id: p.team_id, owner: (await userById(env, p.owner_id))! }, hosts: others }) : []];
}

/** Open times for moving a booking: every host's, as on the public page, since a time gone from here alone would tell a guest they're blocked. */
export async function moveSlots(env: Env, host: User, b: { id: string }, et: EventType, mates: User[], from: number, days: number) {
  return teamSlots(env, { et, hosts: et.mode === "collective" ? [host, ...mates] : await takers(env, host, b.id) }, from, days, b.id);
}

/** Moves a booking. Its host keeps it when they're free. Otherwise the next host who is takes it over, and from says who had it, for the emails. */
export async function moveBooking(env: Env, host: User, id: string, start: string | number, by: "owner" | "guest" = "owner", timezone?: unknown) {
  const cal = ownerCalendar(env), after = (work: Promise<unknown>) => env.waitUntil?.(work);
  try { return { moved: await B.rescheduleBooking(env.DB, cal, host, id, start, by, undefined, timezone, after) }; } catch (e) {
    // A host whose calendar just didn't answer may well be free, so nobody takes their meeting for that.
    if (!(e instanceof UserError) || e.status >= 429) throw e;
    // Read before anyone else takes it over, which gives it another calendar event. A move that failed changed nothing.
    const had = await env.DB.prepare("SELECT calendar_event_id AS event FROM bookings WHERE id = ?").bind(id).first<{ event: string | null }>();
    for (const h of (await takers(env, host, id, by)).slice(1)) {
      try {
        const moved = await B.rescheduleBooking(env.DB, cal, host, id, start, by, { user: h, room: await needRoom(env, h, "bookings_per_month", { guest: true }) }, timezone, after);
        return { moved: { ...moved, host: h.name }, from: { user: host, event: had?.event ?? null } };
      } catch (x) { if (!(x instanceof UserError)) throw x; }
    }
    throw e;
  }
}

/* What the team sees and changes */

/** The Calvio account of a team's owner, whose plan its event types count towards. */
async function ownerOf(env: Env, t: Ref) {
  const u = await env.DB.prepare(`SELECT * FROM users WHERE ${hosted(env) ? "account_sub" : "id"} = ?`).bind(t.owner_id).first<User>();
  need(u, "The team's owner has to sign in here once first", 409);
  return u;
}

const freeHandle = async (env: Env, h: string) => !(await pageRow(env, "handle", h)) && !(await handleHeld(env.DB, "team/" + h));

/** The team's address, made from its name the first time it's needed. */
export async function pageFor(env: Env, t: Ref): Promise<TeamPage> {
  const owner = await ownerOf(env, t);
  for (let n = 0; n < 5; n++) {
    const p = await pageRow(env, "team_id", t.id);
    if (p) {
      if (p.name !== t.name) await env.DB.prepare("UPDATE team_pages SET name = ? WHERE team_id = ?").bind(t.name, t.id).run();
      return { ...p, name: t.name, owner };
    }
    const base = t.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24).replace(/-+$/, ""), end = crypto.randomUUID().slice(0, 4);
    let handle = base.length < 3 || n ? `${base || "team"}-${end}` : base;
    try { checkHandle(handle); } catch { handle = `team-${end}`; }
    if (await freeHandle(env, handle)) await env.DB.prepare("INSERT INTO team_pages (team_id, handle, name, owner_id) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").bind(t.id, handle, t.name, owner.id).run();
  }
  throw new UserError("The team's address couldn't be made. Try again.", 503);
}

/** Changes the team's address. Links to the old one stop working, and nobody else can take it for a while. */
export async function setTeamHandle(env: Env, user: User, a: { team_id?: unknown; handle?: unknown }, confirmed: boolean) {
  const t = await teamFor(env, user, a.team_id, true), handle = checkHandle(a.handle), p = await pageFor(env, t);
  if (handle === p.handle) return { handle, changed: false };
  need(await freeHandle(env, handle), "That address is taken. Pick another.", 409);
  if (!confirmed) return { team: t.name, address: { from: "/team/" + p.handle, to: "/team/" + handle }, links_stop: true };
  const [res] = await env.DB.batch([
    env.DB.prepare("UPDATE OR IGNORE team_pages SET handle = ? WHERE team_id = ?").bind(handle, t.id),
    env.DB.prepare("INSERT OR REPLACE INTO held_handles (handle, until) VALUES (?, ?)").bind("team/" + p.handle, Date.now() + HOLD_DAYS * 86_400_000)]);
  need(res.meta.changes === 1, "That address is taken. Pick another.", 409);
  return { handle, changed: true };
}

/** The people picked to host, in order. Ids are the ones list_teams gives. */
export async function pickHosts(env: Env, p: TeamPage, ids: unknown, max = MAX_HOSTS) {
  need(Array.isArray(ids) && ids.length, "Choose at least one host");
  const picked = [...new Set(ids.map(String))];
  need(picked.length <= max, `Choose up to ${max} hosts`);
  const col = hosted(env) ? "account_sub" : "id";
  const [people, users] = await Promise.all([peopleNow(env, { ...p, asked_at: 0 }),
    env.DB.prepare(`SELECT * FROM users WHERE ${col} IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(picked)).all<User & { account_sub: string }>().then((r) => r.results)]);
  const roles = people ?? Object.fromEntries((await env.DB.prepare("SELECT user_id, role FROM team_members WHERE team_id = ?").bind(p.team_id).all<{ user_id: string; role: Role }>()).results.map((m) => [m.user_id, m.role]));
  return picked.map((id) => {
    need(Object.hasOwn(roles, id), "No such person in the team", 404);
    const u = users.find((x) => (col === "id" ? x.id : x.account_sub) === id);
    need(u, "Someone you picked hasn't opened this app yet. Ask them to sign in here once.", 409);
    need(roles[id] !== "read_only", `${u.name} can only view the team, so they can't host`);
    return u;
  });
}

const NEEDS = { google_meet: ["Google Calendar", "Google Meet"], zoom: ["Zoom", "Zoom"], teams: ["an Outlook work or school calendar", "Microsoft Teams"] } as const;
/** The account someone still has to connect to host in this place, or null. */
export async function lacksPlace(env: Env, h: User, kind: unknown) {
  if (!Object.hasOwn(NEEDS, String(kind))) return null;
  const p = await readyPlaces(env, h), ok = kind === "zoom" ? await zoomReady(env, h) : kind === "teams" ? p.teams : p.meet;
  return ok ? null : NEEDS[kind as keyof typeof NEEDS][0];
}
/** Any host can hold the meeting, so each one needs the account its link comes from. */
async function checkPlace(env: Env, hosts: User[], kind: unknown) {
  if (!Object.hasOwn(NEEDS, String(kind))) return;
  const lacks = await Promise.all(hosts.map((h) => lacksPlace(env, h, kind)));
  const without = hosts.filter((_, i) => lacks[i]).map((h) => h.name), [account, place] = NEEDS[kind as keyof typeof NEEDS];
  need(!without.length, `${B.nameList(without)} ${without.length === 1 ? "needs" : "need"} to connect ${account} before this can be on ${place}`);
}

/** Someone suspended can't be picked. Those who already host keep their place, and host again once they're back. */
async function needActive(env: Env, teamId: string, hosts: User[]) {
  const u = await env.DB.prepare(`SELECT name FROM users u WHERE id IN (SELECT value FROM json_each(?2)) AND ${suspended("?1", "u")}`).bind(teamId, JSON.stringify(hosts.map((h) => h.id))).first<{ name: string }>();
  need(!u, `${u?.name} is suspended from the team, so they can't host`);
}
const saveHosts = (env: Env, id: string, teamId: string, hosts: User[]) => env.DB.batch([
  env.DB.prepare(`DELETE FROM event_type_hosts WHERE event_type_id = ?1 AND user_id NOT IN (SELECT u.id FROM users u JOIN team_suspended s ON s.member IN (u.id, u.account_sub) WHERE s.team_id = ?2)`).bind(id, teamId),
  ...hosts.map((h, i) => env.DB.prepare("INSERT INTO event_type_hosts (event_type_id, user_id, position) VALUES (?, ?, ?)").bind(id, h.id, i))]);

/** Every team the user is in with its shared event types. Anyone in the team sees them, and admins change them. Only admins see the ones given to each member. */
export async function listTeamEvents(env: Env, user: User) {
  return Promise.all((await teamsOf(env, user)).filter((t) => !t.suspended).map(async (t) => {
    const p = await pageRow(env, "team_id", t.id);
    const { places } = await rulesOf(env, t.id), people = p && await peopleNow(env, p);
    if (!p) return { team_id: t.id, team: t.name, role: t.role, path: null, places, event_types: [] };
    const [types, live] = await Promise.all([typesOf(env, t.id), userById(env, p.owner_id).then((o) => liveEventTypes(env, o!))]);
    const event_types = await Promise.all(types.map(async (e) => {
      const hosts = await hostsOf(env, p, e.id, people);
      return { ...e, path: `/team/${p.handle}/${e.slug}`, ...(live && !live.has(e.id) && { paused: true }),
        hosts: hosts.map((h) => ({ id: hosted(env) ? (h as User & { account_sub: string }).account_sub : h.id, name: h.name })) };
    }));
    return { team_id: t.id, team: t.name, role: t.role, path: "/team/" + p.handle, places, event_types: [...event_types, ...(t.role === "admin" ? await listManaged(env, t.id) : [])] };
  }));
}

/** The team event type with this id and its team, for an admin of the team, or anyone in it. Null when it's someone's own. */
export async function teamTypeFor(env: Env, user: User, id: unknown, admin = true) {
  const row = await env.DB.prepare("SELECT team_id FROM event_types WHERE id = ? AND active = 1 AND team_id IS NOT NULL").bind(String(id ?? "")).first<{ team_id: string }>();
  if (!row) return null;
  const t = await teamFor(env, user, row.team_id, admin), page = await pageFor(env, t);
  return { page, et: (await typesOf(env, t.id)).find((e) => e.id === id)! };
}

export async function createTeamEvent(env: Env, user: User, a: Parameters<typeof B.createEventType>[2] & { team_id?: unknown; host_ids?: unknown }) {
  const { team_id, host_ids, ...rest } = a, page = await pageFor(env, await teamFor(env, user, team_id, true));
  const hosts = await pickHosts(env, page, host_ids);
  await needActive(env, page.team_id, hosts);
  await checkPlace(env, hosts, (rest.location as { kind?: unknown } | null | undefined)?.kind);
  await B.needPlace(env.DB, page.team_id, (rest.location ?? null) as EventType["location"]);
  const room = await needRoom(env, page.owner, "event_types");
  // Every host was just checked, so any place can be chosen. Nothing is chosen for them.
  const et = await B.createEventType(env.DB, page.owner, { location: null, mode: "round_robin", ...rest }, true, true, true, room, page.team_id);
  await saveHosts(env, et.id, page.team_id, hosts);
  return { ...et, path: `/team/${page.handle}/${et.slug}`, hosts: hosts.map((h) => h.name) };
}

export async function updateTeamEvent(env: Env, { page, et }: NonNullable<Awaited<ReturnType<typeof teamTypeFor>>>, a: Partial<Parameters<typeof B.createEventType>[2]> & { host_ids?: unknown }) {
  const { host_ids, ...rest } = a, hosts = host_ids === undefined ? await hostsOf(env, page, et.id) : await pickHosts(env, page, host_ids);
  if (host_ids !== undefined) await needActive(env, page.team_id, hosts);
  const kind = (rest.location as { kind?: unknown } | null | undefined)?.kind;
  if (host_ids !== undefined || (kind && kind !== et.location?.kind)) await checkPlace(env, hosts, rest.location === undefined ? et.location?.kind : kind);
  const next = await B.updateEventType(env.DB, page.owner, et.id, rest, true, true, true);
  if (host_ids !== undefined) await saveHosts(env, et.id, page.team_id, hosts);
  return { ...next, path: `/team/${page.handle}/${next.slug}`, hosts: hosts.map((h) => h.name) };
}

/** For a team that's going: its links stop, its address is held, and bookings stay with their hosts. */
export const closeTeam = (env: Env, teamId: string) => [
  env.DB.prepare("UPDATE event_types SET active = 0, slug = slug || '~' || substr(id, 4, 8) WHERE team_id = ? AND active = 1").bind(teamId),
  env.DB.prepare("INSERT OR REPLACE INTO held_handles (handle, until) SELECT 'team/' || handle, ? FROM team_pages WHERE team_id = ?").bind(Date.now() + HOLD_DAYS * 86_400_000, teamId),
  env.DB.prepare("DELETE FROM team_pages WHERE team_id = ?").bind(teamId),
  ...["team_suspended", "team_log"].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE team_id = ?`).bind(teamId)), dropRules(env, "?", teamId),
  ...takeBack(env, OF_TEAM, teamId), env.DB.prepare("DELETE FROM managed_types WHERE team_id = ?").bind(teamId)];
/** Someone who left hosts nothing more there and loses what the team gave them, even if they come back. */
export const dropHost = (env: Env, teamId: string, userId: string) => [
  ...takeBack(env, OF_TEAM + " AND user_id = ?", teamId, userId),
  env.DB.prepare("DELETE FROM event_type_hosts WHERE user_id = ? AND event_type_id IN (SELECT id FROM event_types WHERE team_id = ?)").bind(userId, teamId)];
