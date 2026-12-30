// Install reports: once a day a self-hosted server says it exists, so the project knows how many run. Never the hosted version.
// What goes: a random install id, the version, local or public, how many owners, which sign-in methods are on, and the
// emails of owners who ticked the box for product updates. Nothing else: no names, handles, addresses or URLs.
import type { Env } from "../bookings/booking.ts";
import { ipKey, overLimit, UserError } from "../bookings/booking.ts";
import { hosted, randomToken } from "../auth/auth.ts";
import { isLocal, methods } from "../auth/signin.ts";
import pkg from "../../../package.json" with { type: "json" };

// Where reports go unless TELEMETRY_URL says otherwise. Empty until the project has a domain for it.
export const TELEMETRY_URL = "";
const DAY = 86_400_000;
const MAX_EMAILS = 100; // stored per install, so one made-up install can't grow the list without end
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

const url = (env: Env) => env.TELEMETRY_URL || TELEMETRY_URL;
// Off with INSTALL_REPORTS=off/0/false/no, or DO_NOT_TRACK set to anything but 0 or false.
const no = (v?: string) => ["off", "0", "false", "no"].includes((v ?? "").trim().toLowerCase());
export const telemetryOn = (env: Env) =>
  !hosted(env) && !no(env.INSTALL_REPORTS) && ["", "0", "false"].includes((env.DO_NOT_TRACK ?? "").trim().toLowerCase()) && Boolean(url(env));

/** An owner's yes or no to product-update emails. A no is kept as a withdrawal, so the next report tells the receiver to delete it. */
export async function setUpdates(env: Env, userId: string, email: string, on: boolean) {
  on &&= telemetryOn(env); // a server that doesn't report keeps no yes
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("UPDATE update_emails SET withdrawn_at = ? WHERE user_id = ? AND withdrawn_at IS NULL AND (? = 0 OR email != ?)").bind(now, userId, on ? 1 : 0, email),
    ...(on ? [env.DB.prepare(`INSERT INTO update_emails (user_id, email, consented_at) VALUES (?, ?, ?)
      ON CONFLICT DO UPDATE SET consented_at = excluded.consented_at, withdrawn_at = NULL`).bind(userId, email, now)] : []),
  ]);
  return { updates: on };
}

/**
 * Sends the day's report, from the cron. A failed send waits for the next day; withdrawals stay until one goes through.
 * With reports off, only withdrawals still go, to where reports went, so the receiver deletes those emails.
 */
export async function report(env: Env, now = Date.now()) {
  if (hosted(env)) return false;
  const on = telemetryOn(env);
  if (on) await env.DB.prepare("INSERT OR IGNORE INTO install (key, id) VALUES (1, ?)").bind(randomToken()).run();
  const install = await env.DB.prepare("SELECT id, sent_at FROM install").first<{ id: string; sent_at: number }>();
  const rows = (await env.DB.prepare("SELECT email, withdrawn_at FROM update_emails").all<{ email: string; withdrawn_at: number | null }>()).results;
  // The receiver takes at most MAX_EMAILS of each list, so withdrawals go in batches and only sent ones are cleared.
  const withdrawn = [...new Set(rows.filter((r) => r.withdrawn_at !== null).map((r) => r.email))].slice(0, MAX_EMAILS);
  const clear = () => env.DB.batch(withdrawn.map((e) => env.DB.prepare("DELETE FROM update_emails WHERE email = ? AND withdrawn_at IS NOT NULL").bind(e)));
  if (!on) {
    // Never reported, or nowhere to send: nothing left the server, so the withdrawals just go.
    if (withdrawn.length && install?.sent_at && url(env)) {
      if (now - install.sent_at < DAY) return false;
      await env.DB.prepare("UPDATE install SET sent_at = ?").bind(now).run();
      const res = await fetch(url(env), { signal: AbortSignal.timeout(10_000), method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ install: install.id, withdrawn }) });
      if (!res.ok) return false;
    }
    if (withdrawn.length) await clear();
    return false;
  }
  if (now - install!.sent_at < DAY) return false;
  await env.DB.prepare("UPDATE install SET sent_at = ?").bind(now).run();
  const owners = (await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>())?.n ?? 0;
  const body = {
    install: install!.id, version: pkg.version, mode: isLocal(env) ? "local" : "public", owners,
    methods: Object.entries(methods(env)).filter(([, on]) => on).map(([name]) => name),
    emails: [...new Set(rows.filter((r) => r.withdrawn_at === null).map((r) => r.email))].filter((e) => !withdrawn.includes(e)).slice(0, MAX_EMAILS), withdrawn,
  };
  const res = await fetch(url(env), { signal: AbortSignal.timeout(10_000), method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) return false;
  if (withdrawn.length) await clear();
  return true;
}

const emails = (v: unknown) => {
  if (!Array.isArray(v) || v.length > MAX_EMAILS || !v.every((e) => typeof e === "string" && e.length <= 254 && EMAIL.test(e))) throw new UserError("Bad report");
  return v.map((e: string) => e.toLowerCase());
};

/**
 * Takes a report from another server, with TELEMETRY_RECEIVE=on. Keeps only what the report says, never who sent it.
 * Nothing proves an email's owner said yes: they are claims by the sending server, to be confirmed before any mail.
 */
export async function receive(env: Env, b: any, ip = "") {
  if (typeof b?.install !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(b.install)) throw new UserError("Bad report");
  // A server reports once a day. Its id is random and secret, so nobody else can use up its allowance or its withdrawals.
  const over = () => overLimit(env.DB, "telemetry:" + b.install, 4, 720).then((o) => { if (o) throw new UserError("Too many requests", 429); });
  const no = emails(b.withdrawn ?? []);
  const forget = no.map((e) => env.DB.prepare("DELETE FROM telemetry_emails WHERE install_id = ? AND email = ?").bind(b.install, e));
  // A coarse ceiling per sender, high enough for the address all Workers-hosted servers share. Keyed by a short hash, never the address.
  const sender = "telemetry:ip:" + (await ipKey(env.DB, ip)).slice(0, 6);
  const known = await env.DB.prepare("SELECT 1 FROM telemetry_installs WHERE id = ?").bind(b.install).first();
  // Withdrawals only, from a server whose reports are now off. An unknown install has nothing stored to withdraw: no write at all.
  if (b.version === undefined) {
    if (!known) return { ok: true };
    await over(); if (forget.length) await env.DB.batch(forget); return { ok: true };
  }
  if (typeof b.version !== "string" || b.version.length > 40 || !["local", "public"].includes(b.mode)) throw new UserError("Bad report");
  if (!Number.isInteger(b.owners) || b.owners < 0 || b.owners > 1_000_000) throw new UserError("Bad report");
  if (!Array.isArray(b.methods) || !b.methods.every((m: unknown) => Object.hasOwn(methods({} as Env), m as string))) throw new UserError("Bad report");
  const yes = emails(b.emails ?? []);
  // Only a sanity check: the sender sets owners too. What bounds stored claims is the new-install ceiling and the per-install cap.
  if (yes.length > b.owners) throw new UserError("Bad report");
  if (await overLimit(env.DB, sender, 3000, 720)) throw new UserError("Too many requests", 429);
  await over();
  // Made-up install ids are free: new ones are limited per sender, so one sender can't hold the shared ceiling shut.
  if (!known && ((await overLimit(env.DB, sender + ":new", 50, 720)) || (await overLimit(env.DB, "telemetry:new", 1000, 720))))
    throw new UserError("Too many requests", 429);
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO telemetry_installs (id, version, mode, owners, methods, first_seen, last_seen) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
      ON CONFLICT DO UPDATE SET version = excluded.version, mode = excluded.mode, owners = excluded.owners, methods = excluded.methods, last_seen = excluded.last_seen`)
      .bind(b.install, b.version, b.mode, b.owners, JSON.stringify([...new Set(b.methods)]), now),
    ...forget,
    ...yes.filter((e) => !no.includes(e)).map((e) => env.DB.prepare(`INSERT OR IGNORE INTO telemetry_emails (install_id, email, consented_at)
      SELECT ?1, ?2, ?3 WHERE (SELECT COUNT(*) FROM telemetry_emails WHERE install_id = ?1) < ${MAX_EMAILS}`).bind(b.install, e, now)),
  ]);
  return { ok: true };
}
