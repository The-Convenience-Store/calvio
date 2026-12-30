// Checks on addresses owners give: where webhooks are sent, and where guests go after booking.
import { need, UserError, type Env } from "../bookings/booking.ts";
import { PASS, type AfterBooking } from "../bookings/after.ts";

const hostOf = (url?: string) => (url && URL.canParse(url) ? new URL(url).hostname : null);

/** A full https address on the public internet that isn't this service's own. `port`: one of its own is fine. `what` starts the messages, such as "Webhook addresses". */
export function publicUrl(v: unknown, env: Pick<Env, "origin" | "ACCOUNT_URL">, what: string, port = false): URL {
  const url = String(v ?? "").trim();
  let u: URL;
  try { u = new URL(url); } catch { throw new UserError("Enter a full address, starting with https://"); }
  need(u.protocol === "https:", `${what} must start with https://`);
  need(url.length <= 500, "Keep the address to 500 characters or fewer");
  need(!u.username && !u.password, `${what} can't hold a username or password`);
  const host = u.hostname.toLowerCase().replace(/\.+$/, "");
  // The URL parser already turns every IPv4 spelling (0x7f.1, 2130706433) into dotted digits.
  need(!/^[\d.]+$/.test(host) && !host.startsWith("["), "Use a domain name, not an IP address");
  need(!u.hostname.endsWith("..") && host.includes(".") && !/(^|\.)(localhost|internal|local|lan|home\.arpa)$/.test(host), `${what} must be on the public internet`);
  need(port || !u.port, `${what} can't name a port`);
  need(host !== hostOf(env.origin) && host !== hostOf(env.ACCOUNT_URL), `${what} can't point back at this service`);
  return u;
}

/** What guests see after booking, checked. Null keeps the usual confirmation. */
export function checkAfter(v: unknown, env: Pick<Env, "origin" | "ACCOUNT_URL">): AfterBooking | null {
  if (v === null || v === undefined) return null;
  const a = v as Record<string, unknown>, what = "Addresses for guests";
  if (a.kind === "message") {
    const text = String(a.text ?? "").trim(), links = a.links ?? [];
    need(text && text.length <= 1000, "Write a message of up to 1000 characters");
    need(Array.isArray(links) && links.length <= 3, "Add up to 3 links");
    return { kind: "message", text, links: (links as Record<string, unknown>[]).map((l) => {
      const label = String(l?.label ?? "").trim();
      need(label && label.length <= 60, "Give each link a name of up to 60 characters");
      return { label, url: publicUrl(l.url, env, what).toString() };
    }) };
  }
  need(a.kind === "redirect", "after_booking must be a message, a redirect, or null");
  const pass = a.pass ?? [];
  // Refused rather than dropped, so nobody thinks a guest's details are being sent.
  need(Array.isArray(pass) && pass.every((p) => PASS.includes(p)), `Only ${PASS.join(", ")} can be passed on. Nothing about the guest can.`);
  return { kind: "redirect", url: publicUrl(a.url, env, what).toString(), pass: PASS.filter((p) => pass.includes(p)) };
}
