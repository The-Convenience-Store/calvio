import type React from "react";

/** Welcome and sign-in art, filling its column: this month set large, with the one time a guest picked. */
export function HeroArt() {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  const lead = (new Date(y, m, 1).getDay() + 6) % 7, days = new Date(y, m + 1, 0).getDate();
  // A weekday two weeks in, so the picked day always sits mid-page.
  const picked = 15 - ((lead + 14) % 7) + 2;
  const f = (o: Intl.DateTimeFormatOptions, d: Date) => new Intl.DateTimeFormat(undefined, o).format(d);
  return (
    <div aria-hidden className="flex h-full flex-col justify-between gap-10 bg-brand p-10 text-brand-foreground lg:p-14">
      <p className="text-2xl font-semibold tracking-tight">{f({ month: "long", year: "numeric" }, now)}</p>
      <div className="grid flex-1 auto-rows-fr grid-cols-7 content-center gap-y-2 text-[clamp(1.5rem,2.6vw,2.75rem)] leading-none font-medium tracking-tight tabular-nums">
        {Array.from({ length: lead }, (_, i) => <span key={"b" + i} />)}
        {Array.from({ length: days }, (_, i) => i + 1).map((n) => {
          const weekend = (lead + n - 1) % 7 > 4;
          return n === picked ? (
            <span key={n} className="-ml-3 mr-2 grid content-between self-stretch rounded-md whitespace-nowrap bg-primary p-3 text-primary-foreground">{n}<span className="text-sm font-medium tracking-normal">{f({ hour: "numeric", minute: "2-digit" }, new Date(y, m, n, 14))}</span></span>
          ) : <span key={n} className={"pt-3 " + (weekend ? "opacity-30" : "")}>{n}</span>;
        })}
      </div>
      <p className="text-2xl font-semibold tracking-tight">Let people book time with you</p>
    </div>
  );
}

/** A big empty state: what goes here and how to start. */
export function EmptyState({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <div className="grid justify-items-start gap-4 border-y py-12">
      <div className="grid gap-1">
        <h2 className="text-xl font-semibold">{title}</h2>
        <p className="max-w-md text-muted-foreground">{text}</p>
      </div>
      {children}
    </div>
  );
}

/** A diary date: a large figure with the weekday and month beside it. Used wherever a list runs by day. */
export function DiaryDate({ date, utc, today }: { date: Date; utc?: boolean; today?: boolean }) {
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, utc ? { ...o, timeZone: "UTC" } : o).format(date);
  return (
    <div className="flex items-center gap-3" aria-hidden>
      <span className={"text-2xl leading-none font-semibold tabular-nums " + "min-w-[2ch]" + (today ? " text-primary" : "")}>{utc ? date.getUTCDate() : date.getDate()}</span>
      <span className="text-sm leading-tight"><span className="font-medium">{f({ weekday: "short" })}</span><br /><span className="text-muted-foreground">{f({ month: "short" })}</span></span>
    </div>
  );
}
