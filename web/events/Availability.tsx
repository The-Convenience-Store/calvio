import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Check, CalendarPlus, MoreHorizontal, Pencil, Plus, Trash2, TriangleAlert, X } from "lucide-react";
import { Button } from "@/ui/button";
import { Calendar } from "@/ui/calendar";
import { Card } from "@/ui/card";
import { Checkbox } from "@/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/ui/dropdown-menu";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { RadioGroup, RadioGroupItem } from "@/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Skeleton } from "@/ui/skeleton";
import { Switch } from "@/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/ui/tabs";
import { TimezonePicker } from "@/ui/TimezonePicker";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { act } from "../api";
import { DiaryDate } from "../ui/HeroArt";
import { Calendars } from "../calendar/Calendars";
import { dateRowLine, deleteHoursWords, longDate, toMin, toTime, usedByLine, type HoursSet, type Profile } from "../format";

type Win = { startMin: number; endMin: number };
type Override = { date: string; day_off: boolean; windows: Win[]; in_all_hours?: boolean; open_in?: string[] };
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

/** Puts the keyboard back where a set's dialog was opened from. */
const backTo = (name: "add" | "more") => (e: Event) => { e.preventDefault(); document.querySelector<HTMLElement>(`[data-return=${name}]`)?.focus(); };

/** The week as text, with empty days left out, to tell whether anything changed. */
const weekSnapshot = (week: Record<number, Win[]>) =>
  JSON.stringify(ORDER.map((d) => week[d] ?? []).map((ws) => ws.map((w) => [w.startMin, w.endMin])));

export function Availability({ me }: { me: Profile }) {
  const [sets, setSets] = useState<HoursSet[] | null>(null);
  const [active, setActive] = useState("first");
  const [tz, setTz] = useState<string | null>(null);
  const [savedTz, setSavedTz] = useState<string | null>(null);
  const [datesVersion, setDatesVersion] = useState(0);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<HoursSet | null>(null);
  const [deleting, setDeleting] = useState<HoursSet | null>(null);

  const loadSets = () => act<HoursSet[]>("list_hours").then((list) => {
    setSets(list);
    setDatesVersion((v) => v + 1);
    setActive((cur) => list.some((s) => s.id === cur) ? cur : (list[0]?.id ?? "first"));
  }, (e) => toast.error(e.message));
  useEffect(() => { loadSets(); }, []);

  const tzLoaded = (zone: string) => {
    setTz((cur) => cur ?? zone);
    setSavedTz((cur) => cur ?? zone);
  };
  const several = (sets?.length ?? 0) >= 2;
  const current = sets?.find((s) => s.id === active) ?? sets?.[0] ?? null;
  const datesChanged = () => setDatesVersion((v) => v + 1);

  return (
    <div className="grid grid-cols-1 gap-8">
      <Calendars />
      {!current ? <Skeleton className="h-96 rounded-xl" /> : (
        <>
          {several && (
            <div className="grid w-full gap-2 sm:w-64">
              {tz === null ? <Skeleton className="h-16" /> : <TimezonePicker id="tz" value={tz} onChange={setTz} hour12={me.time_format !== "24h"} />}
            </div>
          )}
          {/* One tree for one set or several, so adding or deleting a set keeps what's typed in the others. */}
          <Tabs value={current.id} onValueChange={setActive} className="min-w-0 gap-0">
            {several && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-b py-3">
                <TabsList className="max-w-full justify-start overflow-x-auto">
                  {sets!.map((s) => <TabsTrigger key={s.id} value={s.id} className="max-w-[70vw]"><span className="truncate">{s.name}</span></TabsTrigger>)}
                </TabsList>
                <div className="flex items-center gap-1">
                  <Button data-return="add" type="button" variant="ghost" size="sm" onClick={() => setAdding(true)}><Plus />Add</Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button data-return="more" variant="ghost" size="icon-sm" aria-label={"More for " + current.name}><MoreHorizontal /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setRenaming(current)}><Pencil />Rename</DropdownMenuItem>
                      {current.id !== "first" && <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(current)}><Trash2 />Delete</DropdownMenuItem>}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            )}
            {sets!.map((s) => (
              <TabsContent key={s.id} value={s.id} forceMount hidden={s.id !== current.id} {...(!several && { role: undefined, "aria-labelledby": undefined, tabIndex: -1 })}>
                <div className="grid grid-cols-1 gap-8">
                  <WeeklyHours me={me} hoursId={s.id} tz={tz} savedTz={savedTz} onTzChange={setTz} onTzLoaded={tzLoaded}
                    onTzSaved={setSavedTz} showTz={!several} usedBy={several ? s.event_types.map((et) => et.title) : []} />
                  <Dates me={me} hoursId={s.id} several={several} version={datesVersion} onChanged={datesChanged} />
                </div>
              </TabsContent>
            ))}
          </Tabs>
          {!several && (
            <div className="grid justify-items-start gap-1">
              <Button data-return="add" type="button" variant="ghost" className="h-auto min-h-9 whitespace-normal text-left" onClick={() => setAdding(true)}><Plus />Add another set of hours</Button>
              <p className="text-sm text-muted-foreground">For meetings that need different times, such as evenings.</p>
            </div>
          )}
        </>
      )}

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="sm:max-w-md" onCloseAutoFocus={backTo("add")}>
          {adding && (
            <AddHoursForm onCancel={() => setAdding(false)} onAdded={(h) => {
              setAdding(false);
              setSets((list) => [...(list ?? []), { id: h.id, name: h.name, event_types: [] }]);
              setActive(h.id);
            }} />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={renaming !== null} onOpenChange={(o) => !o && setRenaming(null)}>
        <DialogContent className="sm:max-w-md" onCloseAutoFocus={backTo("more")}>
          {renaming && (
            <RenameHoursForm set={renaming} onCancel={() => setRenaming(null)} onSaved={(h) => {
              setSets((list) => list?.map((s) => s.id === h.id ? { ...s, name: h.name } : s) ?? list);
              setRenaming(null);
            }} />
          )}
        </DialogContent>
      </Dialog>

      {deleting && (
        <DeleteHoursDialog set={deleting} sets={sets ?? []} onClose={() => setDeleting(null)}
          onDeleted={async () => { await loadSets(); setDeleting(null); }} />
      )}
    </div>
  );
}

function AddHoursForm({ onCancel, onAdded }: { onCancel: () => void; onAdded: (h: { id: string; name: string }) => void }) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const h = await act<{ id: string; name: string }>("add_hours", { name });
      onAdded(h);
    } catch (err: any) { toast.error(err.message); }
    setSaving(false);
  };
  return (
    <form onSubmit={add} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Another set of hours</DialogTitle>
        <DialogDescription>It starts as a copy of your hours, days off too. Then you change what's different.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="new_hours_name">Name</Label>
        <Input id="new_hours_name" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={saving}>Add set</Button>
      </DialogFooter>
    </form>
  );
}

function RenameHoursForm({ set, onCancel, onSaved }: { set: HoursSet; onCancel: () => void; onSaved: (h: { id: string; name: string }) => void }) {
  const [name, setName] = useState(set.name);
  const [saving, setSaving] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim() === set.name) return onCancel();
    setSaving(true);
    try {
      const h = await act<{ id: string; name: string }>("rename_hours", { id: set.id, name });
      onSaved(h);
    } catch (err: any) { toast.error(err.message); }
    setSaving(false);
  };
  return (
    <form onSubmit={save} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Rename</DialogTitle>
        <DialogDescription>Only you see this name.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="rename_hours_name">Name</Label>
        <Input id="rename_hours_name" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={saving}>Save name</Button>
      </DialogFooter>
    </form>
  );
}

function DeleteHoursDialog({ set, sets, onClose, onDeleted }: { set: HoursSet; sets: HoursSet[]; onClose: () => void; onDeleted: () => Promise<void> }) {
  const types = set.event_types.map((et) => et.title);
  const words = deleteHoursWords(types);
  const others = sets.filter((s) => s.id !== set.id);
  const [moveTo, setMoveTo] = useState(others[0]?.id ?? "");
  const [saving, setSaving] = useState(false);
  const remove = async () => {
    setSaving(true);
    try {
      const args: { id: string; move_to?: string } = { id: set.id };
      if (types.length) args.move_to = moveTo;
      await act("remove_hours", args);
      await onDeleted();
    } catch (err: any) { toast.error(err.message); }
    setSaving(false);
  };
  return (
    <AlertDialog open onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      {/* Down to one set, the menu is gone and the add button takes its place. */}
      <AlertDialogContent className="max-h-[90svh] grid-cols-1 overflow-y-auto" onCloseAutoFocus={(e) => backTo(document.querySelector("[data-return=more]") ? "more" : "add")(e)}>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {set.name}?</AlertDialogTitle>
          {words.sentence && <AlertDialogDescription>{words.sentence}</AlertDialogDescription>}
        </AlertDialogHeader>
        {!!types.length && (
          <div className="grid grid-cols-1 gap-2">
            <Label htmlFor="move_hours">{words.select}</Label>
            <Select value={moveTo} onValueChange={setMoveTo}>
              <SelectTrigger id="move_hours" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {others.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel className="h-auto min-h-9 whitespace-normal!">Keep {set.name}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" className="h-auto min-h-9 whitespace-normal!" disabled={saving || (!!types.length && !moveTo)} onClick={(e) => { e.preventDefault(); remove(); }}>{words.action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

type WeeklyProps = {
  me: Profile;
  hoursId: string;
  tz: string | null;
  savedTz: string | null;
  onTzChange: (tz: string) => void;
  onTzLoaded: (tz: string) => void;
  onTzSaved: (tz: string) => void;
  showTz: boolean;
  usedBy?: string[];
};

function WeeklyHours({ me, hoursId, tz, savedTz, onTzChange, onTzLoaded, onTzSaved, showTz, usedBy = [] }: WeeklyProps) {
  const [week, setWeek] = useState<Record<number, Win[]>>({});
  const [saving, setSaving] = useState(false);
  // What the server has, so Save only lights up when something changed.
  const [saved, setSaved] = useState("");
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    act<{ timezone: string; windows: (Win & { weekday: number })[] }>("get_availability", { hours_id: hoursId }).then(({ timezone, windows }) => {
      const w: Record<number, Win[]> = {};
      for (const x of windows) (w[x.weekday] ??= []).push({ startMin: x.startMin, endMin: x.endMin });
      setWeek(w); setSaved(weekSnapshot(w)); onTzLoaded(timezone); setLoaded(true);
    }, (e) => toast.error(e.message));
  }, [hoursId]);
  if (!loaded || tz === null || savedTz === null) return <Skeleton className="h-96 rounded-xl" />;

  const setDay = (d: number, wins: Win[]) => setWeek({ ...week, [d]: wins });
  const changed = weekSnapshot(week) !== saved || tz !== savedTz;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (focusInvalid(e.currentTarget as HTMLFormElement)) return;
    const windows = ORDER.flatMap((d) => (week[d] ?? []).map((w) => ({ weekday: d, ...w })));
    setSaving(true);
    try {
      await act("set_availability", { hours_id: hoursId, timezone: tz, windows });
      setSaved(weekSnapshot(week));
      onTzSaved(tz);
      toast.success("Hours saved");
    } catch (err: any) { toast.error(err.message); }
    setSaving(false);
  };

  return (
    <Card className="gap-0 rounded-none border-x-0 border-b-0 bg-transparent p-0 pt-3">
      <form onSubmit={save}>
        <div className="flex flex-wrap items-start justify-between gap-4 border-b py-5">
          <div className="grid gap-0.5">
            <h2 className="text-lg font-medium">Weekly hours</h2>
            <p className="text-sm text-muted-foreground">The hours you take meetings, each week.</p>
            {!!usedBy.length && <p className="text-sm text-muted-foreground">{usedByLine(usedBy)}</p>}
          </div>
          {showTz && (
            <div className="grid w-full gap-2 sm:w-64">
              <TimezonePicker id="tz" value={tz} onChange={onTzChange} hour12={me.time_format !== "24h"} />
            </div>
          )}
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

function Dates({ me, hoursId, several, version, onChanged }: {
  me: Profile; hoursId: string; several: boolean; version: number; onChanged: () => void;
}) {
  const [list, setList] = useState<Override[] | null>(null);
  const [editing, setEditing] = useState<Override | "new" | null>(null);
  const [outside, setOutside] = useState<{ date: string; bookings: Outside[] } | null>(null);
  const load = () => act<Override[]>("list_date_overrides", { hours_id: hoursId }).then(setList, (e) => toast.error(e.message));
  useEffect(() => { load(); }, [hoursId, version]);

  const remove = async (o: Override) => {
    try {
      await act("remove_date_override", { hours_id: hoursId, date: o.date }); onChanged();
      toast.success("Weekly hours apply again on " + longDate(o.date), {
        action: { label: "Undo", onClick: () => act("set_date_override", { hours_id: hoursId, date: o.date, windows: o.windows, all_hours: !!o.in_all_hours }).then(onChanged, (e) => toast.error(e.message)) },
      });
    }
    catch (e: any) { toast.error(e.message); }
  };
  const addAll = async (o: Override) => {
    try {
      const res = await act<{ date: string; bookings_outside: Outside[] }>("set_date_override", { hours_id: hoursId, date: o.date, windows: [], all_hours: true });
      onChanged();
      setOutside(res.bookings_outside?.length ? { date: o.date, bookings: res.bookings_outside } : null);
    } catch (e: any) { toast.error(e.message); }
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
            const hereOnly = several && o.day_off && !o.in_all_hours && !!o.open_in?.length;
            return (
              <li key={o.date} className="flex flex-wrap items-center gap-4 py-4">
                <div className="hidden w-24 shrink-0 sm:block"><DiaryDate date={d} utc /></div>
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <p className="font-medium">{longDate(o.date)}</p>
                  <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    {o.day_off ? (several ? dateRowLine(o) : "Day off") : o.windows.map(span).join(", ")}
                  </p>
                </div>
                {hereOnly && <Button variant="outline" size="sm" onClick={() => addAll(o)}>Add to all my hours</Button>}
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
            <DateForm o={editing === "new" ? null : editing} taken={(list ?? []).map((x) => x.date)} several={several} hoursId={hoursId}
              onSaved={(date, bookings) => { setEditing(null); setOutside(bookings.length ? { date, bookings } : null); onChanged(); }} />
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

const isoOf = (d: Date) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");

function DateForm({ o, taken, several, hoursId, onSaved }: {
  o: Override | null; taken: string[]; several: boolean; hoursId: string; onSaved: (date: string, outside: Outside[]) => void;
}) {
  const [date, setDate] = useState<Date | undefined>(o ? new Date(o.date + "T12:00:00") : undefined);
  const [off, setOff] = useState(o ? o.day_off : true);
  const [wins, setWins] = useState<Win[]>(o && !o.day_off ? o.windows : [NINE_TO_FIVE]);
  const [allHours, setAllHours] = useState(o ? !!o.in_all_hours : several);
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
      const res = await act<{ date: string; bookings_outside: Outside[] }>("set_date_override", {
        hours_id: hoursId, date: isoOf(date), windows: off ? [] : wins, all_hours: several && allHours,
      });
      toast.success(longDate(res.date) + " saved");
      onSaved(res.date, res.bookings_outside);
    } catch (err: any) { toast.error(err.message); }
    setSaving(false);
  };

  return (
    <form onSubmit={save} className="grid gap-5 @max-[12rem]:w-[100cqw] @max-[12rem]:grid-cols-1">
      <DialogHeader>
        <DialogTitle>{o ? longDate(o.date) : "Add a date"}</DialogTitle>
        <DialogDescription>{o ? "Change what happens on this date." : "Pick a date, then set a day off or different hours."}</DialogDescription>
      </DialogHeader>
      {!o && (
        <Calendar mode="single" selected={date} onSelect={setDate} className="mx-auto rounded-lg border"
          disabled={[{ before: today }, ...taken.map((d) => new Date(d + "T12:00:00"))]} />
      )}
      <RadioGroup value={off ? "off" : "hours"} onValueChange={(v) => setOff(v === "off")} aria-label="What happens on this date" className="grid-cols-2 @max-[12rem]:grid-cols-1">
        {[["off", "Day off", "No bookings"], ["hours", "Different hours", "Replace weekly hours"]].map(([v, title, sub]) => (
          <label key={v} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 @max-[12rem]:flex-col @max-[12rem]:gap-2 @max-[12rem]:p-2 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent/50">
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
      {several && (
        <label className="flex items-center gap-3 text-sm">
          <Checkbox checked={allHours} onCheckedChange={(on) => setAllHours(on === true)} />
          In all my hours
        </label>
      )}
      <DialogFooter>
        <Button type="submit" disabled={saving}>Save date</Button>
      </DialogFooter>
    </form>
  );
}
