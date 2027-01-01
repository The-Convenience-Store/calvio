// Sign-in links sent by email.
import { type Env, UserError, hashToken, overLimit } from "../bookings/booking.ts";
import { randomToken, readCookie, same, secure } from "./auth.ts";
import { emailOn, mailer } from "../mail/email.ts";
import { esc } from "../pages/theme.ts";
import { setUpdates } from "../telemetry/telemetry.ts";
import { MAGIC_COOKIE, needsSetup, checkEmail, mayCreate, verifiedOwnerOf, addIdentity, ownerForIdentity, putState, takeState } from "./signin-shared.ts";

/* Magic links: single-use, 15 minutes, stored as a hash, and good only in the browser that asked for them. */

/** Sends after the answer, so how long the form takes doesn't tell whether the address has an account. */
const send = (env: Env, job: Promise<unknown>) => {
  const done = job.catch((e) => console.error(e));
  if (env.waitUntil) env.waitUntil(done);
}

/**
 * Emails a sign-in link when the address has an account or may make one, and answers the same either way, so the
 * form doesn't tell who has an account. Returns the cookie that ties the link to this browser.
 */
export async function sendMagicLink(req: Request, env: Env, ip: string, emailIn: unknown, desktop: string | null,
  extra: { password?: string; name?: string; userId?: string; updates?: boolean } = {}): Promise<string> {
  if (!emailOn(env)) throw new UserError("This server doesn't send email.", 404);
  const email = checkEmail(emailIn), id = await hashToken(email);
  // Per address, per email from that address, and a higher ceiling per email from anywhere, so a stranger's requests
  // can't use up the owner's own. A signed-in owner confirming their email counts on their account instead.
  const limits: [string, number][] = extra.userId ? [[`confirm:${extra.userId}`, 5]] : [[`magic:${ip}`, 10], [`magic:${id}:${ip}`, 3], [`magic:${id}`, 20]];
  if ((await Promise.all(limits.map(([k, n]) => overLimit(env.DB, k, n, 15)))).some(Boolean)) throw new UserError("Too many tries. Wait a few minutes and try again.", 429);
  if (await needsSetup(env)) throw new UserError("This server isn't set up yet. Whoever runs it sets it up first.");
  const browser = readCookie(req, MAGIC_COOKIE) || randomToken();
  const known = Boolean(extra.userId) || Boolean(await verifiedOwnerOf(env, email));
  // Addresses with no account share a ceiling. The answer is the same either way, so it doesn't show who has an account.
  const sends = (known || (mayCreate(env, email, true) && !(await overLimit(env.DB, "magic:all", 60, 60)))) && (extra.userId || !(await emailLinksOff(env, email)));
  if (sends) send(env, (async () => {
    const token = randomToken();
    await putState(env, "magic", token, { email, desktop, browser: await hashToken(browser), password: extra.password ?? null, name: extra.name ?? "", updates: extra.updates ?? false }, 15, extra.userId ?? null);
    // APP_URL, where set, so a server reached directly (locally, in Docker) can't be made to mail a link to another host.
    const link = `${(env.APP_URL || new URL(req.url).origin).replace(/\/+$/, "")}/auth/magic?t=${token}`;
    const what = extra.userId ? "confirm your email" : "sign in";
    await mailer(env)({
      to: email, subject: `Your link to ${what} to ${env.APP_NAME}`,
      text: `Open this link to ${what} to ${env.APP_NAME}. It works once, for 15 minutes, in the browser you asked from.\n\n${link}\n\nDidn't ask for it? Ignore this email.`,
      html: `<p>Open this link to ${what} to ${esc(env.APP_NAME)}. It works once, for 15 minutes, in the browser you asked from.</p><p><a href="${esc(link)}">${esc(link)}</a></p><p>Didn't ask for it? Ignore this email.</p>`,
    }, "magic:" + (await hashToken(token)));
  })());
  return `${MAGIC_COOKIE}=${browser}; Path=/auth; HttpOnly; SameSite=Strict; Max-Age=900${secure(req)}`;
}

/** Email links the owner removed in Settings: none are sent or opened for that address. */
const emailLinksOff = (env: Env, email: string) => env.DB.prepare("SELECT 1 FROM unlinked_identities WHERE provider = 'email' AND subject = ?").bind(email).first();

/** Opens a magic link: signs in, makes the account it was for, or confirms the email of the account that asked. */
export async function redeemMagicLink(req: Request, env: Env, token: string): Promise<{ userId: string; desktop: string | null }> {
  // Checks the browser before using the link up, so a scanner or another device that opens it doesn't spend it.
  const peek = token ? await env.DB.prepare("SELECT data FROM auth_states WHERE id_hash = ? AND kind = 'magic'").bind(await hashToken(token)).first<{ data: string }>() : null;
  const browser = readCookie(req, MAGIC_COOKIE);
  if (peek && (!browser || !same(await hashToken(browser), JSON.parse(peek.data).browser))) throw new UserError("Open the link in the same browser you asked for it from.");
  const s = await takeState(env, "magic", token);
  if (!s) throw new UserError("That link has expired or was already used. Ask for a new one.");
  const email = s.data.email as string, desktop = (s.data.desktop as string | null) ?? null;
  if (s.user_id) {
    const other = await verifiedOwnerOf(env, email);
    if (other && other.id !== s.user_id) throw new UserError("Another account already uses that email.", 409);
    await env.DB.prepare("UPDATE identities SET email_verified = 1 WHERE user_id = ? AND provider = 'password' AND subject = ?").bind(s.user_id, email).run();
    return { userId: s.user_id, desktop };
  }
  if (await emailLinksOff(env, email)) throw new UserError("Email links are turned off for this account. Sign in another way.");
  const existing = await verifiedOwnerOf(env, email);
  const user = existing ?? (await ownerForIdentity(env, { provider: "email", subject: email, email, name: s.data.name }));
  await addIdentity(env, "email", email, user.id, email, true).run();
  // A sign-up's password is set on the account it made; a link never changes an existing account's password.
  if (!existing && s.data.password) {
    // The link proved the email, so an unproven password account that claimed it lets go, as when setting a password.
    const squatter = await env.DB.prepare("SELECT user_id FROM identities WHERE provider = 'password' AND subject = ? AND email_verified = 0 AND setup = 0 AND user_id != ?").bind(email, user.id).first<{ user_id: string }>();
    await env.DB.batch([
      ...(squatter ? [env.DB.prepare("DELETE FROM identities WHERE provider = 'password' AND subject = ? AND setup = 0").bind(email), env.DB.prepare("DELETE FROM passwords WHERE user_id = ?").bind(squatter.user_id)] : []),
      addIdentity(env, "password", email, user.id, email, true),
      env.DB.prepare("INSERT OR IGNORE INTO passwords (user_id, hash, updated_at) VALUES (?, ?, ?)").bind(user.id, s.data.password, Date.now()),
    ]);
    if (s.data.updates === true) await setUpdates(env, user.id, email, true);
  }
  return { userId: user.id, desktop };
}
