// Where meetings and open hours sit on the Home screen's week, in the owner's own timezone.
export type Win = { startMin: number; endMin: number };
export type Day = { key: string; date: Date; open: Win[]; today: boolean };

/** The calendar day (2026-12-24) and minutes after midnight of a moment, in a timezone. */
export function place(ms: number, timeZone: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(ms).map((x) => [x.type, x.value]));
  return { key: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}

/** Seven days from today with each day's open hours; a date with its own hours replaces the weekly ones. */
export function weekFrom(now: number, timeZone: string, windows: ({ weekday: number } & Win)[], overrides: { date: string; windows: Win[] }[]): Day[] {
  const today = place(now, timeZone).key;
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(today + "T00:00:00Z");
    date.setUTCDate(date.getUTCDate() + i);
    const key = date.toISOString().slice(0, 10);
    return { key, date, today: i === 0, open: overrides.find((o) => o.date === key)?.windows ?? windows.filter((w) => w.weekday === date.getUTCDay()) };
  });
}

/** The hours the week needs to show, in whole hours, at least 9 to 5. */
export function span(wins: Win[]) {
  const from = Math.min(540, ...wins.map((w) => w.startMin)), to = Math.max(1020, ...wins.map((w) => w.endMin));
  return { from: Math.floor(from / 60) * 60, to: Math.ceil(to / 60) * 60 };
}
