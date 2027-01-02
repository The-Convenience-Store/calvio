// An owner's own web address for their booking pages, such as book.theirname.com, through Cloudflare custom hostnames.
// The owner proves the address with a TXT record we name, and only then is it made at Cloudflare, which checks the
// CNAME record and issues the certificate. Requests on it are scoped to that owner in own-address.ts.
import { need, ownAddresses, UserError, type Env, type User } from "../bookings/booking.ts";
import { emailOn, render, type Mail } from "../mail/email.ts";
import { planOf } from "../plan/plan.ts";

export type Domain = { user_id: string; hostname: string; status: "waiting" | "live" | "failed"; check_token: string; cf_id: string | null; error: string | null; created_at: number; since: number; checked_at: number };

const DAY = 86_400_000, LET_GO = 7 * DAY, LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
/** The TXT record that proves an address is the owner's. */
const proofName = (host: string) => "_booking-check." + host;
const hostOf = (v?: string) => (v && URL.canParse(v) ? new URL(v).hostname : (v ?? "").toLowerCase());
const within = (host: string, zone: string) => Boolean(zone) && (host === zone || host.endsWith("." + zone));

/** The address as typed, when it can be an owner's own. Nothing is tidied for them, so what they see is what's kept. */
export function checkHost(env: Env, raw: unknown): string {
  const h = typeof raw === "string" ? raw.trim() : "";
  need(h.length > 0 && h.length <= 253, "Enter a web address such as book.yourname.com");
  need(!/[\s/:@]/.test(h), "Enter only the address, such as book.yourname.com, without https or a path");
  need(h === h.toLowerCase(), "Use small letters only");
  need(!h.endsWith("."), "Leave off the dot at the end");
  const labels = h.split(".");
  need(labels.every((l) => LABEL.test(l)) && /[a-z]/.test(labels.at(-1)!), "That isn't a web address. Try one such as book.yourname.com");
  // An address with nothing in front can't take the CNAME record this needs, and a bare ending such as co.uk is nobody's.
  need(labels.length >= 3, "Use an address with a name in front, such as book.yourname.com");
  const home = hostOf(env.APP_URL), parent = home.split(".").slice(1).join(".");
  need(![home, parent.includes(".") ? parent : "", hostOf(env.ACCOUNT_URL), hostOf(env.CUSTOM_HOST_TARGET)].some((z) => within(h, z)), "That address belongs to this service. Use one of your own");
  return h;
}

async function cf(env: Env, method: string, path = "", body?: unknown) {
  const res = await fetch(`${env.CF_API_URL ?? "https://api.cloudflare.com/client/v4"}/zones/${env.CF_ZONE_ID}/custom_hostnames${path}`, {
    method, signal: AbortSignal.timeout(10_000), headers: { authorization: "Bearer " + env.CF_API_TOKEN, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = (await res.json().catch(() => null)) as { success?: boolean; result?: { id?: string; status?: string; ssl?: { status?: string } } } | null;
  return { ok: res.ok && j?.success !== false, status: res.status, result: j?.result ?? null };
}

/** Whether the address's DNS has our TXT record with this owner's value. */
async function proven(env: Env, d: Domain) {
  const res = await fetch(`${env.DNS_URL ?? "https://cloudflare-dns.com/dns-query"}?name=${encodeURIComponent(proofName(d.hostname))}&type=TXT`, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error("dns lookup answered " + res.status);
  const j = (await res.json()) as { Answer?: { type: number; data: string }[] };
  return (j.Answer ?? []).some((a) => a.type === 16 && String(a.data).replace(/"/g, "").trim() === d.check_token);
}

const get = (env: Env, userId: string) => env.DB.prepare("SELECT * FROM custom_domains WHERE user_id = ?").bind(userId).first<Domain>();

/** What the owner sees: the address, where it stands, and the two records to add at their DNS provider. */
function shown(env: Env, d: Domain) {
  return {
    hostname: d.hostname, status: d.status, url: "https://" + d.hostname, ...(d.error ? { problem: d.error } : {}),
    records: [
      { type: "CNAME", name: d.hostname, value: env.CUSTOM_HOST_TARGET! },
      { type: "TXT", name: proofName(d.hostname), value: d.check_token },
    ],
    ...(d.status === "live" ? {} : { gives_up_at: new Date(d.since + LET_GO).toISOString() }),
  };
}

export async function getDomain(env: Env, user: User) {
  if (!ownAddresses(env)) return { available: false as const };
  const d = await get(env, user.id), plan = await planOf(env, user);
  return { available: true as const, in_plan: !plan || plan.own_address === true, domain: d ? shown(env, d) : null };
}

/** Looks at the address once: the TXT record first, then what Cloudflare says about the CNAME record and the certificate. */
export async function check(env: Env, d: Domain, now = Date.now()): Promise<Domain> {
  const save = async (to: Partial<Domain>) => {
    const next = { ...d, ...to, checked_at: now, since: to.status && to.status !== d.status ? now : d.since };
    await env.DB.prepare("UPDATE custom_domains SET status = ?, cf_id = ?, error = ?, since = ?, checked_at = ? WHERE user_id = ? AND hostname = ?")
      .bind(next.status, next.cf_id, next.error, next.since, now, d.user_id, d.hostname).run();
    return next;
  };
  try {
    if (!d.cf_id) {
      if (!(await proven(env, d))) return save({ error: "We can't see the TXT record yet. DNS changes can take an hour to show." });
      // Someone else proved it first. They hold it until they remove it.
      const held = await env.DB.prepare("SELECT 1 FROM custom_domains WHERE hostname = ? AND cf_id IS NOT NULL AND user_id != ?").bind(d.hostname, d.user_id).first();
      if (held) return save({ status: "failed", error: "That address is already in use here." });
      const made = await cf(env, "POST", "", { hostname: d.hostname, ssl: { method: "http", type: "dv" } });
      if (!made.ok || !made.result?.id) return save({ error: made.status === 409 ? "That address is already in use at Cloudflare. Remove it there first." : "We couldn't set the address up just now. We'll keep trying." });
      d = await save({ cf_id: made.result.id, error: "Waiting for the CNAME record and the certificate." });
    }
    const got = await cf(env, "GET", "/" + d.cf_id);
    if (got.status === 404) return save({ cf_id: null, status: d.status === "live" ? "failed" : d.status, error: "The address was removed at Cloudflare." });
    if (!got.ok) throw new Error("custom hostname check answered " + got.status);
    if (got.result?.status === "active" && got.result.ssl?.status === "active") return save({ status: "live", error: null });
    if (d.status === "live") { await tellLost(env, d); return save({ status: "failed", error: "The CNAME record no longer points here." }); }
    return save({ error: got.result?.status === "active" ? "Waiting for the certificate." : "Waiting for the CNAME record." });
  } catch (e) {
    console.error("own address check failed", e);
    await env.DB.prepare("UPDATE custom_domains SET checked_at = ? WHERE user_id = ?").bind(now, d.user_id).run();
    return { ...d, checked_at: now };
  }
}

/** One email when a live address stops working. New links use this server's address from then on. */
async function tellLost(env: Env, d: Domain) {
  const user = emailOn(env) ? await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(d.user_id).first<User>() : null;
  if (!user?.email) return;
  const home = new URL(env.APP_URL!).origin;
  const mail: Mail = { to: user.email, subject: `${d.hostname} stopped working`, ...render(`${d.hostname} stopped working`, "Its CNAME record no longer points here, so guests can't open your pages at that address.",
    [{ heading: "What happens now", lines: [`New links and emails use ${new URL(home).host}, and those keep working.`, "Put the record back and the address comes back by itself within a day.", "After 7 days without it, the address is removed."], link: { label: "Open Settings", url: home + "/dashboard#settings" } }],
    "Bookings you already have aren't affected.") };
  await env.DB.prepare("INSERT OR IGNORE INTO emails (id, booking_id, to_addr, mail, next_at, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(`address_lost:${d.user_id}:${d.since}`, d.user_id, mail.to, JSON.stringify(mail), Date.now(), Date.now()).run();
}

const terms = (env: Env, host: string) => ({
  hostname: host,
  what_happens: [
    "You add two DNS records where your web address is managed. We show them next.",
    "Once both are seen and the certificate is ready, your booking pages open at this address and new links and emails use it.",
    "Your dashboard and sign-in stay where they are, and links you already sent keep working.",
    "If it isn't ready within 7 days, it's removed and you can try again.",
  ],
});

/** Starts an owner's own address. Nothing is made at Cloudflare until the TXT record proves it's theirs. */
export async function setDomain(env: Env, user: User, a: { hostname?: unknown }, confirm: boolean) {
  need(ownAddresses(env), "This server isn't set up for your own web address");
  const host = checkHost(env, a.hostname), plan = await planOf(env, user);
  if (plan && !plan.own_address) throw new UserError("Your plan doesn't include your own web address." + (plan.upgrade_url ? " See plans in Settings." : ""), 402);
  const cur = await get(env, user.id);
  need(!cur || cur.hostname === host, `You already have ${cur?.hostname}. Remove it before adding another`, 409);
  const held = await env.DB.prepare("SELECT 1 FROM custom_domains WHERE hostname = ? AND cf_id IS NOT NULL AND user_id != ?").bind(host, user.id).first();
  need(!held, "That address is already in use here", 409);
  // Asking again looks now, for an owner who has just added the records. A minute apart at most, since each look asks Cloudflare.
  if (cur) return shown(env, Date.now() - cur.checked_at < 60_000 ? cur : await check(env, cur));
  if (!confirm) return terms(env, host);
  const now = Date.now(), token = crypto.randomUUID().replace(/-/g, "");
  await env.DB.prepare("INSERT OR IGNORE INTO custom_domains (user_id, hostname, check_token, created_at, since) VALUES (?, ?, ?, ?, ?)").bind(user.id, host, token, now, now).run();
  return shown(env, (await get(env, user.id))!);
}

/** Takes the address away, at Cloudflare too. Someone else can then have it, once they prove it. */
async function drop(env: Env, d: Domain) {
  if (d.cf_id) {
    const gone = await cf(env, "DELETE", "/" + d.cf_id);
    if (!gone.ok && gone.status !== 404) throw new UserError("We couldn't remove the address just now. Try again in a minute.", 409);
  }
  await env.DB.prepare("DELETE FROM custom_domains WHERE user_id = ? AND hostname = ?").bind(d.user_id, d.hostname).run();
}

export async function removeDomain(env: Env, user: User, confirm: boolean) {
  const d = await get(env, user.id);
  need(d, "You haven't added a web address", 404);
  if (!confirm) return { remove: d.hostname, what_happens: [d.status === "live" ? `Your pages stop opening at ${d.hostname}. Links you sent with that address stop working.` : "Nothing was live yet, so no link changes.", "Links on this server's own address keep working, and new links and emails use it."] };
  await drop(env, d);
  return { removed: d.hostname };
}

/** For closing an account: the address goes first, so it isn't left at Cloudflare. */
export async function forgetDomain(env: Env, userId: string) {
  const d = await get(env, userId);
  if (d) await drop(env, d);
}

/** The five minute job: addresses not live yet are looked at each run, live ones once a day, and one that hasn't worked for 7 days is let go. */
export async function checkDue(env: Env, now = Date.now()) {
  if (!ownAddresses(env)) return;
  const due = (await env.DB.prepare("SELECT * FROM custom_domains WHERE (status != 'live' AND checked_at < ?1) OR (status = 'live' AND checked_at < ?2) ORDER BY checked_at LIMIT 20").bind(now - 4 * 60_000, now - DAY).all<Domain>()).results;
  for (const d of due) {
    try {
      if (d.status !== "live" && now - d.since > LET_GO) await drop(env, d);
      else await check(env, d, now);
    } catch (e) { console.error("own address job failed", e); }
  }
}

/** The owner whose pages a request on this address may show, or null when the address isn't live here. */
export const ownerAt = (env: Env, host: string) =>
  env.DB.prepare("SELECT u.* FROM custom_domains d JOIN users u ON u.id = d.user_id WHERE d.hostname = ? AND d.status = 'live'").bind(host.toLowerCase()).first<User>();
