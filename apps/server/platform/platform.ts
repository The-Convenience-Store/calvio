// What this app asks of the store's Platform: plans, people, sign-out and account deletion.
// Only the hosted app comes here; a self-hosted server never does.
import type { Env } from "../bookings/booking.ts";
import type { Person } from "../auth/auth.ts";

/** The calls used here, out of Platform's AppApi (service binding PLATFORM). */
export type PlatformApi = {
  allowance(userId: string): Promise<{ plan: string; limits: Record<string, number>; trialAvailable?: unknown; status?: string; period?: { start: string; end: string } }>;
  /** One free trial per person. Asking again only returns what they have. */
  startTrial(userId: string): Promise<unknown>;
  user(userId: string): Promise<{ id: string; email: string; name: string | null } | null>;
  checkSession(claims: { sub: string; sid?: string; iat: number }): Promise<{ ok: boolean }>;
  signOutEverywhere(accessToken: string): Promise<void>;
  deleteAccount(accessToken: string): Promise<{ status: "deleting" | "gone" | "owns_team" | "not_yet"; reason?: string }>;
  assistants(accessToken: string): Promise<{ clientId: string; name: string; approvedAt: string; lastUsedAt: string | null }[]>;
  disconnectAssistant(accessToken: string, clientId: string): Promise<{ disconnected: number }>;
};

/** Platform's token endpoint, also where a refresh token is revoked. A public client: no secret. */
export const tokenCall = (env: Env, form: Record<string, string>) => fetch(env.ACCOUNT_URL + "/oauth/token",
  { method: "POST", signal: AbortSignal.timeout(10_000), body: new URLSearchParams({ client_id: env.ACCOUNT_CLIENT_ID ?? "", ...form }) });

export const inTime = <T>(call: Promise<T>, ms: number) => Promise.race([call,
  new Promise<never>((_, reject) => AbortSignal.timeout(ms).addEventListener("abort", () => reject(new Error("Platform timed out"))))]);

const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const parsed = (s: string) => JSON.parse(new TextDecoder().decode(bytes(s)));

/** The claims of an access token Platform signed for this app, else null. */
export async function verifyToken(env: Env, token: string): Promise<{ sub: string; sid?: string; iat: number } | null> {
  try {
    const [h, p, s, extra] = token.split(".");
    const head = parsed(h), claims = parsed(p);
    if (extra !== undefined || head.alg !== "ES256" || head.typ !== "at+jwt") return null;
    const jwk = (JSON.parse(env.PLATFORM_JWKS ?? "") as { keys: (JsonWebKey & { kid: string })[] }).keys.find((k) => k.kid === head.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    if (!(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, bytes(s), new TextEncoder().encode(`${h}.${p}`)))) return null;
    const ok = claims.iss === env.ACCOUNT_URL && claims.aud === env.APP_AUDIENCE && claims.client_id === env.ACCOUNT_CLIENT_ID && claims.exp + 60 > Date.now() / 1000 && typeof claims.sub === "string" && claims.sub;
    return ok ? claims : null;
  } catch {
    return null;
  }
}

/** Platform has no passwords: every way in proves the email, so it counts as verified. */
export async function personOf(env: Env, sub: string): Promise<Person | null> {
  const u = await inTime(env.PLATFORM!.user(sub), 10_000);
  return u && { sub, email: u.email, email_verified: true, name: u.name ?? "" };
}
