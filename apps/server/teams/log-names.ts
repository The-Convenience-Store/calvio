// Kept apart from team-log.ts, which needs every tool: deleting an account is one of them.
import type { Env, User } from "../bookings/booking.ts";

/** Letters that don't come apart into a plain one and a mark, as people type them without the right keyboard. */
const TYPED: Record<string, string> = { ł: "l", ø: "o", đ: "d", ð: "d", ß: "ss", æ: "ae", œ: "oe", þ: "th", ı: "i" };

/** Takes someone out of the logs of teams they were in, for when their account is deleted: the lines stay, but nothing in them says who it was.
 * Titles and addresses are typed by hand, so one with their name in it goes. Better one too many than their name left behind. */
export async function forgetInLogs(env: Env, user: User, handles: string[]) {
  const IDS = "SELECT ?1 UNION SELECT account_sub FROM users WHERE id = ?1";
  const plain = (v: string) => v.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[‘’ʼ]/g, "'").toLowerCase().replace(/[łøđðßæœþı]/g, (c) => TYPED[c]);
  const names = [...new Set([user.name, ...user.name.split(/[\s.,_-]+/), ...handles, ...handles.flatMap((h) => h.split("-"))].map((n) => plain(n).trim()))].filter((n) => n.length > 1 || /\p{sc=Han}/u.test(n)); // one Chinese character can be a whole name, one letter is an initial
  // "Al" isn't in "Sales", but is in "Als intro". Only for Latin letters: other scripts may not put spaces between words. An address has none either.
  const inTitle = names.map((n) => { const x = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); return new RegExp(/^\p{sc=Latin}/u.test(n) ? `(?<!\\p{L})${x}s?(?!\\p{L})` : x, "u"); });
  // Two lists of three, as Cloudflare's database refuses more than five SELECTs in one UNION.
  const typed = (await env.DB.prepare(`SELECT DISTINCT team_id, target, CASE WHEN action IN ('create_team', 'rename_team', 'set_team_address') THEN detail END AS detail FROM team_log WHERE team_id IN (
      SELECT team_id FROM team_log WHERE actor_id = ?1 OR member IN (${IDS}) UNION SELECT team_id FROM team_members WHERE user_id = ?1 UNION SELECT team_id FROM team_pages WHERE owner_id = ?1) OR team_id IN (
      SELECT e.team_id FROM event_type_hosts h JOIN event_types e ON e.id = h.event_type_id WHERE h.user_id = ?1
      UNION SELECT e.team_id FROM bookings b JOIN event_types e ON e.id = b.event_type_id WHERE b.user_id = ?1 OR b.id IN (SELECT booking_id FROM booking_hosts WHERE user_id = ?1)
      UNION SELECT m.team_id FROM event_types e JOIN managed_types m ON m.id = e.managed_id WHERE e.user_id = ?1)`).bind(user.id).all<{ team_id: string; target: string | null; detail: string | null }>()).results;
  const theirs = (v: string | null, address = false) => v !== null && (address ? names.some((n) => plain(v).includes(n)) : inTitle.some((x) => x.test(plain(v))));
  return [
    env.DB.prepare("UPDATE team_log SET via = 'AI' WHERE actor_id = ? AND via IS NOT NULL").bind(user.id),
    env.DB.prepare(`UPDATE team_log SET member = NULL WHERE member IN (${IDS})`).bind(user.id),
    ...typed.filter((t) => theirs(t.target)).map((t) => env.DB.prepare("UPDATE team_log SET target = NULL WHERE team_id = ? AND target = ?").bind(t.team_id, t.target)),
    ...typed.filter((t) => theirs(t.detail, true)).map((t) => env.DB.prepare("UPDATE team_log SET detail = NULL WHERE team_id = ? AND detail = ? AND action IN ('create_team', 'rename_team', 'set_team_address')").bind(t.team_id, t.detail)),
  ];
}
