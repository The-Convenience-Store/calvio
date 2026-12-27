// Teams: who works together, with which role, and the invites that bring people in.
// On the hosted app they live in the store's account service, across every app, and it checks roles, plans and seats.
// A self-hosted server keeps its own, by the same rules and with no limit on people.
import { UserError, EMAIL, hashToken, need, overLimit, type Env, type User } from "../bookings/booking.ts";
import { hosted, randomToken } from "../auth/auth.ts";
import { emailOn, resend } from "../mail/email.ts";
import { esc } from "../pages/theme.ts";
import { OF_TEAM } from "./managed.ts";
import { closeTeam, dropHost } from "./team-events.ts";

const INVITE_DAYS = 7;
export const ROLES = ["admin", "member", "read_only"] as const;
export type Role = (typeof ROLES)[number];
export type Member = { id: string; name: string; email: string; role: Role; owner: boolean; you: boolean; suspended?: true };
export type Invite = { id: string; email: string | null; role: Role; expires_at: string };
export type Ref = { id: string; name: string; role: Role; owner_id: string; /** An admin suspended them here, so they can only leave. */ suspended?: true };

/** Why a team change was turned down. The account service answers with these codes, and this server's own teams use the same ones. */
const REFUSALS = {
  not_admin: ["Only an admin of the team can do that.", 403],
  plan_required: ["This needs a plan that comes with a team. See plans in Settings.", 402],
  not_found: ["No such team, person or invite", 404],
  already_member: ["They're already in the team.", 409],
  owner_only: ["Only the team's owner can do that to another admin.", 403],
  suspended: ["You're suspended from this team. One of its admins can bring you back.", 403],
  last_admin: ["The team's owner always stays in it as an admin.", 409],
  no_seats: ["Every seat in the team is taken. Add seats on the team page, or remove someone first.", 409],
  invalid_role: ["The role must be admin, member or read_only", 400],
  invalid_name: ["Give the team a name, up to 60 characters", 400],
  invalid_email: ["Enter the full email address of the person to invite", 400],
  too_many: ["Too many invites in an hour. Wait a while and try again.", 429],
  email_failed: ["The invite email couldn't be sent. Try again.", 502],
} as const;
const refusal = (code: keyof typeof REFUSALS) => { const [message, status] = REFUSALS[code]; return new UserError(message, status); };

/** Asks the account service, for the signed-in person. It checks what they may do. */
export async function ask<T>(env: Env, user: User, path: string, body: Record<string, string>, as = "actor"): Promise<T> {
  need(env.ACCOUNT_CLIENT_SECRET, "Teams aren't here yet");
  const row = await env.DB.prepare("SELECT account_sub FROM users WHERE id = ?").bind(user.id).first<{ account_sub: string | null }>();
  need(row?.account_sub, "Sign out and in again to use teams");
  const res = await fetch(env.ACCOUNT_URL + path, {
    method: "POST", signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({ ...body, client_id: env.ACCOUNT_CLIENT_ID ?? "", client_secret: env.ACCOUNT_CLIENT_SECRET ?? "", [as]: row.account_sub }),
  }).catch((e) => { console.error("teams not reached", path, e); return null; });
  const got = (await res?.json().catch(() => null)) as (T & { error?: string }) | null;
  if (res?.ok && got) return got;
  if (got?.error && Object.hasOwn(REFUSALS, got.error)) throw refusal(got.error as keyof typeof REFUSALS);
  // Only what reads as a code of theirs: any other text could name someone.
  if (res) console.error("teams refused", path, res.status, /^[a-z_]{1,40}$/.test(got?.error ?? "") ? got?.error : "unreadable");
  throw new UserError("Your team can't be reached right now. Try again in a minute.", 503);
}

const checkRole = (role: unknown): Role => { if (!ROLES.includes(role as Role)) throw refusal("invalid_role"); return role as Role; };
const checkName = (name: unknown) => {
  const n = String(name ?? "").replace(/[\s\p{C}]+/gu, " ").trim();
  if (!n || n.length > 60) throw refusal("invalid_name");
  return n;
};
const selfHosted = (env: Env, what: string) => { if (hosted(env)) throw new UserError(`A team can't be ${what} yet.`); };

/** The teams this person is in. */
export async function teamsOf(env: Env, user: User): Promise<Ref[]> {
  const [list, off] = await Promise.all([refsOf(env, user), env.DB.prepare("SELECT s.team_id FROM team_suspended s JOIN users u ON s.member IN (u.id, u.account_sub) WHERE u.id = ?").bind(user.id).all<{ team_id: string }>()]);
  return list.map((t) => off.results.some((s) => s.team_id === t.id) ? { ...t, suspended: true } : t);
}
async function refsOf(env: Env, user: User): Promise<Ref[]> {
  // A Platform sign-in (no app secret) has no teams.
  if (hosted(env) && !env.ACCOUNT_CLIENT_SECRET) return [];
  if (hosted(env)) return (await ask<{ teams: { id: string; name: string; role: Role; owner_sub: string }[] }>(env, user, "/memberships", {}, "sub")).teams
    .map(({ owner_sub, ...t }) => ({ ...t, owner_id: owner_sub }));
  return (await env.DB.prepare("SELECT t.id, t.name, m.role, t.owner_id FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.user_id = ? ORDER BY t.created_at, t.id").bind(user.id).all<Ref>()).results;
}

/** The team meant: the one named, or the only one they're in. Anyone outside a team learns nothing, not even that it exists. */
export async function teamFor(env: Env, user: User, id: unknown, admin = false, leaving = false): Promise<Ref> {
  const all = await teamsOf(env, user);
  need(id !== undefined || all.length < 2, "You're in more than one team. Say which with team_id, from list_teams.");
  const t = id === undefined ? all[0] : all.find((x) => x.id === id);
  if (!t) throw refusal("not_found");
  if (t.suspended && !leaving) throw refusal("suspended");
  if (admin && t.role !== "admin") throw refusal("not_admin");
  return t;
}

/** What the team's admins decided. Null means any place, and guests' details kept. */
export async function rulesOf(env: Env, teamId: string) {
  const r = await env.DB.prepare("SELECT places, keep_days FROM team_rules WHERE team_id = ?").bind(teamId).first<{ places: string | null; keep_days: number | null }>();
  return { places: JSON.parse(r?.places ?? "null") as string[] | null, keep_days: r?.keep_days ?? null };
}
/** A team that goes takes its rules along, except how long guests' details stay: bookings its hosts still hold are deleted on time all the same. */
export const dropRules = (env: Env, teams: string, id: string) => env.DB.prepare(`DELETE FROM team_rules WHERE team_id IN (${teams}) AND (keep_days IS NULL
  OR NOT EXISTS (SELECT 1 FROM event_types e JOIN bookings b ON b.event_type_id = e.id WHERE e.team_id = team_rules.team_id AND b.erased_at IS NULL))`).bind(id);

export async function peopleOf(env: Env, user: User, t: Ref): Promise<{ members: Member[]; invites: Invite[] }> {
  type Row = { id: string; name: string; email: string; role: Role };
  type Open = { id: string; email: string | null; role: Role; expires_at: number };
  let members: Row[], invites: Open[], me = user.id;
  if (hosted(env)) {
    const [got, mine] = await Promise.all([
      ask<{ members: (Omit<Row, "id"> & { sub: string })[]; invites: Open[] }>(env, user, "/teams/members", { team: t.id }),
      env.DB.prepare("SELECT account_sub AS sub FROM users WHERE id = ?").bind(user.id).first<{ sub: string }>()]);
    members = got.members.map(({ sub, name, email, role }) => ({ id: sub, name, email, role }));
    invites = got.invites.map((i) => ({ ...i, expires_at: i.expires_at * 1000 }));
    me = mine!.sub;
  } else {
    const [m, i] = await Promise.all([
      env.DB.prepare("SELECT u.id, u.name, u.email, m.role FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.team_id = ? ORDER BY m.joined_at, u.id").bind(t.id).all<Row>(),
      env.DB.prepare("SELECT id, email, role, expires_at FROM team_invites WHERE team_id = ? AND expires_at > ? ORDER BY expires_at, id").bind(t.id, Date.now()).all<Open>()]);
    members = m.results; invites = i.results;
  }
  const off = new Set((await env.DB.prepare("SELECT member FROM team_suspended WHERE team_id = ?").bind(t.id).all<{ member: string }>()).results.map((s) => s.member));
  // Someone suspended only sees themselves, so they can still leave.
  if (t.suspended) { members = members.filter((m) => m.id === me); invites = []; }
  return { members: members.map((m) => ({ ...m, name: m.name || m.email, owner: m.id === t.owner_id, you: m.id === me, ...(off.has(m.id) && { suspended: true as const }) })),
    invites: invites.map(({ id, email, role, expires_at }) => ({ id, email, role, expires_at: new Date(expires_at).toISOString() })) };
}

/** Where people buy seats, on the hosted app. */
const teamPage = (env: Env, id: string) => hosted(env) ? `${env.ACCOUNT_URL}/team?${new URLSearchParams({ app: env.ACCOUNT_CLIENT_ID ?? "", team: id })}` : null;

/** Every team this person is in, with its people and open invites. */
export const listTeams = async (env: Env, user: User) => Promise.all((await teamsOf(env, user)).map(async (t) =>
  ({ id: t.id, name: t.name, role: t.role, ...(t.suspended && { suspended: true }), team_page: teamPage(env, t.id), ...(!t.suspended && { rules: await rulesOf(env, t.id) }), ...(await peopleOf(env, user, t)) })));

export async function createTeam(env: Env, user: User, a: { name?: unknown }) {
  const name = checkName(a.name);
  if (hosted(env)) return (await ask<{ team: { id: string; name: string } }>(env, user, "/teams", { name })).team;
  const id = "t_" + crypto.randomUUID(), now = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO teams (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)").bind(id, name, user.id, now),
    env.DB.prepare("INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, 'admin', ?)").bind(id, user.id, now)]);
  return { id, name };
}

export async function renameTeam(env: Env, user: User, a: { team_id?: unknown; name?: unknown }) {
  selfHosted(env, "renamed");
  const t = await teamFor(env, user, a.team_id, true), name = checkName(a.name);
  await env.DB.batch([env.DB.prepare("UPDATE teams SET name = ? WHERE id = ?").bind(name, t.id), env.DB.prepare("UPDATE team_pages SET name = ? WHERE team_id = ?").bind(name, t.id)]);
  return { id: t.id, name };
}

/** Deletes the team, never its people. Without the go-ahead it only says what would happen. */
export async function deleteTeam(env: Env, user: User, a: { team_id?: unknown }, confirmed: boolean) {
  selfHosted(env, "deleted");
  const t = await teamFor(env, user, a.team_id);
  need(t.owner_id === user.id, "Only the team's owner can delete it");
  if (!confirmed) return { delete_team: t.name, people: (await peopleOf(env, user, t)).members.length,
    booking_links_that_stop: (await env.DB.prepare(`SELECT COUNT(*) AS n FROM event_types WHERE (team_id = ? OR ${OF_TEAM}) AND active = 1`).bind(t.id, t.id).first<{ n: number }>())!.n };
  await env.DB.batch([...closeTeam(env, t.id), ...["team_invites", "team_members"].map((x) => env.DB.prepare(`DELETE FROM ${x} WHERE team_id = ?`).bind(t.id)),
    env.DB.prepare("DELETE FROM teams WHERE id = ?").bind(t.id)]);
  return { deleted: true };
}

/** Invites one person. The hosted app emails them. A self-hosted server gives a link to pass on, and emails it too when it has an address and sends email. */
export async function inviteMember(env: Env, user: User, a: { team_id?: unknown; email?: unknown; role?: unknown }, confirmed: boolean) {
  const role = checkRole(a.role ?? "member"), email = String(a.email ?? "").trim().toLowerCase() || null;
  if (email ? !EMAIL.test(email) : hosted(env)) throw refusal("invalid_email");
  const t = await teamFor(env, user, a.team_id, true), sends = Boolean(email) && (hosted(env) || emailOn(env));
  if (!confirmed) return { invite: { team: t.name, email, role, sends_email: sends } };
  if (hosted(env)) {
    const { invite } = await ask<{ invite: { id: string } }>(env, user, "/teams/invites", { team: t.id, email: email!, role });
    return { id: invite.id, email, role, emailed: true };
  }
  if (email && await env.DB.prepare("SELECT 1 FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.team_id = ? AND lower(u.email) = ?").bind(t.id, email).first()) throw refusal("already_member");
  if (sends && (await Promise.all([overLimit(env.DB, "invite:" + (await hashToken(email!)), 5, 60), overLimit(env.DB, "invites:" + t.id, 50, 60)])).some(Boolean)) throw refusal("too_many");
  const token = randomToken();
  const made = (await env.DB.prepare(`INSERT INTO team_invites (id, token_hash, team_id, email, role, invited_by, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (team_id, email) DO UPDATE SET token_hash = excluded.token_hash, role = excluded.role, invited_by = excluded.invited_by, expires_at = excluded.expires_at RETURNING id`)
    .bind("ti_" + crypto.randomUUID(), await hashToken(token), t.id, email, role, user.id, Date.now() + INVITE_DAYS * 86_400_000).first<{ id: string }>())!;
  // APP_URL, where set, so a server reached directly can't be made to give out a link to another host.
  const url = `${(env.APP_URL || env.origin || "").replace(/\/+$/, "")}/join/${token}`;
  let emailed = false;
  if (sends) {
    const said = `${user.name} invited you to join ${t.name} on ${env.APP_NAME}.`, open = `Open this link to join. It works once, for ${INVITE_DAYS} days.`, bye = "If you weren't expecting it, you can ignore this email.";
    // The link still works when the email doesn't go out, so the answer says so instead of failing.
    emailed = await resend(env)({ to: email!, subject: `Join ${t.name} on ${env.APP_NAME}`, text: [said, open, url, bye].join("\n\n"),
      html: `<p>${esc(said)}</p><p>${open}</p><p><a href="${esc(url)}">${esc(url)}</a></p><p>${bye}</p>` }, "invite:" + (await hashToken(token)))
      .then(() => true, (e) => { console.error("invite not sent", e); return false; });
  }
  return { id: made.id, email, role, url, emailed, works: `Once, for ${INVITE_DAYS} days` };
}

export async function revokeInvite(env: Env, user: User, a: { team_id?: unknown; id?: unknown }) {
  const t = await teamFor(env, user, a.team_id, true), id = String(a.id ?? "");
  if (hosted(env)) await ask(env, user, "/teams/invites/revoke", { team: t.id, invite: id });
  else if ((await env.DB.prepare("DELETE FROM team_invites WHERE id = ? AND team_id = ?").bind(id, t.id).run()).meta.changes !== 1) throw refusal("not_found");
  return { revoked: true };
}

/** One person in the team, checked before a change to them. The owner can't be changed or removed, so a team always has an admin. */
async function memberFor(env: Env, user: User, a: { team_id?: unknown; member_id?: unknown }, leaving = false) {
  const t = await teamFor(env, user, a.team_id, false, leaving), { members } = await peopleOf(env, user, t), m = members.find((x) => x.id === a.member_id);
  if (!m) throw refusal("not_found");
  if (t.role !== "admin" && !(leaving && m.you)) throw refusal("not_admin");
  if (m.owner) throw refusal("last_admin");
  if (m.role === "admin" && !m.you && !members.some((x) => x.you && x.owner)) throw refusal("owner_only");
  return { t, m };
}
/** Links someone made stop working once they're no longer an admin, so none can let them back in. */
const dropInvites = (env: Env, teamId: string, userId: string) => env.DB.prepare("DELETE FROM team_invites WHERE team_id = ? AND invited_by = ?").bind(teamId, userId);

export async function setMemberRole(env: Env, user: User, a: { team_id?: unknown; member_id?: unknown; role?: unknown }, confirmed: boolean) {
  const role = checkRole(a.role), { t, m } = await memberFor(env, user, a);
  if (!confirmed) return { team: t.name, member: m.name, email: m.email, role: { from: m.role, to: role } };
  if (hosted(env)) await ask(env, user, "/teams/role", { team: t.id, sub: m.id, role });
  else await env.DB.batch([env.DB.prepare("UPDATE team_members SET role = ? WHERE team_id = ? AND user_id = ?").bind(role, t.id, m.id), ...(role === "admin" ? [] : [dropInvites(env, t.id, m.id)])]);
  return { id: m.id, role };
}

/** Stops someone's work in this team until an admin brings them back. Their own account, page and bookings aren't touched. */
export async function suspendMember(env: Env, user: User, a: { team_id?: unknown; member_id?: unknown }, on: boolean, confirmed: boolean) {
  const { t, m } = await memberFor(env, user, a);
  need(!m.you, "You can't suspend yourself");
  if (Boolean(m.suspended) === on) return { member: m.name, suspended: on, changed: false };
  if (!confirmed) return { team: t.name, [on ? "suspend" : "bring_back"]: m.name, email: m.email };
  await env.DB.batch(on ? [env.DB.prepare("INSERT INTO team_suspended (team_id, member, at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").bind(t.id, m.id, Date.now()), dropInvites(env, t.id, m.id)] : [liftSuspension(env, t.id, m.id)]);
  return { member: m.name, suspended: on };
}
const liftSuspension = (env: Env, teamId: string, member: string) => env.DB.prepare("DELETE FROM team_suspended WHERE team_id = ? AND member = ?").bind(teamId, member);

/** Takes someone out of the team, or lets them leave. Their account, event types and bookings stay theirs. */
export async function removeMember(env: Env, user: User, a: { team_id?: unknown; member_id?: unknown }, confirmed: boolean) {
  const { t, m } = await memberFor(env, user, a, true);
  if (!confirmed) return { team: t.name, ...(m.you ? { leave: true } : { remove: m.name, email: m.email }) };
  if (hosted(env)) {
    await ask(env, user, "/teams/remove", { team: t.id, sub: m.id });
    const gone = await env.DB.prepare("SELECT id FROM users WHERE account_sub = ?").bind(m.id).first<{ id: string }>();
    // asked_at: guests stop seeing their times now, without waiting for the next look at who's in the team.
    await env.DB.batch([env.DB.prepare("UPDATE team_pages SET asked_at = 0 WHERE team_id = ?").bind(t.id), liftSuspension(env, t.id, m.id), ...(gone ? dropHost(env, t.id, gone.id) : [])]);
  } else await env.DB.batch([liftSuspension(env, t.id, m.id), ...dropHost(env, t.id, m.id), env.DB.prepare("DELETE FROM team_members WHERE team_id = ? AND user_id = ?").bind(t.id, m.id), dropInvites(env, t.id, m.id)]);
  return { removed: true };
}

/** An invite link that still works, with who sent it, or null. */
export async function findInvite(env: Env, token: string) {
  if (hosted(env) || !token) return null;
  const i = await env.DB.prepare("SELECT i.team_id, i.role, i.invited_by, t.name AS team FROM team_invites i JOIN teams t ON t.id = i.team_id WHERE i.token_hash = ? AND i.expires_at > ?")
    .bind(await hashToken(token), Date.now()).first<{ team_id: string; role: Role; invited_by: string; team: string }>();
  return i && { ...i, by: (await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(i.invited_by).first<User>())! };
}
export const inTeam = async (env: Env, teamId: string, userId: string) => Boolean(await env.DB.prepare("SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?").bind(teamId, userId).first());

/** Joins with an invite link, on a self-hosted server. Someone already in the team leaves the link for whoever it was meant for. */
export async function joinTeam(env: Env, user: User, a: { invite?: unknown }, confirmed: boolean) {
  need(!hosted(env), "Open the link in the invite email to join");
  const token = String(a.invite ?? "").trim().split("/").pop()!, gone = new UserError("This invite doesn't work any more. Ask for a new one.", 404);
  const i = await findInvite(env, token);
  if (!i) throw gone;
  const already = await inTeam(env, i.team_id, user.id);
  if (already || !confirmed) return { ...(already ? { joined: true, already: true } : { join: true }), team: i.team, team_id: i.team_id, role: i.role, invited_by: i.by.name };
  const hash = await hashToken(token);
  // Together, so one link never adds two people.
  await env.DB.batch([
    env.DB.prepare("INSERT INTO team_members (team_id, user_id, role, joined_at) SELECT team_id, ?, role, ? FROM team_invites WHERE token_hash = ? AND expires_at > ? ON CONFLICT DO NOTHING").bind(user.id, Date.now(), hash, Date.now()),
    env.DB.prepare("DELETE FROM team_invites WHERE token_hash = ?").bind(hash)]);
  if (!(await inTeam(env, i.team_id, user.id))) throw gone;
  return { joined: true, team: i.team, team_id: i.team_id, role: i.role };
}

/** Invites that ran out go, with the addresses in them. */
export const tidyInvites = (env: Env, now = Date.now()) => env.DB.prepare("DELETE FROM team_invites WHERE expires_at < ?").bind(now).run();

/** A team someone owns that others are still in, which their account can't be deleted from under. */
export const ownedWithOthers = (env: Env, user: User) => env.DB.prepare("SELECT t.name FROM teams t WHERE t.owner_id = ?1 AND EXISTS (SELECT 1 FROM team_members m WHERE m.team_id = t.id AND m.user_id <> ?1)").bind(user.id).first<{ name: string }>();
