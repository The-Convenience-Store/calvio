// Encrypts stored OAuth tokens with the TOKEN_KEY secret.
import type { Env } from "../bookings/booking.ts";

/* Token encryption (AES-GCM, 12-byte IV prepended, base64) */
async function aes(env: Env) {
  const hex = env.TOKEN_KEY ?? "";
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error("TOKEN_KEY must be 64 hex characters");
  const raw = new Uint8Array(hex.match(/../g)!.map((b) => parseInt(b, 16)));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(env: Env, text: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aes(env), new TextEncoder().encode(text)));
  const all = new Uint8Array(iv.length + ct.length);
  all.set(iv); all.set(ct, iv.length);
  // In pieces: a long text has more bytes than one call can take.
  let bytes = "";
  for (let i = 0; i < all.length; i += 8192) bytes += String.fromCharCode(...all.subarray(i, i + 8192));
  return btoa(bytes);
}

export async function open(env: Env, sealed: string) {
  const all = Uint8Array.from(atob(sealed), (c) => c.charCodeAt(0));
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12) }, await aes(env), all.slice(12));
  return new TextDecoder().decode(pt);
}
