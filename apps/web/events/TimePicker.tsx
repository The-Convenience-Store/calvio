import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/ui/button";
import { Calendar } from "@/ui/calendar";
import { Skeleton } from "@/ui/skeleton";
import { act } from "../api";

const long = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

/* A day on the calendar, then its open times. exclude: a booking being moved, whose own time counts as open but isn't offered. */
export function TimePicker({ slug, exclude, first, time, picked, onPick, onTurn }: {
  slug: string; exclude?: string; first?: number; time: Intl.DateTimeFormat; picked: string[]; onPick: (iso: string) => void; onTurn?: () => void;
}) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const start = new Date(Math.max(first ?? 0, today.getTime()));
  const [month, setMonth] = useState(new Date(start.getFullYear(), start.getMonth(), 1));
  const [day, setDay] = useState<Date | undefined>(first ? new Date(first) : undefined);
  // Open times for the shown month, keyed by local day, so days with none can be greyed out like the guest page.
  const [byDay, setByDay] = useState<Map<string, string[]> | null>(null);

  useEffect(() => {
    let live = true; // a slow answer for a month no longer shown is ignored
    setByDay(null); onTurn?.();
    const from = new Date(Math.max(month.getTime(), Date.now()));
    const days = Math.ceil((new Date(month.getFullYear(), month.getMonth() + 1, 1).getTime() - from.getTime()) / 864e5);
    // A group event type's times come with their places left.
    act<(string | { start: string })[]>("find_slots", { slug, from: from.toISOString(), days, exclude_booking: exclude })
      .then((s) => {
        if (!live) return;
        const m = new Map<string, string[]>();
        for (const x of s.map((o) => (typeof o === "string" ? o : o.start))) { if (exclude && Date.parse(x) === first) continue; const k = new Date(x).toDateString(); m.set(k, [...(m.get(k) ?? []), x]); }
        setByDay(m);
      }, (e) => { if (live) { toast.error(e.message); setByDay(new Map()); } });
    return () => { live = false; };
  }, [month, slug]);
  const slots = byDay && day ? byDay.get(day.toDateString()) ?? [] : null;

  return (
    <div className="grid gap-4 sm:grid-cols-[auto_1fr] @max-[12rem]:w-[100cqw] @max-[12rem]:grid-cols-1">
      {/* On a phone the box takes the whole width and its rows keep their height, so the window doesn't grow. */}
      <Calendar mode="single" selected={day} onSelect={(d) => { setDay(d); onTurn?.(); }} month={month} onMonthChange={setMonth} startMonth={today} weekStartsOn={1} disabled={(d) => !byDay?.has(d.toDateString())} className="rounded-lg border max-sm:@min-[12rem]:w-full max-sm:@min-[12rem]:**:[td]:aspect-auto max-sm:@min-[12rem]:**:[td_button]:aspect-auto max-sm:@min-[12rem]:**:[td_button]:h-(--cell-size) max-sm:@min-[12rem]:**:[td_button]:min-w-0" />
      <div className="grid content-start gap-2 @max-[12rem]:grid-cols-1">
        <p className="text-sm font-medium">{day ? long.format(day) : "Pick a day"}</p>
        {!byDay ? <Skeleton className="h-24" /> : !slots ? null : slots.length ? (
          <div className="grid max-h-64 grid-cols-2 @max-[12rem]:grid-cols-1 gap-2 overflow-y-auto pr-1">
            {slots.map((s) => (
              <Button key={s} type="button" aria-pressed={picked.includes(s)} variant={picked.includes(s) ? "default" : "outline"} size="sm" className="tabular-nums" onClick={() => onPick(s)}>
                {time.format(Date.parse(s))}
              </Button>
            ))}
          </div>
        ) : <p className="text-sm text-muted-foreground">No open times that day.</p>}
      </div>
    </div>
  );
}
