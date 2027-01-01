// Passkeys.
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { type Env, type User, UserError } from "../bookings/booking.ts";
import { b64url } from "./auth.ts";
import { enc, fromB64url, putState, takeState } from "./signin-shared.ts";

/* Passkeys: added in Settings by a signed-in owner, then used on the sign-in page. Challenges are single-use, 5 minutes. */

const site = (req: Request) => { const u = new URL(req.url); return { origin: u.origin, rpID: u.hostname }; };

export async function passkeyOptions(req: Request, env: Env, user: User) {
  const keys = (await env.DB.prepare("SELECT id, transports FROM passkeys WHERE user_id = ?").bind(user.id).all<{ id: string; transports: string }>()).results;
  const opts = await generateRegistrationOptions({
    rpName: env.APP_NAME, rpID: site(req).rpID, userName: user.email || user.handle, userDisplayName: user.name, userID: enc.encode(user.id),
    attestationType: "none", excludeCredentials: keys.map((k) => ({ id: k.id, transports: JSON.parse(k.transports) })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  await putState(env, "passkey_add", opts.challenge, {}, 5, user.id);
  return opts;
}

export async function addPasskey(req: Request, env: Env, user: User, response: unknown, nameIn: unknown) {
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?").bind(user.id).first<{ n: number }>();
  if ((count?.n ?? 0) >= 20) throw new UserError("You have 20 passkeys. Remove one first.");
  const { origin, rpID } = site(req);
  const v = await verifyRegistrationResponse({
    response: response as any, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
    expectedChallenge: async (c) => (await takeState(env, "passkey_add", c))?.user_id === user.id,
  }).catch(() => null);
  if (!v?.verified) throw new UserError("That passkey wasn't added. Try again.");
  const { credential } = v.registrationInfo;
  const name = (typeof nameIn === "string" && nameIn.trim().slice(0, 60)) || "Passkey";
  const r = await env.DB.prepare("INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(credential.id, user.id, b64url(credential.publicKey), credential.counter, JSON.stringify(credential.transports ?? []), name, Date.now()).run();
  if (!r.meta.changes) throw new UserError("That passkey is already added.", 409);
  return { id: "passkey:" + credential.id, name };
}

export async function passkeySignInOptions(req: Request, env: Env, desktop: string | null) {
  const opts = await generateAuthenticationOptions({ rpID: site(req).rpID, userVerification: "required" });
  await putState(env, "passkey", opts.challenge, { desktop }, 5);
  return opts;
}

export async function passkeySignIn(req: Request, env: Env, response: any): Promise<{ userId: string; desktop: string | null }> {
  const fail = new UserError("That passkey didn't work. Try again or use another way.");
  const pk = await env.DB.prepare("SELECT * FROM passkeys WHERE id = ?").bind(String(response?.id ?? "")).first<{ id: string; user_id: string; public_key: string; counter: number; transports: string }>();
  if (!pk) throw fail;
  let desktop: string | null = null;
  const { origin, rpID } = site(req);
  // The library refuses a counter that didn't go up (unless the authenticator keeps none), which catches a copied key.
  const v = await verifyAuthenticationResponse({
    response, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
    credential: { id: pk.id, publicKey: fromB64url(pk.public_key), counter: pk.counter, transports: JSON.parse(pk.transports) },
    expectedChallenge: async (c) => { const s = await takeState(env, "passkey", c); desktop = s?.data.desktop ?? null; return Boolean(s); },
  }).catch(() => null);
  if (!v?.verified) throw fail;
  await env.DB.prepare("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?").bind(v.authenticationInfo.newCounter, Date.now(), pk.id).run();
  return { userId: pk.user_id, desktop };
}
