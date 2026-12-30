// What guests read, in their own language. The English sentence is the key, so code stays readable and a missing translation falls back to it.
// The dashboard, owners' emails and everything an owner writes stay as they are. See docs/languages.md for adding a language.
import type { Env, User } from "../bookings/booking.ts";
import { ERRORS, type Gaps, type Key, type Words } from "./words/en.ts";
import { ES } from "./words/es.ts";
import { FR } from "./words/fr.ts";
import { DE } from "./words/de.ts";
import { PT } from "./words/pt.ts";

/** Every language there is a list for, by its own name. */
export const LANGS = { en: "English", es: "Español", fr: "Français", de: "Deutsch", pt: "Português" } as const;
export type Lang = keyof typeof LANGS;
export const LISTS: Record<Exclude<Lang, "en">, Words> = { es: ES, fr: FR, de: DE, pt: PT };
/** Languages someone who speaks them has read in full. Guests only see the others where GUEST_LANGS turns them on. */
export const READ: Lang[] = ["en"];

export const isLang = (v: unknown): v is Lang => typeof v === "string" && Object.hasOwn(LANGS, v);
/** The languages guests can have on this server. */
export function langsOn(env: Pick<Env, "GUEST_LANGS">) {
  const drafts = (env.GUEST_LANGS ?? "").toLowerCase().split(/[\s,]+/);
  return (Object.keys(LANGS) as Lang[]).filter((l) => READ.includes(l) || drafts.includes(l));
}

/** The first language a browser asks for that there is, or null. Anything it can't read is skipped. */
export function fromHeader(header: string | null, on: Lang[]): Lang | null {
  const asked = (header ?? "").slice(0, 500).split(",").map((part) => {
    const [tag, ...more] = part.trim().toLowerCase().split(";"), q = more.map((m) => m.trim()).find((m) => m.startsWith("q="));
    return { lang: tag.split("-")[0], q: q ? Number(q.slice(2)) || 0 : 1 };
  });
  return asked.filter((a): a is { lang: Lang; q: number } => a.q > 0 && on.includes(a.lang as Lang)).sort((a, b) => b.q - a.q)[0]?.lang ?? null;
}

/** picked: chosen on the page, so its links keep it. menu: what the page offers, empty when there's no choice. */
export type Voice = { lang: Lang; picked: Lang | null; menu: Lang[] };
const ENGLISH: Voice = { lang: "en", picked: null, menu: [] };

/** The language for a guest's request: the owner's one for everyone, or what the guest picked, what their booking has, or what their browser asks for. */
export function voiceFor(req: Request, env: Env, user?: User | null, saved?: string | null): Voice {
  const on = langsOn(env), one = user?.guest_lang;
  if (isLang(one)) return { ...ENGLISH, lang: isLang(saved) ? saved : one };
  const asked = new URL(req.url).searchParams.get("lang"), picked = on.find((l) => l === asked) ?? null;
  return { lang: picked ?? (isLang(saved) ? saved : null) ?? fromHeader(req.headers.get("accept-language"), on) ?? "en", picked, menu: on.length > 1 ? on : [] };
}
/** What a new booking remembers: the owner's one for everyone, or the guest's. */
export const keepLang = (user: User, lang: unknown): Lang | null => (isLang(user.guest_lang) ? user.guest_lang : isLang(lang) ? lang : null);

let voice = ENGLISH;
/** Makes something in a language. make can't wait for anything, since other requests run meanwhile and would get this language too. */
export function inLang<T>(to: Voice | Lang | string | null | undefined, make: () => T): T {
  const was = voice;
  voice = typeof to === "object" && to ? to : isLang(to) ? { ...ENGLISH, lang: to } : ENGLISH;
  try {
    const made = make();
    if (made instanceof Promise) throw new Error("inLang can't wait");
    return made;
  } finally { voice = was; }
}
export const now = (): Readonly<Voice> => voice;

const listed = (key: string): string => (voice.lang === "en" ? key : LISTS[voice.lang][key as Key] ?? key);
const fill = (text: string, values: Record<string, string | number> = {}) => text.replace(/\{(\w+)\}/g, (all, k) => (Object.hasOwn(values, k) ? String(values[k]) : all));

/** A sentence in the language being used, with its gaps filled in. In HTML, escape the values, never the sentence. */
export const say = <K extends Key>(key: K, ...[values]: [Gaps<K>] extends [never] ? [] : [Record<Gaps<K>, string | number>]): string => fill(listed(key), values);

const PATTERNS = [...ERRORS.filter((k) => k.includes("{")), "{n} minutes" as const].map((key) => ({
  key, names: [...key.matchAll(/\{(\w+)\}/g)].map((m) => m[1]), is: new RegExp(`^${key.replace(/[.*+?^$()[\]\\|]/g, "\\$&").replace(/\{\w+\}/g, "([\\s\\S]+)")}$`),
}));
/** An English sentence made elsewhere, such as an error, in the language being used. One it doesn't know stays English. */
export function resay(text: string): string {
  if (voice.lang === "en" || (ERRORS as readonly string[]).includes(text)) return listed(text);
  for (const p of PATTERNS) {
    const m = text.match(p.is);
    if (m) return fill(listed(p.key), Object.fromEntries(p.names.map((n, i) => [n, n === "length" ? resay(m[i + 1]) : m[i + 1]])));
  }
  return text;
}

/** A date or time the way the language writes it. */
export const dated = (ms: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(voice.lang === "en" ? "en-US" : voice.lang, o).format(ms);
/** Whether times have AM and PM. The owner chooses it in English; other languages do what's usual in them. */
export const ampm = (user: Pick<User, "hour12">) => (voice.lang === "en" ? Boolean(user.hour12) : undefined);
/** Keeps the language on a link in an email. */
export const withLang = (url: string) => (voice.lang === "en" ? url : `${url}${url.includes("?") ? "&" : "?"}lang=${voice.lang}`);

/** Starts a page's script: the sentences it says, how it writes dates, and what tells the server its language. */
export function scriptWords(js: string) {
  const words = voice.lang === "en" ? {} : Object.fromEntries([...js.matchAll(/\bsay\("([^"\\]+)"/g)].map((m) => [m[1], listed(m[1])]));
  return `const lang = ${JSON.stringify(voice.lang)}, picked = ${JSON.stringify(voice.picked)}, words = ${JSON.stringify(words).replace(/</g, "\\u003c")};
const say = (key, values) => (words[key] || key).replace(/[{]([a-z]+)[}]/g, (all, k) => (values && k in values ? values[k] : all));
const JSON_IN = { "content-type": "application/json", "accept-language": lang };
// The guest's own way of writing dates when it's the page's language, such as British English.
const locale = (navigator.languages || []).find((l) => l.split("-")[0] === lang) || lang;
// The readable name (India Standard Time) rather than the browser's zone ID, which can be a legacy one like Asia/Calcutta.
function tzName(tz) {
  try {
    const n = new Intl.DateTimeFormat(locale, { timeZone: tz, timeZoneName: "longGeneric" }).formatToParts().find((p) => p.type === "timeZoneName");
    if (n && !/^GMT/.test(n.value)) return n.value;
  } catch (e) {}
  return tz.replace(/_/g, " ");
}
const keep = (path) => {
  if (!picked) return path;
  const [at, ...hash] = path.split("#");
  return [at + (at.includes("?") ? "&" : "?") + "lang=" + picked, ...hash].join("#");
};
`;
}
