// What Platform calls on the hosted app. hosted.ts exposes these over service bindings.
import type { Env, User } from "../bookings/booking.ts";
import { UserError } from "../bookings/booking.ts";
import { offerTrial, ownerFor } from "../auth/auth.ts";
import { deleteAccount, exportData, mayDelete as checkDelete } from "../account/account.ts";
import { personOf } from "./platform.ts";

const ownerBySub = (env: Env, sub: string) => env.DB.prepare("SELECT * FROM users WHERE account_sub = ?").bind(sub).first<User>();

/* The hooks every app owes Platform. */

/** Signed out, signed out everywhere, banned or being deleted. Safe to repeat. */
export async function revoke(env: Env, sub: string, r: { signedOutAt: number | null; sids: string[] }) {
  const theirs = "user_id IN (SELECT id FROM users WHERE account_sub = ?1)";
  const gone = `${theirs} AND (platform_sid IN (SELECT value FROM json_each(?2)) OR COALESCE(platform_iat, 0) < ?3)`;
  await env.DB.batch([
    ...["sessions", "desktop_codes"].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE ${gone}`).bind(sub, JSON.stringify(r.sids), r.signedOutAt ?? 0)),
    // Signed out everywhere, an AI tool or Zapier has to ask again: tokens made before then stop, and a Zapier key's Zaps with it.
    ...["webhook_deliveries WHERE webhook_id IN (SELECT id FROM webhooks WHERE token_id IN (SELECT id FROM mcp_tokens WHERE %))",
      "webhooks WHERE token_id IN (SELECT id FROM mcp_tokens WHERE %)", "mcp_tokens WHERE %"]
      .map((t) => env.DB.prepare("DELETE FROM " + t.replace("%", `${theirs} AND created_at < ?2`)).bind(sub, (r.signedOutAt ?? 0) * 1000)),
  ]);
}

export async function planChanged(env: Env, sub: string) {
  await env.DB.prepare("UPDATE users SET plan_at = 0, plan_json = json_remove(plan_json, '$.down') WHERE account_sub = ?").bind(sub).run();
}

/**
 * Asked before the store account is deleted: yes, or the plain reason the owner has to sort out first.
 * Anything else going wrong is thrown, and Platform goes on without an answer.
 */
export async function mayDelete(env: Env, sub: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  const owner = await ownerBySub(env, sub);
  try {
    if (owner) await checkDelete(env, owner);
    return { ok: true };
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    return { ok: false, reason: e.onPage ?? e.message };
  }
}

export async function deleteUser(env: Env, sub: string): Promise<{ done: true } | { done: false; retryAfterSeconds: number }> {
  // First, so nothing that lands while this runs can make the account again.
  await env.DB.prepare("INSERT OR REPLACE INTO gone_subs (sub, store) VALUES (?, 1)").bind(sub).run();
  // Last, so a suspension holds while something keeps them here. After that nobody can come back as them.
  const gone = async () => { await env.DB.prepare("DELETE FROM team_suspended WHERE member = ?").bind(sub).run(); return { done: true } as const; };
  const owner = await ownerBySub(env, sub);
  if (!owner) return gone();
  // Closed to guests first, even when something stops the rest for now.
  await env.DB.prepare("UPDATE event_types SET active = 0 WHERE user_id = ?").bind(owner.id).run();
  try {
    const r = await deleteAccount(env, owner, true);
    return r.deleted ? await gone() : { done: false, retryAfterSeconds: r.remaining ? 60 : 3600 };
  } catch (e) {
    if (!(e instanceof UserError)) console.error("delete from Platform failed", e);
    return { done: false, retryAfterSeconds: 3600 };
  }
}

/** Everything the owner can take with them, as NDJSON lines. */
export async function exportUser(env: Env, sub: string) {
  const owner = await ownerBySub(env, sub);
  const lines = owner ? Object.entries(await exportData(env, owner)).map(([k, data]) => JSON.stringify({ type: `${env.APP_ID}.${k}`, data }) + "\n") : [];
  return new Response(lines.join("")).body ?? new Response("").body!;
}

/**
 * The owner behind a call from Platform's connector, which did the browser sign-in and consent and checked the token.
 * Its headers are trusted: only the binding reaches this. Null: refuse.
 */
export async function assistantOwner(env: Env, sub: string | null): Promise<User | null> {
  if (!sub || (await env.DB.prepare("SELECT 1 FROM gone_subs WHERE sub = ?").bind(sub).first())) return null;
  let owner = await ownerBySub(env, sub);
  if (!owner) {
    const person = await personOf(env, sub);
    owner = person && await ownerFor(env, person);
    // Connected before ever signing in here, so no sign-in has started their trial.
    if (owner) await offerTrial(env, sub, owner.id);
  }
  return owner && { ...owner, token_name: "AI assistant" };
}

export const canWrite = (env: Env, scope: string) => scope.split(" ").includes(`${env.APP_ID}:write`);

/** Without the write permission only list_ and get_ tools run. The refusal to send, else null. */
export function refusedTool(env: Env, scope: string, msg: unknown): Response | null {
  const { id, method, params } = (msg ?? {}) as { id?: unknown; method?: unknown; params?: { name?: unknown } };
  if (method !== "tools/call" || canWrite(env, scope) || /^(list|get)_/.test(String(params?.name))) return null;
  return Response.json({ jsonrpc: "2.0", id: id ?? null, result: { isError: true, content: [{ type: "text", text: `This needs the ${env.APP_ID}:write permission. Reconnect and allow it.` }] } });
}
