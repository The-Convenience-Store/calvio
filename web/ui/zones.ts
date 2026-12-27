// Cities and countries for picking a timezone, all from what the browser knows. No table of our own but the ids
// that still carry a city's old name.

const RENAMED: Record<string, string> = { Calcutta: "Kolkata", Saigon: "Ho Chi Minh City", Katmandu: "Kathmandu", Rangoon: "Yangon", Kiev: "Kyiv", Godthab: "Nuuk", Faeroe: "Faroe", Truk: "Chuuk", Ponape: "Pohnpei" };
const COMMON = ["Europe/Berlin", "Asia/Dubai", "Europe/London", "America/New_York"];

export const cityOf = (zone: string) => {
  const last = zone.slice(zone.lastIndexOf("/") + 1);
  return RENAMED[last] ?? last.replaceAll("_", " ");
};

const part = (zone: string, options: Intl.DateTimeFormatOptions, at: Date) => {
  try { return new Intl.DateTimeFormat("en-US", { ...options, timeZone: zone }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? ""; } catch { return ""; }
};
/** "India Standard Time", "Central European Time". */
export const zoneName = (zone: string, at = new Date()) => part(zone, { timeZoneName: "longGeneric" }, at);

export const timeIn = (zone: string, hour12: boolean, at = new Date()) => {
  try { return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12, timeZone: zone }).format(at); } catch { return ""; }
};

/** Two ids for one place, such as Asia/Calcutta and Asia/Kolkata, give the same answer. */
const same = (zone: string) => {
  try { return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone; } catch { return zone; }
};
export const sameZone = (a: string, b: string) => same(a) === same(b);

let countries: Map<string, string[]> | undefined;
/** The countries each zone is used in. Empty in a browser that can't say, and then cities and zone names still match. */
function countriesOf(zone: string) {
  if (!countries) {
    countries = new Map();
    const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
    const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
    for (const code of letters.flatMap((a) => letters.map((b) => a + b))) {
      const name = names.of(code);
      if (!name) continue;
      const locale = new Intl.Locale("und-" + code) as Intl.Locale & { getTimeZones?: () => string[]; timeZones?: string[] };
      for (const z of locale.getTimeZones?.() ?? locale.timeZones ?? []) countries.set(same(z), [...(countries.get(same(z)) ?? []), name]);
    }
  }
  return countries.get(same(zone)) ?? [];
}

const all = () => Intl.supportedValuesOf?.("timeZone") ?? COMMON;
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** What the list shows. Without a search: the saved zone and a few big cities. The saved id is always the one offered
 * for its place, so picking it again changes nothing. */
export function search(query: string, current: string): string[] {
  const q = plain(query);
  const offered = (z: string) => (current && sameZone(z, current) ? current : z);
  if (!q) return [...new Set([current, ...COMMON].filter(Boolean).map(offered))];
  const pool = [...new Set([...(current ? [current] : []), ...all().map(offered)])];
  // A city that starts with it first, then a country, then anything else that holds it.
  const rank = (z: string) => {
    if (plain(cityOf(z)).startsWith(q)) return 0;
    if (countriesOf(z).some((c) => plain(c).startsWith(q))) return 1;
    return [cityOf(z), zoneName(z), z.replaceAll("_", " ")].some((s) => plain(s).includes(q)) ? 2 : 3;
  };
  return pool.map((z) => [rank(z), z] as const).filter(([r]) => r < 3).sort((a, b) => a[0] - b[0] || cityOf(a[1]).localeCompare(cityOf(b[1]))).map(([, z]) => z).slice(0, 50);
}
