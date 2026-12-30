// A stand-in for Platform in tests: its signing key, and its allowance read from the test's own fetch fake.
import { METERS, UNLIMITED } from "../plan/plan.ts";

const b64 = (b: ArrayBuffer | string) => Buffer.from(b as string).toString("base64url");
const ALG = { name: "ECDSA", namedCurve: "P-256" };
const pair = await crypto.subtle.generateKey(ALG, true, ["sign", "verify"]);
export const PLATFORM_JWKS = JSON.stringify({ keys: [{ ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k1" }] });

export async function accessToken(claims: object, header: object = {}) {
  const input = `${b64(JSON.stringify({ alg: "ES256", typ: "at+jwt", kid: "k1", ...header }))}.${b64(JSON.stringify(claims))}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, new TextEncoder().encode(input));
  return `${input}.${b64(sig)}`;
}

/** A real plan sets every limit, so a test names only the ones it's about and the rest are as good as unlimited. */
const WHOLE = Object.fromEntries(Object.keys(METERS).map((m) => [m, UNLIMITED]));

/** env.PLATFORM. `allowance` asks `<account>/entitlements` through fetch, which each test fakes. */
export const platformFake = (account: string, user: (id: string) => object | null = () => null) => ({
  async allowance(sub: string) {
    const res = await fetch(account + "/entitlements", { method: "POST", body: new URLSearchParams({ sub }) });
    if (!res.ok) throw new Error(`Platform answered ${res.status}`);
    const got = (await res.json()) as { plan: { name: string } | null; limits: Record<string, number>; trialAvailable?: unknown; status?: string; period?: { start: string; end: string } };
    return { status: got.status, period: got.period, plan: got.plan?.name.toLowerCase() ?? "none", limits: this.whole ? { ...WHOLE, ...got.limits } : got.limits, trialAvailable: got.trialAvailable };
  },
  user: async (id: string) => user(id),
  asked: [] as string[],
  trials: [] as string[],
  async startTrial(sub: string) { this.trials.push(sub); },
  live: true,
  whole: true,
  async checkSession(_claims: object) { return { ok: this.live }; },
  async signOutEverywhere(access: string) { this.asked.push("signOutEverywhere " + access); },
  async deleteAccount(access: string) { this.asked.push("deleteAccount " + access); return { status: "deleting" as const }; },
  async assistants(_access: string) { return [{ clientId: "c1", name: "Claude", approvedAt: "2026-12-26T00:00:00Z", lastUsedAt: null }]; },
  async disconnectAssistant(_access: string, clientId: string) { return { disconnected: clientId === "c1" ? 1 : 0 }; },
});
