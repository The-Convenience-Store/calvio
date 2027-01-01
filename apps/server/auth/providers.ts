// Signing in with Google, GitHub or a company's own provider.
import * as G from "../calendar/google.ts";
import { type Env, UserError, hashToken } from "../bookings/booking.ts";
import { challengeOf, COOKIE, randomToken, readCookie, same, secure, STATE } from "./auth.ts";
import { MINUTE, EMAIL, methods, type Proof, ownerForIdentity, linkIdentity, putState, takeState } from "./signin-shared.ts";
import { verifyJwt } from "./signed-tokens.ts";

/* Google, GitHub and a company's own OpenID Connect provider: a code flow with state, PKCE and, where there's an ID token, a nonce. */

type OAuth = { auth: string; token: string; id: string; secret: string; scope: string; person(t: Record<string, any>, nonce: string): Promise<Proof> };

const unproven = (who: string) => new UserError(`Your ${who} email isn't verified. Verify it there, then try again.`);
export const getJson = async (url: string, init?: RequestInit) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000), ...init });
  if (!res.ok) throw new UserError("Sign-in didn't finish. Try again.");
  return res.json() as Promise<any>;
};

/** The company provider's published settings, read once in a while. Its issuer must be the one configured. */
let discovered: { at: number; issuer: string; doc: Record<string, any> } | null = null;
async function discover(env: Env) {
  const issuer = env.OIDC_ISSUER!.replace(/\/+$/, "");
  if (discovered && discovered.issuer === issuer && Date.now() - discovered.at < 60 * MINUTE) return discovered.doc;
  const doc = await getJson(issuer + "/.well-known/openid-configuration");
  if (String(doc.issuer).replace(/\/+$/, "") !== issuer || !doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri) throw new UserError("The company sign-in isn't set up right.");
  discovered = { at: Date.now(), issuer, doc };
  return doc;
}

async function provider(env: Env, name: string): Promise<OAuth | null> {
  const m = methods(env);
  if (name === "google" && m.google) return {
    auth: G.authUrl(env), token: G.tokenUrl(env), id: env.GOOGLE_CLIENT_ID!, secret: env.GOOGLE_CLIENT_SECRET!, scope: "openid email profile",
    async person(t) {
      const u = await getJson(G.apiUrl(env) + "/oauth2/v3/userinfo", { headers: { authorization: "Bearer " + t.access_token } });
      if (u.email_verified !== true && u.email_verified !== "true") throw unproven("Google");
      // Google vouches for an address at another domain only when it hosts that domain (hd). Otherwise the person may
      // have lost that mailbox since, so it never joins an account or matches a domain entry.
      const email = String(u.email ?? "").toLowerCase(), domain = email.split("@")[1];
      const weak = !["gmail.com", "googlemail.com"].includes(domain) && u.hd !== domain;
      return { provider: "google", subject: String(u.sub ?? ""), email, name: u.name, weak };
    },
  };
  if (name === "github" && m.github) return {
    auth: "https://github.com/login/oauth/authorize", token: "https://github.com/login/oauth/access_token",
    id: env.GITHUB_CLIENT_ID!, secret: env.GITHUB_CLIENT_SECRET!, scope: "read:user user:email",
    async person(t) {
      const headers = { authorization: "Bearer " + t.access_token, accept: "application/vnd.github+json", "user-agent": env.APP_NAME };
      const [u, emails] = await Promise.all([getJson("https://api.github.com/user", { headers }), getJson("https://api.github.com/user/emails", { headers })]);
      const primary = Array.isArray(emails) ? emails.find((e: any) => e.primary) : null;
      if (!primary?.verified) throw unproven("GitHub");
      return { provider: "github", subject: String(u.id ?? ""), email: String(primary.email), name: u.name || u.login };
    },
  };
  if (name === "oidc" && m.company) {
    const doc = await discover(env);
    return {
      auth: doc.authorization_endpoint, token: doc.token_endpoint, id: env.OIDC_CLIENT_ID!, secret: env.OIDC_CLIENT_SECRET!, scope: "openid email profile",
      async person(t, nonce) {
        const c = await verifyJwt(String(t.id_token ?? ""), doc.jwks_uri, doc.issuer, env.OIDC_CLIENT_ID!);
        if (Array.isArray(c.aud) && c.aud.length > 1 && c.azp !== env.OIDC_CLIENT_ID) throw new UserError("Sign-in didn't finish. Try again.");
        if (typeof c.nonce !== "string" || !same(c.nonce, nonce)) throw new UserError("Sign-in didn't finish. Start again in the same browser.");
        // Some company providers (Microsoft Entra ID, ADFS) never send email_verified; OIDC_TRUST_EMAIL says theirs is proven.
        // Entra ID's xms_edov says when the domain behind its email is unproven.
        const weak = c.email_verified === undefined && Boolean(env.OIDC_TRUST_EMAIL) && c.xms_edov !== false;
        if (c.email_verified !== true && !weak) throw unproven("company");
        // Scoped to the issuer, so pointing OIDC_ISSUER at another provider never matches its people to old accounts.
        return { provider: "oidc", subject: c.sub ? `${doc.issuer}|${c.sub}` : "", email: String(c.email ?? ""), name: c.name, weak };
      },
    };
  }
  return null;
}

/** Where a provider's sign-in starts, with the cookie that ties its answer to this browser. */
/** With `linkTo`, a signed-in owner adds this provider in Settings instead of signing in. */
export async function startOAuth(req: Request, env: Env, name: string, desktop: string | null, linkTo: string | null = null) {
  const p = await provider(env, name);
  if (!p) throw new UserError("That sign-in isn't set up on this server.", 404);
  const state = randomToken(), verifier = randomToken(), nonce = randomToken();
  // A link remembers the session that asked, so it can't finish once that session has ended.
  const session = linkTo ? await hashToken(readCookie(req, COOKIE) ?? "") : null;
  await putState(env, "oauth", state, { provider: name, verifier, nonce, desktop: linkTo ? null : desktop, session }, 10, linkTo);
  const to = new URL(p.auth);
  const q = { client_id: p.id, redirect_uri: `${new URL(req.url).origin}/auth/${name}/callback`, response_type: "code", scope: p.scope, state,
    code_challenge: await challengeOf(verifier), code_challenge_method: "S256", ...(name === "github" ? {} : { nonce }), ...(name === "google" ? { prompt: "select_account" } : {}) };
  for (const [k, v] of Object.entries(q)) to.searchParams.set(k, v);
  return { to: to.toString(), cookie: `${STATE}=${state}; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=600${secure(req)}` };
}

/** A provider's callback: the state must be this browser's and one this server started; then the code is swapped for the person. */
export async function finishOAuth(req: Request, env: Env, name: string): Promise<{ userId: string; desktop: string | null; linked?: boolean }> {
  const url = new URL(req.url);
  const state = url.searchParams.get("state") ?? "", cookie = readCookie(req, STATE) ?? "";
  if (!cookie || !same(cookie, state)) throw new UserError("Sign-in didn't finish. Start again in the same browser.");
  const s = await takeState(env, "oauth", state);
  if (!s || s.data.provider !== name) throw new UserError("Sign-in didn't finish. Start again in the same browser.");
  try {
    return await finishWith(req, env, name, s);
  } catch (e) {
    // The sign-in page that shows the error keeps the desktop app's request, so trying again still finishes there.
    if (e instanceof UserError) Object.assign(e, { desktop: s.data.desktop ?? null });
    throw e;
  }
}

async function finishWith(req: Request, env: Env, name: string, s: { user_id: string | null; data: Record<string, any> }): Promise<{ userId: string; desktop: string | null; linked?: boolean }> {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  if (!code) throw new UserError("Sign-in was cancelled.");
  const p = await provider(env, name);
  if (!p) throw new UserError("That sign-in isn't set up on this server.", 404);
  const t = await getJson(p.token, {
    method: "POST", headers: { accept: "application/json" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: `${url.origin}/auth/${name}/callback`, client_id: p.id, client_secret: p.secret, code_verifier: s.data.verifier }),
  });
  if (!t?.access_token && !t?.id_token) throw new UserError("Sign-in didn't finish. Try again.");
  const proof = await p.person(t, s.data.nonce);
  if (!proof.subject || !EMAIL.test(proof.email)) throw new UserError("Sign-in didn't finish. Try again.");
  if (s.user_id) {
    const live = await env.DB.prepare("SELECT 1 FROM sessions WHERE id_hash = ? AND user_id = ? AND expires_at > ?").bind(s.data.session ?? "", s.user_id, Date.now()).first();
    if (!live) throw new UserError("You were signed out before that finished. Sign in, then add it again in Settings.");
    await linkIdentity(env, s.user_id, proof);
    return { userId: s.user_id, desktop: null, linked: true };
  }
  return { userId: (await ownerForIdentity(env, proof)).id, desktop: s.data.desktop ?? null };
}
