// Cities and countries for picking a timezone, from what the browser knows. Our own lists are only the ids that still
// carry a city's old name, and big cities that no zone is named after.

const RENAMED: Record<string, string> = { Calcutta: "Kolkata", Saigon: "Ho Chi Minh City", Katmandu: "Kathmandu", Rangoon: "Yangon", Kiev: "Kyiv", Godthab: "Nuuk", Faeroe: "Faroe", Truk: "Chuuk", Ponape: "Pohnpei" };
const COMMON = ["Europe/Berlin", "Asia/Dubai", "Europe/London", "America/New_York"];

// The zone each is in, by an id every browser knows.
const BIG: [string, string][] = Object.entries({
  "Asia/Kolkata": "Mumbai,Delhi,New Delhi,Bengaluru,Bangalore,Chennai,Hyderabad,Pune,Ahmedabad", "Asia/Shanghai": "Beijing,Shenzhen,Guangzhou",
  "America/Los_Angeles": "San Francisco,San Diego,San Jose,Seattle,Las Vegas,Portland", "America/New_York": "Boston,Washington,Miami,Atlanta,Philadelphia",
  "America/Chicago": "Dallas,Houston,Austin", "America/Toronto": "Montreal,Ottawa", "America/Sao_Paulo": "Rio de Janeiro,Brasilia",
  "Europe/Berlin": "Munich,Frankfurt,Hamburg", "Europe/London": "Manchester,Edinburgh", "Europe/Madrid": "Barcelona", "Europe/Rome": "Milan",
  "Europe/Zurich": "Geneva", "Europe/Moscow": "St Petersburg", "Asia/Tokyo": "Osaka,Kyoto", "Asia/Dubai": "Abu Dhabi", "Asia/Karachi": "Islamabad,Lahore",
  "Africa/Johannesburg": "Cape Town", "Africa/Lagos": "Abuja", "Australia/Sydney": "Canberra", "Pacific/Auckland": "Wellington", "Asia/Jerusalem": "Tel Aviv",
}).flatMap(([zone, cities]) => cities.split(",").map((c): [string, string] => [c, zone]));
// What people call a country besides its name and the browser's short one.
const ALSO: Record<string, string> = { US: "USA", AE: "UAE" };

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
    const short = new Intl.DisplayNames(["en"], { type: "region", fallback: "none", style: "short" });
    const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
    for (const code of letters.flatMap((a) => letters.map((b) => a + b))) {
      const name = names.of(code);
      if (!name) continue;
      const locale = new Intl.Locale("und-" + code) as Intl.Locale & { getTimeZones?: () => string[]; timeZones?: string[] };
      for (const z of locale.getTimeZones?.() ?? locale.timeZones ?? []) countries.set(same(z), [...new Set([...(countries.get(same(z)) ?? []), name, short.of(code)!, ALSO[code] ?? name])]);
    }
  }
  return countries.get(same(zone)) ?? [];
}

// The browser's list leaves UTC out.
const all = () => [...(Intl.supportedValuesOf?.("timeZone") ?? COMMON), "UTC"];
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** What the list shows. Without a search: the saved zone and a few big cities. The saved id is always the one offered
 * for its place, so picking it again changes nothing. */
export function search(query: string, current: string): string[] {
  const q = plain(query);
  const offered = (z: string) => (current && sameZone(z, current) ? current : z);
  if (!q) return [...new Set([current, ...COMMON].filter(Boolean).map(offered))];
  const pool = [...new Set([...(current ? [current] : []), ...all().map(offered)])];
  // A city that starts with it, then a country called exactly that, then one that starts so, then a later word. The
  // middle of a word comes last, and only for four letters or more.
  const big = BIG.filter(([c]) => plain(c).startsWith(q)).map(([, z]) => same(z));
  const rank = (z: string) => {
    if (plain(cityOf(z)).startsWith(q) || big.includes(same(z))) return 0;
    const lands = countriesOf(z).map(plain);
    if (lands.includes(q)) return 1;
    if (lands.some((c) => c.startsWith(q))) return 2;
    const words = [cityOf(z), zoneName(z), z, ...lands].map((s) => " " + plain(s).replace(/[\/_-]/g, " "));
    if (words.some((s) => s.includes(" " + q))) return 3;
    return q.length >= 4 && words.some((s) => s.includes(q)) ? 4 : 5;
  };
  return pool.map((z) => [rank(z), z] as const).filter(([r]) => r < 5).sort((a, b) => a[0] - b[0] || cityOf(a[1]).localeCompare(cityOf(b[1]))).map(([, z]) => z).slice(0, 50);
}
