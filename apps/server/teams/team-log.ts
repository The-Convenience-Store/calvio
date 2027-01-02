// What people change in a team, in the dashboard or through their AI, for the team's admins. Only team work is written down:
// the team itself, its event types and its bookings, never someone's own. No guest's name, email or answer is kept here.
import { NEEDS_OK } from "../assistant/shapes.ts";
import { type Env, type User } from "../bookings/booking.ts";
import { hosted } from "../auth/auth.ts";
import { teamFor, teamsOf } from "./teams.ts";

const KEEP_DAYS = 365, PAGE = 50;
const ROLE: Record<string, string> = { admin: "an admin", member: "a member", read_only: "view only" };

type Row = { action: string; target: string | null; member: string | null; detail: string | null; name: string | null; self: number };
const who = (r: Row) => r.name ?? "someone";
const theirs = (r: Row) => (r.self || !r.name ? "a booking" : `${r.name}'s booking`) + ` of ${r.target}`;
/** Every tool that can change something in a team, what it's about, and how the log says it. A test fails when a new tool isn't sorted. */
export const LOGGED: Record<string, ["team" | "type" | "booking", (r: Row) => string]> = {
  create_team: ["team", () => "Made the team"],
  rename_team: ["team", (r) => `Renamed the team${r.detail ? ` to ${r.detail}` : ""}`],
  set_team_address: ["team", (r) => `Changed the team's address${r.detail ? ` to ${r.detail}` : ""}`],
  invite_member: ["team", (r) => r.detail === "read_only" ? "Invited someone to view" : `Invited someone as ${ROLE[r.detail!]}`],
  revoke_invite: ["team", () => "Stopped an invite"],
  join_team: ["team", () => "Joined the team"],
  set_member_role: ["team", (r) => `Made ${who(r)} ${ROLE[r.detail!]}`],
  remove_member: ["team", (r) => r.self ? "Left the team" : `Removed ${who(r)}`],
  set_team_rules: ["team", (r) => `Changed the team's rules (${r.detail})`],
  suspend_member: ["team", (r) => `Suspended ${who(r)}`],
  reactivate_member: ["team", (r) => `Brought ${who(r)} back`],
  create_event_type: ["type", (r) => `Added ${r.target}`],
  update_event_type: ["type", (r) => `Changed ${r.target}${r.detail ? ` (${r.detail})` : ""}`],
  delete_event_type: ["type", (r) => `Deleted ${r.target}`],
  book: ["booking", (r) => `Booked ${r.target} for a guest`],
  mark_coming: ["booking", (r) => `Marked the guest as coming for ${theirs(r)}`],
  keep_booking: ["booking", (r) => `Kept ${theirs(r)}`],
  mark_no_show: ["booking", (r) => `Marked a no-show for ${theirs(r)}`],
  approve_booking: ["booking", (r) => `Approved ${theirs(r)}`],
  decline_booking: ["booking", (r) => `Declined ${theirs(r)}`],
  reschedule_booking: ["booking", (r) => `Moved ${theirs(r)}`],
  cancel_booking: ["booking", (r) => `Cancelled ${theirs(r)}`],
};

type Entry = { team: string; target?: string; member?: string; detail?: string; /** An event type before the change, to tell what's different after. */ was?: { id: string; now: Record<string, unknown> } };
/** An event type's settings and who has it. The dashboard sends every setting on each save, so only comparing says what changed. */
async function settings(env: Env, id: string) {
  const row = await env.DB.prepare(`SELECT e.*, (SELECT json_group_array(user_id) FROM (SELECT user_id FROM event_type_hosts WHERE event_type_id = e.id ORDER BY position)) AS hosts FROM event_types e WHERE id = ?`).bind(id).first<Record<string, unknown>>();
  if (row) return row;
  const m = await env.DB.prepare("SELECT fields, locked, (SELECT json_group_array(user_id) FROM (SELECT user_id FROM event_types WHERE managed_id = m.id AND active = 1 ORDER BY user_id)) AS members FROM managed_types m WHERE id = ?").bind(id).first<{ fields: string; locked: string; members: string }>();
  return m ? { ...JSON.parse(m.fields) as Record<string, unknown>, locked: m.locked, members: m.members } : {};
}
const QUIET = ["kept_at", "release_since"],
  SAID: Record<string, string> = { slug: "link", minutes: "length", locked: "what's locked" };
const differs = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  Object.keys(b).filter((k) => !QUIET.includes(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => SAID[k] ?? k.replaceAll("_", " ")).join(", ");
const text = (v: unknown) => typeof v === "string" ? v : "";

/** What a change is about, looked up first, as the change can delete it. Null when it's not team work. */
export async function aboutTeam(env: Env, user: User, tool: string, a: Record<string, unknown>): Promise<Entry | null> {
  const kind = Object.hasOwn(LOGGED, tool) && LOGGED[tool][0], first = <T>(sql: string, ...args: string[]) => env.DB.prepare(sql).bind(...args).first<T>();
  if (!kind) return null;
  if (kind === "booking") {
    const b = tool === "book" ? text(a.team) && await first<{ team: string; target: string }>("SELECT e.team_id AS team, e.title AS target FROM team_pages p JOIN event_types e ON e.team_id = p.team_id AND e.slug = ?2 || '~' || p.team_id WHERE p.handle = ?1", text(a.team), text(a.slug))
      : await first<{ team: string; target: string; member: string; start: number }>("SELECT e.team_id AS team, e.title AS target, b.user_id AS member, b.start_utc AS start FROM bookings b JOIN event_types e ON e.id = b.event_type_id WHERE b.id = ? AND e.team_id IS NOT NULL", text(a.id) || text(a.booking_id));
    if (!b) return null;
    const { start = null, ...rest } = b as Entry & { start?: number }, at = tool === "book" || tool === "reschedule_booking" ? Date.parse(String(a.start)) : start;
    return { ...rest, ...(at ? { detail: new Date(at).toISOString() } : {}) };
  }
  if (tool === "create_event_type") return a.team_id === undefined ? null : { team: text(a.team_id), target: text(a.title) };
  if (kind === "type") {
    const e = await first<Entry>("SELECT team_id AS team, title AS target FROM event_types WHERE id = ?1 AND active = 1 AND team_id IS NOT NULL UNION ALL SELECT team_id, json_extract(fields, '$.title') FROM managed_types WHERE id = ?1", text(a.id));
    return e && (tool === "delete_event_type" ? e : { ...e, was: { id: text(a.id), now: await settings(env, text(a.id)) } });
  }
  // Not possible there, and its own answer says so.
  if (tool === "rename_team" && hosted(env)) return null;
  // The new team's id, and the one an invite is for, are only known afterwards.
  const team = tool === "create_team" || tool === "join_team" ? "" : text(a.team_id) || await teamsOf(env, user).then((l) => l.length === 1 ? l[0].id : "");
  const rules = [a.places !== undefined && "meeting places", a.keep_days !== undefined && (a.keep_days === null ? "guest details kept" : `guest details kept ${a.keep_days} days`)].filter(Boolean).join(", ");
  const detail = tool === "set_team_rules" ? rules : tool === "invite_member" ? text(a.role) || "member" : text(a.role ?? a.handle ?? a.name).trim();
  return { team, ...(a.member_id ? { member: text(a.member_id) } : {}), ...(detail ? { detail } : {}) };
}

/** Writes the change down once it's done. One that only asked to be confirmed, or changed nothing, isn't. */
export async function logTeam(env: Env, user: User, tool: string, e: Entry, out: unknown) {
  const o = (out ?? {}) as { status?: unknown; id?: string; team_id?: string; changed?: boolean; already?: boolean };
  if (o.status === NEEDS_OK || o.changed === false || o.already) return;
  const team = e.team || (tool === "create_team" ? o.id : o.team_id);
  if (!team) return;
  const detail = e.was ? differs(e.was.now, await settings(env, e.was.id)) : e.detail;
  if (e.was && !detail) return;
  await env.DB.prepare("INSERT INTO team_log (team_id, actor_id, via, action, target, member, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(team, user.id, user.token_name ?? null, tool, e.target ?? null, e.member ?? null, detail ?? null, Date.now()).run();
}

/** What changed in a team, newest first, for its admins. */
export async function listTeamLog(env: Env, user: User, a: { team_id?: unknown; member_id?: unknown; before?: unknown }) {
  const t = await teamFor(env, user, a.team_id, true), before = Number(a.before);
  const rows = (await env.DB.prepare(`SELECT l.id, l.at, l.via, l.action, l.target, l.member, l.detail, u.name AS actor, l.member IS NOT NULL AND l.member IN (u.id, u.account_sub) AS self,
      (SELECT name FROM users m WHERE m.id = l.member OR m.account_sub = l.member LIMIT 1) AS name
    FROM team_log l LEFT JOIN users u ON u.id = l.actor_id WHERE l.team_id = ?1 AND l.id < ?2 AND (?3 IS NULL OR ?3 IN (u.id, u.account_sub)) ORDER BY l.id DESC LIMIT ${PAGE + 1}`)
    .bind(t.id, before > 0 ? before : Number.MAX_SAFE_INTEGER, a.member_id === undefined ? null : String(a.member_id)).all<Row & { id: number; at: number; via: string | null; actor: string | null }>()).results;
  return { entries: rows.slice(0, PAGE).map((r) => ({ id: r.id, at: new Date(r.at).toISOString(), who: r.actor ?? "A deleted account", ...(r.via ? { with_ai: r.via } : {}), what: Object.hasOwn(LOGGED, r.action) ? LOGGED[r.action][1]({ ...r, target: r.target ?? "an event type" }) : r.action,
    ...(LOGGED[r.action]?.[0] === "booking" && r.detail ? { meeting: r.detail } : {}) })),
    // before for the next page.
    ...(rows.length > PAGE ? { older: rows[PAGE - 1].id } : {}) };
}

export const tidyTeamLog = (env: Env, now = Date.now()) =>
  env.DB.prepare("DELETE FROM team_log WHERE id IN (SELECT id FROM team_log WHERE at < ? ORDER BY at LIMIT 500)").bind(now - KEEP_DAYS * 86_400_000).run();
