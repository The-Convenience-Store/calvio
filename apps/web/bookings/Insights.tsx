import { useEffect, useState } from "react";
import { Badge } from "@/ui/badge";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Skeleton } from "@/ui/skeleton";
import { cn } from "@/ui/utils";
import { act } from "../api";
import type { EventType, Profile } from "../format";

type Data = {
  timezone: string; bookings: number; cancelled: { total: number; by_you: number; by_guests: number; unconfirmed: number }; declined: number;
  no_shows: { total: number; meetings_over: number; percent: number | null };
  popular_times: { weekday: number; hour: number; meetings: number }[]; // most popular first
  event_types: { id: string; title: string; deleted: boolean; bookings: number; cancelled: number; no_shows: number }[];
};

const DAY = 86_400_000;
const WEEK = [1, 2, 3, 4, 5, 6, 0]; // Monday first, like Availability
const RANGES = { "30": "Last 30 days", month: "This month", "90": "Last 90 days", custom: "Choose dates" };
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
// 2 January 2000 was a Sunday.
const weekday = (d: number, style: "short" | "long") => new Intl.DateTimeFormat(undefined, { weekday: style, timeZone: "UTC" }).format(Date.UTC(2000, 0, 2 + d));

/** First and last day of a range, in the owner's timezone. */
function days(range: string, timeZone?: string) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(), ms = Date.parse(today);
  if (range !== "month") return { from: iso(ms - (Number(range) - 1) * DAY), to: today };
  const [y, m] = today.split("-").map(Number);
  return { from: today.slice(0, 8) + "01", to: iso(Date.UTC(y, m, 0)) };
}

/** How the owner's bookings are going. Counts only, worked out from the bookings they already have. */
export function Insights({ me }: { me: Profile }) {
  const [range, setRange] = useState("30");
  const [dates, setDates] = useState(() => days("30", me.timezone));
  const [type, setType] = useState("all");
  const [types, setTypes] = useState<EventType[]>([]);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");

  useEffect(() => { act<EventType[]>("list_event_types").then(setTypes, () => {}); }, []);
  useEffect(() => {
    if (!dates.from || !dates.to) return; // a date is still being typed
    let current = true; // a slower answer for an earlier choice is dropped
    act<Data>("get_insights", { ...dates, ...(type !== "all" && { event_type_id: type }) })
      .then((d) => { if (current) { setData(d); setError(""); } }, (e) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [dates.from, dates.to, type]);

  const pick = (r: string) => { setRange(r); if (r !== "custom") setDates(days(r, me.timezone)); };

  return (
    <div className="grid grid-cols-1 gap-8">
      <div className="flex flex-wrap items-end gap-4">
        <div className="grid gap-2">
          <Label htmlFor="range">Dates</Label>
          <Select value={range} onValueChange={pick}>
            <SelectTrigger id="range" className="w-44"><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(RANGES).map(([k, label]) => <SelectItem key={k} value={k}>{label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {range === "custom" && (["from", "to"] as const).map((k) => (
          <div key={k} className="grid gap-2">
            <Label htmlFor={"day-" + k}>{k === "from" ? "First day" : "Last day"}</Label>
            <Input id={"day-" + k} type="date" className="w-40" value={dates[k]} onChange={(e) => setDates({ ...dates, [k]: e.target.value })} />
          </div>
        ))}
        <div className="grid min-w-0 gap-2">
          <Label htmlFor="type">Event type</Label>
          <Select value={type} onValueChange={setType}>
            <SelectTrigger id="type" className="w-56 max-w-full"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">All event types</SelectItem>{types.map((t) => <SelectItem key={t.id} value={t.id}>{t.title}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : !data ? <Skeleton className="h-96" /> : <Numbers d={data} me={me} />}
    </div>
  );
}

function Numbers({ d, me }: { d: Data; me: Profile }) {
  if (!d.bookings && !d.declined) return <p role="status" className="border-t pt-8 text-muted-foreground">No bookings in these dates.</p>;
  const { by_you, by_guests, unconfirmed, total } = d.cancelled;
  const { total: noShows, meetings_over, percent } = d.no_shows;
  const figures: [string, number, string][] = [
    ["Bookings", d.bookings, "Confirmed and cancelled, one for each guest"],
    ["Cancelled", total, total ? `${by_you} by you, ${by_guests} by guests${unconfirmed ? `, ${unconfirmed} never confirmed` : ""}` : "By you or by guests"],
    ["No-shows", noShows, !noShows ? "Mark guests who didn't come in Bookings to see this" : percent === null ? "Guests you marked as no-shows" : `${percent}% of the ${meetings_over} bookings that are over`],
    ["Declined", d.declined, "Requests you declined or didn't answer in time, not part of bookings"],
  ];
  return (
    <>
      <p role="status" className="sr-only">{d.bookings} bookings, {total} cancelled, {noShows} no-shows, {d.declined} declined</p>
      <dl className="grid gap-6 border-y py-6 sm:grid-cols-2 lg:grid-cols-4">
        {figures.map(([name, n, help]) => (
          <div key={name} className="grid content-start gap-1">
            <dt className="text-sm font-medium">{name}</dt>
            <dd className="text-4xl font-semibold tracking-tight tabular-nums">{n}</dd>
            <dd className="max-w-[32ch] text-sm text-muted-foreground">{help}</dd>
          </div>
        ))}
      </dl>
      <div className="grid grid-cols-1 gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        {d.popular_times.length > 0 && <Times d={d} me={me} />}
        <section aria-labelledby="by-type" className="grid content-start gap-4">
          <h2 id="by-type" className="font-semibold">Event types</h2>
          <table className="w-full text-sm">
            <thead className="border-b text-left text-muted-foreground"><tr><th scope="col" className="py-2 font-normal">Name</th><th scope="col" className="py-2 pl-4 text-right font-normal">Bookings</th><th scope="col" className="py-2 pl-4 text-right font-normal">Cancelled</th><th scope="col" className="py-2 pl-4 text-right font-normal">No-shows</th></tr></thead>
            <tbody className="divide-y">
              {d.event_types.map((t) => (
                <tr key={t.id}>
                  <th scope="row" className="py-3 text-left font-medium wrap-anywhere">{t.title}{t.deleted && <Badge variant="secondary" className="ml-2">Deleted</Badge>}</th>
                  <td className="py-3 pl-4 text-right tabular-nums">{t.bookings}</td>
                  <td className="py-3 pl-4 text-right tabular-nums">{t.cancelled}</td>
                  <td className="py-3 pl-4 text-right tabular-nums">{t.no_shows}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
      <p className="text-sm text-muted-foreground">Counted by the day the meeting takes place. Requests still waiting for you aren't counted.</p>
    </>
  );
}

/** Weekdays across and hours down, so it fits a phone. The number is in the cell, and the tint only repeats it. */
function Times({ d, me }: { d: Data; me: Profile }) {
  const at = new Map(d.popular_times.map((t) => [t.weekday * 24 + t.hour, t.meetings]));
  const most = d.popular_times[0].meetings, all = d.popular_times.map((t) => t.hour), first = Math.min(...all), last = Math.max(...all);
  const hour = new Intl.DateTimeFormat(undefined, { hour: "numeric", hour12: me.time_format !== "24h", timeZone: "UTC" });
  return (
    <section aria-labelledby="times" className="grid content-start gap-4">
      <div>
        <h2 id="times" className="font-semibold">Popular times</h2>
        <p className="text-sm text-muted-foreground">When confirmed meetings start, in {d.timezone.replaceAll("_", " ")} time</p>
      </div>
      <table className="w-full table-fixed border-separate border-spacing-0.5 text-sm">
        <thead><tr><th scope="col" className="w-14"><span className="sr-only">Hour</span></th>{WEEK.map((w) => <th key={w} scope="col" className="pb-1 text-xs font-normal text-muted-foreground"><span aria-hidden>{weekday(w, "short")}</span><span className="sr-only">{weekday(w, "long")}</span></th>)}</tr></thead>
        <tbody>
          {Array.from({ length: last - first + 1 }, (_, i) => first + i).map((h) => (
            <tr key={h}>
              <th scope="row" className="pr-2 text-right text-xs font-normal whitespace-nowrap text-muted-foreground">{hour.format(h * 3_600_000)}</th>
              {WEEK.map((w) => {
                const n = at.get(w * 24 + h) ?? 0;
                return <td key={w} className={cn("h-9 rounded-sm text-center tabular-nums", n ? "font-medium" : "bg-muted/50")} style={n ? { background: `color-mix(in oklab, var(--primary) ${Math.round(15 + (30 * n) / most)}%, var(--muted))` } : undefined}>{n || <span className="sr-only">0</span>}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
