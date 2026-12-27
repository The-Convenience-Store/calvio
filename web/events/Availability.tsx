import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Check, CalendarPlus, Globe, Pencil, Plus, Trash2, TriangleAlert, X } from "lucide-react";
import { Button } from "@/ui/button";
import { Calendar } from "@/ui/calendar";
import { Card } from "@/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { RadioGroup, RadioGroupItem } from "@/ui/radio-group";
import { Skeleton } from "@/ui/skeleton";
import { Switch } from "@/ui/switch";
import { Textarea } from "@/ui/textarea";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { act } from "../api";
import { DiaryDate } from "../ui/HeroArt";
import { Calendars } from "../calendar/Calendars";
import { longDate, toMin, toTime, type Profile } from "../format";

type Win = { startMin: number; endMin: number };
type Override = { date: string; day_off: boolean; windows: Win[] };
type Outside = { start_utc: string; end_utc: string; event_title: string; guest_name: string };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const NINE_TO_FIVE: Win = { startMin: 540, endMin: 1020 };

/** Why each of one day's ranges can't be saved, or "" when it can. Ranges may touch but not overlap. */
const rangeErrors = (wins: Win[]) => wins.map((w, i) =>
  !(w.startMin < w.endMin) ? "Must end after it starts"
    : wins.some((o, j) => j !== i && o.startMin < o.endMin && w.startMin < o.endMin && o.startMin < w.endMin) ? "Overlaps other hours on this day" : "");

/** Move focus to the first field marked invalid; returns whether there was one. */
const focusInvalid = (form: HTMLFormElement) => {
  const el = form.querySelector<HTMLElement>("[aria-invalid=true]");
  el?.focus();
  return !!el;
};

export function Availability({ me }: { me: Profile }) {
  return (
    <div className="grid gap-8">
      <Calendars />
      <WeeklyHours />
      <Dates me={me} />
    </div>
  );
}

/** The hours as text, with empty days left out, to tell whether anything changed. */
const snapshot = (tz: string, week: Record<number, Win[]>) =>
  JSON.stringify([tz, ORDER.map((d) => week[d] ?? []).map((ws) => ws.map((w) => [w.startMin, w.endMin]))]);

function WeeklyHours() {
  const [tz, setTz] = useState<string | null>(null);
  const [week, setWeek] = useState<Record<number, Win[]>>({});
  const [saving, setSaving] = useState(false);
  // What the server has, so Save only lights up when something changed.
  const [saved, setSaved] = useState("");

  useEffect(() => {
    act<{ timezone: string; windows: (Win & { weekday: number })[] }>("get_availability").then(({ timezone, windows }) => {
      const w: Record<number, Win[]> = {};
      for (const x of windows) (w[x.weekday] ??= []).push({ startMin: x.startMin, endMin: x.endMin });
      setWeek(w); setTz(timezone); setSaved(snapshot(timezone, w));
    }, (e) => toast.error(e.message));
  }, []);
  if (tz === null) return <Skeleton className="h-96 rounded-xl" />;

  const setDay = (d: number, wins: Win[]) => setWeek({ ...week, [d]: wins });
  const changed = snapshot(tz, week) !== saved;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (focusInvalid(e.currentTarget as HTMLFormElement)) return;
    const windows = ORDER.flatMap((d) => (week[d] ?? []).map((w) => ({ weekday: d, ...w })));
    setSaving(true);
    try { await act("set_availability", { timezone: tz, windows }); setSaved(snapshot(tz, week)); toast.success("Hours saved"); } catch (err: any) { toast.error(err.message); }
    setSaving(false);
  };

  return (
    <Card className="gap-0 rounded-none border-x-0 border-b-0 bg-transparent p-0 pt-3">
      <form onSubmit={save}>
        <div className="flex flex-wrap items-end justify-between gap-4 border-b py-5">
          <div className="grid gap-0.5">
            <h2 className="text-lg font-medium">Weekly hours</h2>
            <p className="text-sm text-muted-foreground">The hours you take meetings, each week.</p>
          </div>
          <div className="grid w-full gap-2 sm:w-64">
            <Label htmlFor="tz" className="flex items-center gap-1.5"><Globe className="size-3.5" />Timezone</Label>
            <Input id="tz" list="zones" required value={tz} onChange={(e) => setTz(e.target.value)} />
            <datalist id="zones">{Intl.supportedValuesOf("timeZone").map((z) => <option key={z} value={z} />)}</datalist>
          </div>
        </div>
        <ul className="divide-y">
          {ORDER.map((d) => {
            const wins = week[d] ?? [];
            const on = wins.length > 0;
            const errs = rangeErrors(wins);
            return (
              <li key={d} className="grid gap-x-6 gap-y-3 py-4 sm:grid-cols-[9rem_1fr] sm:items-start md:grid-cols-1 lg:grid-cols-[9rem_22rem_1fr]">
                <label className="flex h-9 items-center gap-3 font-medium">
                  <Switch checked={on} onCheckedChange={(c) => setDay(d, c ? [NINE_TO_FIVE] : [])} aria-label={DAYS[d]} />
                  {DAYS[d]}
                </label>
                {on ? (
                  <div className="grid gap-2">
                    {wins.map((w, i) => (
                      <Range key={i} label={DAYS[d]} w={w} error={errs[i]} onChange={(nw) => setDay(d, wins.map((x, j) => (j === i ? nw : x)))}
                        onRemove={() => setDay(d, wins.filter((_, j) => j !== i))} />
                    ))}
                    <Button type="button" variant="ghost" size="sm" className="justify-self-start text-muted-foreground"
                      onClick={() => setDay(d, [...wins, { startMin: wins.at(-1)!.endMin, endMin: Math.min(wins.at(-1)!.endMin + 60, 1440) }])}>
                      <Plus />Add hours
                    </Button>
                  </div>
                ) : <p className="flex h-9 items-center text-sm text-muted-foreground">Unavailable</p>}
                <DayShape wins={wins} />
              </li>
            );
          })}
        </ul>
        <div className="flex items-center justify-end gap-3 border-t py-3">
          <p role="status" className="flex items-center gap-1.5 text-sm text-muted-foreground">{!changed && <><Check className="size-4" />Saved</>}</p>
          <Button type="submit" disabled={saving || !changed}>Save hours</Button>
        </div>
      </form>
    </Card>
  );
}

/** The day from midnight to midnight, open hours filled in, so the week's shape shows at a glance. The fields beside it hold the same times. */
function DayShape({ wins }: { wins: Win[] }) {
  return (
    <div aria-hidden className="relative hidden h-9 rounded-sm bg-muted lg:block">
      {wins.map((w, i) => w.startMin < w.endMin && (
        <div key={i} className="absolute inset-y-0 rounded-sm bg-open" style={{ left: w.startMin / 14.4 + "%", width: (w.endMin - w.startMin) / 14.4 + "%" }} />
      ))}
      {[25, 50, 75].map((x) => <div key={x} className="absolute inset-y-0 w-px bg-foreground/10" style={{ left: x + "%" }} />)}
    </div>
  );
}

function Range({ label, w, error, onChange, onRemove }: { label: string; w: Win; error: string; onChange: (w: Win) => void; onRemove: () => void }) {
  const id = useId();
  const bad = { "aria-invalid": error ? true : undefined, "aria-describedby": error ? id : undefined };
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-1 sm:gap-2">
        <Input type="time" className="w-0 max-w-[8.25rem] min-w-[6.5rem] flex-1 px-2 max-sm:[&::-webkit-calendar-picker-indicator]:hidden" aria-label={label + " from"} {...bad} value={toTime(w.startMin)} onChange={(e) => e.target.value && onChange({ ...w, startMin: toMin(e.target.value) })} />
        <span className="text-sm text-muted-foreground">to</span>
        <Input type="time" className="w-0 max-w-[8.25rem] min-w-[6.5rem] flex-1 px-2 max-sm:[&::-webkit-calendar-picker-indicator]:hidden" aria-label={label + " until"} {...bad} value={toTime(w.endMin)} onChange={(e) => e.target.value && onChange({ ...w, endMin: toMin(e.target.value, true) })} />
        <Button type="button" variant="ghost" size="icon" aria-label={"Remove these " + label + " hours"} onClick={onRemove}><X /></Button>
      </div>
      {error && <p id={id} className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

function Dates({ me }: { me: Profile }) {
  const [list, setList] = useState<Override[] | null>(null);
  const [editing, setEditing] = useState<Override | "new" | null>(null);
  const [outside, setOutside] = useState<{ date: string; bookings: Outside[] } | null>(null);
  const load = () => act<Override[]>("list_date_overrides").then(setList, (e) => toast.error(e.message));
  useEffect(() => { load(); }, []);

  const remove = async (o: Override) => {
    try {
      await act("remove_date_override", { date: o.date }); load();
      toast.success("Weekly hours apply again on " + longDate(o.date), {
        action: { label: "Undo", onClick: () => act("set_date_override", { date: o.date, windows: o.windows }).then(load, (e) => toast.error(e.message)) },
      });
    }
    catch (e: any) { toast.error(e.message); }
  };
  const t = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", hour12: me.time_format !== "24h" });
  const span = (w: Win) => toTime(w.startMin) + " to " + toTime(w.endMin);

  return (
    <Card className="gap-0 rounded-none border-x-0 border-b-0 bg-transparent p-0 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b py-5">
        <div className="grid gap-0.5">
          <h2 className="text-lg font-medium">Days off and special hours</h2>
          <p className="text-sm text-muted-foreground">Hours you set for a date replace your weekly hours on that day.</p>
        </div>
        <Button variant="outline" onClick={() => setEditing("new")}><CalendarPlus />Add a date</Button>
      </div>

      {outside && (
        <div role="alert" className="m-5 mb-0 grid gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
          <p className="flex gap-2 font-medium"><TriangleAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            {(outside.bookings.length === 1 ? "1 booking falls" : outside.bookings.length + " bookings fall") + " outside your hours on " + longDate(outside.date) + ". "
              + (outside.bookings.length === 1 ? "It was kept." : "They were kept.") + " Cancel in Bookings if you need to."}</p>
          <ul className="grid gap-1 pl-6 text-muted-foreground">
            {outside.bookings.map((b, i) => <li key={i}>{t.format(new Date(b.start_utc))} to {t.format(new Date(b.end_utc))}, {b.event_title} with {b.guest_name}</li>)}
          </ul>
        </div>
      )}

      {list === null ? <Skeleton className="m-5 h-16" /> : list.length ? (
        <ul className="divide-y">
          {list.map((o) => {
            const d = new Date(o.date + "T00:00:00Z");
            return (
              <li key={o.date} className="flex items-center gap-4 py-4">
                <div className="hidden w-24 shrink-0 sm:block"><DiaryDate date={d} utc /></div>
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <p className="font-medium">{longDate(o.date)}</p>
                  <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    {o.day_off ? "Day off" : o.windows.map(span).join(", ")}
                  </p>
                </div>
                <Button variant="ghost" size="icon" aria-label={"Edit " + longDate(o.date)} onClick={() => setEditing(o)}><Pencil /></Button>
                <Button variant="ghost" size="icon" aria-label={"Remove " + longDate(o.date)} onClick={() => remove(o)}><Trash2 /></Button>
              </li>
            );
          })}
        </ul>
      ) : <p className="py-5 text-sm text-muted-foreground">No dates set. Your weekly hours apply every day.</p>}

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          {editing !== null && (
            <DateForm o={editing === "new" ? null : editing} taken={(list ?? []).map((x) => x.date)}
              onSaved={(date, bookings) => { setEditing(null); setOutside(bookings.length ? { date, bookings } : null); load(); }} />
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

const isoOf = (d: Date) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");

function DateForm({ o, taken, onSaved }: { o: Override | null; taken: string[]; onSaved: (date: string, outside: Outside[]) => void }) {
  const [date, setDate] = useState<Date | undefined>(o ? new Date(o.date + "T12:00:00") : undefined);
  const [off, setOff] = useState(o ? o.day_off : true);
  const [wins, setWins] = useState<Win[]>(o && !o.day_off ? o.windows : [NINE_TO_FIVE]);
  const [saving, setSaving] = useState(false);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const errs = rangeErrors(wins);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!date) return toast.error("Pick a date");
    if (!off && !wins.length) return toast.error("Add hours, or choose day off");
    if (focusInvalid(e.currentTarget as HTMLFormElement)) return;
    setSaving(true);
    try {
      const res = await act<{ date: string; bookings_outside: Outside[] }>("set_date_override", { date: isoOf(date), windows: off ? [] : wins });
      toast.success(longDate(res.date) + " saved");
      onSaved(res.date, res.bookings_outside);
    } catch (err: any) { toast.error(err.message); }
    setSaving(false);
  };

  return (
    <form onSubmit={save} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{o ? longDate(o.date) : "Add a date"}</DialogTitle>
        <DialogDescription>{o ? "Change what happens on this date." : "Pick a date, then set a day off or different hours."}</DialogDescription>
      </DialogHeader>
      {!o && (
        <Calendar mode="single" selected={date} onSelect={setDate} className="mx-auto rounded-lg border"
          disabled={[{ before: today }, ...taken.map((d) => new Date(d + "T12:00:00"))]} />
      )}
      <RadioGroup value={off ? "off" : "hours"} onValueChange={(v) => setOff(v === "off")} aria-label="What happens on this date" className="grid-cols-2">
        {[["off", "Day off", "No bookings"], ["hours", "Different hours", "Replace weekly hours"]].map(([v, title, sub]) => (
          <label key={v} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent/50">
            <RadioGroupItem value={v} className="mt-0.5" />
            <span className="grid gap-0.5"><span className="text-sm font-medium">{title}</span><span className="text-xs text-muted-foreground">{sub}</span></span>
          </label>
        ))}
      </RadioGroup>
      {!off && (
        <div className="grid gap-2">
          {wins.map((w, i) => (
            <Range key={i} label="Date" w={w} error={errs[i]} onChange={(nw) => setWins(wins.map((x, j) => (j === i ? nw : x)))} onRemove={() => setWins(wins.filter((_, j) => j !== i))} />
          ))}
          <Button type="button" variant="ghost" size="sm" className="justify-self-start text-muted-foreground"
            onClick={() => setWins([...wins, wins.length ? { startMin: wins.at(-1)!.endMin, endMin: Math.min(wins.at(-1)!.endMin + 60, 1440) } : NINE_TO_FIVE])}>
            <Plus />Add hours
          </Button>
        </div>
      )}
      <DialogFooter>
        <Button type="submit" disabled={saving}>Save date</Button>
      </DialogFooter>
    </form>
  );
}
