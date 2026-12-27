import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Skeleton } from "@/ui/skeleton";
import { cn } from "@/ui/utils";
import { act } from "../api";
import type { Profile } from "../format";
import { place, span, weekFrom, type Win } from "../ui/week";
import type { Booking } from "./Bookings";

type Hours = { timezone: string; windows: ({ weekday: number } & Win)[] };
type Override = { date: string; windows: Win[] };

const who = (b: Booking) => (b.group && b.group.guests > 1 ? b.group.guests + " guests" : b.guest_name);

/** The next seven days of these bookings, against the owner's hours. */
export function Week({ list, me }: { list: Booking[]; me: Profile }) {
  const [hours, setHours] = useState<{ week: Hours; dates: Override[] } | null>(null);
  useEffect(() => {
    Promise.all([act<Hours>("get_availability"), act<Override[]>("list_date_overrides")]).then(([week, dates]) => setHours({ week, dates }), (e) => toast.error(e.message));
  }, []);
  if (!hours) return <Skeleton className="h-[32rem]" />;
  const now = Date.now();
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", hour12: me.time_format !== "24h", timeZone: hours.week.timezone });
  return <Grid list={list} hours={hours} now={now} time={time} nextId={list.find((b) => b.status === "confirmed" && b.end_utc > now)?.id} />;
}

const HOUR = 52; // px

/** The next seven days. Hours the owner doesn't work are shaded, requests are dashed, and the next meeting is the one solid block. Phones get the same week as a list. */
function Grid({ list, hours, now, time, nextId }: { list: Booking[]; hours: { week: Hours; dates: Override[] }; now: number; time: Intl.DateTimeFormat; nextId?: string }) {
  const tz = hours.week.timezone;
  const days = weekFrom(now, tz, hours.week.windows, hours.dates);
  const seen = new Set<string>(); // a group session is one block, however many guests share it
  const blocks = list.flatMap((b) => {
    const at = place(b.start_utc, tz), id = b.group ? b.event_slug + b.start_utc : b.id;
    if (seen.has(id) || !days.some((d) => d.key === at.key)) return [];
    seen.add(id);
    return [{ b, key: at.key, startMin: at.min, endMin: Math.min(1440, at.min + (b.end_utc - b.start_utc) / 6e4) }];
  });
  const { from, to } = span([...days.flatMap((d) => d.open), ...blocks]);
  const y = (min: number) => ((min - from) / 60) * HOUR;
  const box = (w: Win) => ({ top: y(w.startMin), height: ((w.endMin - w.startMin) / 60) * HOUR });
  const lines = Array.from({ length: (to - from) / 60 }, (_, i) => from + i * 60);
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, { ...o, timeZone: "UTC" });
  const hour = f({ hour: "numeric", hour12: time.resolvedOptions().hour12 });
  const at = place(now, tz).min;
  const on = (key: string) => blocks.filter((x) => x.key === key);

  return (
    <section aria-label="Your next 7 days">
      <ul className="border-t sm:hidden">
        {days.filter((d) => on(d.key).length).map((d) => (
          <li key={d.key} className="grid grid-cols-[4.5rem_1fr] gap-3 border-b py-4">
            <p className={cn("font-semibold", d.today && "text-primary")}>{d.today ? "Today" : f({ weekday: "short", day: "numeric" }).format(d.date)}</p>
            <ul className="grid gap-3">{on(d.key).map(({ b }) => (
              <li key={b.id}><a href="#bookings" className="grid gap-0.5"><span className="font-medium wrap-anywhere">{who(b)}</span><span className="text-sm text-muted-foreground">{time.format(b.start_utc)}, {b.event_title}{b.status === "pending" && ", waiting for you"}</span></a></li>
            ))}</ul>
          </li>
        ))}
      </ul>
      <div className="hidden grid-cols-[3.25rem_repeat(7,minmax(0,1fr))] sm:grid">
        <span />
        {days.map((d) => (
          <p key={d.key} className={cn("px-2 pb-3 text-sm", d.today ? "font-semibold text-primary" : "text-muted-foreground")}>
            <span aria-hidden>{f({ weekday: "short" }).format(d.date)} <span className={cn("tabular-nums", !d.today && "text-foreground")}>{d.date.getUTCDate()}</span></span>
            <span className="sr-only">{f({ weekday: "long", day: "numeric", month: "long" }).format(d.date)}, {on(d.key).length || "no"} {on(d.key).length === 1 ? "meeting" : "meetings"}</span>
          </p>
        ))}
        <div aria-hidden className="relative" style={{ height: y(to) }}>
          {lines.map((m, i) => i > 0 && <span key={m} className="absolute right-2 -translate-y-1/2 text-xs text-muted-foreground tabular-nums" style={{ top: y(m) }}>{hour.format(m * 6e4)}</span>)}
        </div>
        {days.map((d) => (
          <div key={d.key} className="relative border-y border-l bg-muted last:border-r">
            {d.open.map((w, i) => <div key={i} aria-hidden className="absolute inset-x-0 bg-background" style={box(w)} />)}
            {lines.map((m, i) => i > 0 && <div key={m} aria-hidden className="absolute inset-x-0 h-px bg-border/70" style={{ top: y(m) }} />)}
            {on(d.key).map(({ b, ...w }) => (
              <a key={b.id} href="#bookings" aria-label={`${who(b)}, ${b.event_title}, ${time.format(b.start_utc)}${b.status === "pending" ? ", waiting for you" : ""}`} style={box(w)}
                className={cn("absolute inset-x-1 overflow-hidden rounded-sm px-2 py-1 text-xs leading-4 transition-colors",
                  b.status === "pending" ? "border border-dashed border-foreground/50 bg-background hover:bg-muted" : b.id === nextId ? "bg-primary text-primary-foreground" : "bg-accent text-accent-foreground hover:bg-accent/80")}>
                <span className="block truncate font-medium">{who(b)}</span>
                {w.endMin - w.startMin >= 45 && <span className="block truncate opacity-80">{time.format(b.start_utc)}</span>}
              </a>
            ))}
            {d.today && at > from && at < to && <div aria-hidden className="absolute inset-x-0 h-0.5 bg-primary" style={{ top: y(at) }} />}
          </div>
        ))}
      </div>
    </section>
  );
}
