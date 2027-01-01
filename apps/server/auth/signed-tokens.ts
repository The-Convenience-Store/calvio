// Checking signed tokens, and Cloudflare Access.
import { type Env, UserError } from "../bookings/booking.ts";
import { enc, MINUTE, EMAIL, fromB64url, methods, type Proof, ownerForIdentity, linkIdentity } from "./signin-shared.ts";
import { getJson } from "./providers.ts";

/* Signed tokens from a company provider and Cloudflare Access, checked against the issuer's published keys. */

const keySets = new Map<string, { at: number; keys: JsonWebKey[] }>();
async function publicKeys(url: string, fresh: boolean) {
  const hit = keySets.get(url);
  // A token with an unknown key reads the keys again at most once a minute, so forged tokens can't make every request fetch.
  if (hit && (!fresh || Date.now() - hit.at < MINUTE) && Date.now() - hit.at < 10 * MINUTE) return hit.keys;
  const keys = ((await getJson(url)).keys ?? []) as JsonWebKey[];
  keySets.set(url, { at: Date.now(), keys });
  return keys;
}

const ALGS: Record<string, { kty: string; imp: Parameters<typeof crypto.subtle.importKey>[2]; sig: Parameters<typeof crypto.subtle.verify>[0] }> = {
  RS256: { kty: "RSA", imp: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, sig: "RSASSA-PKCS1-v1_5" },
  ES256: { kty: "EC", imp: { name: "ECDSA", namedCurve: "P-256" }, sig: { name: "ECDSA", hash: "SHA-256" } },
};

/** A JWT's claims once its signature, issuer, audience and time check out; else it throws. */
export async function verifyJwt(token: string, jwksUrl: string, iss: string, aud: string): Promise<Record<string, any>> {
  const bad = new UserError("Sign-in didn't finish. Try again.");
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) throw bad;
  let header: any, claims: any, sig: Uint8Array;
  try { header = JSON.parse(new TextDecoder().decode(fromB64url(h))); claims = JSON.parse(new TextDecoder().decode(fromB64url(p))); sig = fromB64url(s); } catch { throw bad; }
  const alg = ALGS[header?.alg];
  if (!alg) throw bad;
  const pick = (keys: JsonWebKey[]) => keys.filter((k: any) => k.kty === alg.kty && (!header.kid || k.kid === header.kid));
  let keys = pick(await publicKeys(jwksUrl, false));
  if (!keys.length) keys = pick(await publicKeys(jwksUrl, true)); // keys were rotated since the last read
  let ok = false;
  for (const k of keys) {
    const jwk = alg.kty === "RSA" ? { kty: "RSA", n: k.n, e: k.e } : { kty: "EC", crv: k.crv, x: k.x, y: k.y };
    const key = await crypto.subtle.importKey("jwk", jwk, alg.imp, false, ["verify"]).catch(() => null);
    if (key && (await crypto.subtle.verify(alg.sig, key, sig, enc.encode(h + "." + p)))) { ok = true; break; }
  }
  const now = Date.now() / 1000;
  if (!ok || claims.iss !== iss || !(Array.isArray(claims.aud) ? claims.aud.includes(aud) : claims.aud === aud)) throw bad;
  if (typeof claims.exp !== "number" || claims.exp < now - 60 || (typeof claims.nbf === "number" && claims.nbf > now + 60)) throw bad;
  return claims;
}

/** The person Cloudflare Access let through, from its signed header. The plain email header alone is never trusted. */
async function cloudflareProof(req: Request, env: Env): Promise<Proof> {
  const jwt = req.headers.get("Cf-Access-Jwt-Assertion");
  if (!methods(env).cloudflare || !jwt) throw new UserError("Cloudflare Access didn't sign you in. Open this site through Access.");
  const team = "https://" + env.CF_ACCESS_TEAM_DOMAIN!.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const c = await verifyJwt(jwt, team + "/cdn-cgi/access/certs", team, env.CF_ACCESS_AUD!);
  if (!c.sub || typeof c.email !== "string" || !EMAIL.test(c.email)) throw new UserError("Cloudflare Access didn't give an email for this sign-in.");
  return { provider: "cloudflare", subject: `${team}|${c.sub}`, email: c.email };
}

export const cloudflareSignIn = async (req: Request, env: Env) => (await ownerForIdentity(env, await cloudflareProof(req, env))).id;
/** Adds the Access identity to a signed-in owner, so one removed in Settings can come back. */
export const cloudflareLink = async (req: Request, env: Env, userId: string) => linkIdentity(env, userId, await cloudflareProof(req, env));
