import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { Switch } from "@/ui/switch";
import { act } from "../api";
import { PLACES } from "../format";

export type Rules = { places: string[] | null; keep_days: number | null };
const { none: _, ...ALL } = PLACES;
const many = (n: number) => `${n} ${n === 1 ? "booking" : "bookings"}`;

/** Where a team's event types can meet, and how long guests' details stay. */
export function TeamRules({ team, onDone, onSaved }: { team: { id: string; name: string; rules: Rules }; onDone: () => void; onSaved: () => void }) {
  const was = team.rules;
  const [limited, setLimited] = useState(was.places !== null);
  const [places, setPlaces] = useState<string[]>(was.places ?? []);
  const [deletes, setDeletes] = useState(was.keep_days !== null);
  const [days, setDays] = useState(String(was.keep_days ?? 365));
  /** Set when saving would delete details, until the days are typed again. */
  const [losing, setLosing] = useState<number | null>(null);
  const [again, setAgain] = useState("");
  const [elsewhere, setElsewhere] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (limited && !places.length) return setError("Choose at least one meeting place.");
    setBusy(true); setError("");
    try {
      const next = { places: limited ? places : null, keep_days: deletes ? Number(days) : null };
      const r = await act("set_team_rules", { team_id: team.id, ...(String(next.places) !== String(was.places) && { places: next.places }), ...(next.keep_days !== was.keep_days && { keep_days: next.keep_days }), ...(losing !== null && { keep_days_again: Number(again) }) });
      if (r.bookings_losing_details_now !== undefined) setLosing(r.bookings_losing_details_now);
      else { onSaved(); if (r.still_elsewhere) setElsewhere(r.still_elsewhere); else { toast.success("Rules saved"); onDone(); } }
    } catch (x: any) { setError(x.message); }
    setBusy(false);
  };
  const problem = error && <p role="alert" className="text-sm text-destructive">{error}</p>;

  if (elsewhere) return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Rules saved</DialogTitle>
        <DialogDescription>These still meet somewhere else. They keep working until you or the member changes the place.</DialogDescription>
      </DialogHeader>
      <ul className="max-h-60 divide-y overflow-y-auto border-y">{elsewhere.map((n, i) => <li key={i} className="py-2 wrap-anywhere">{n}</li>)}</ul>
      <DialogFooter><Button onClick={onDone}>Done</Button></DialogFooter>
    </div>
  );
  if (losing !== null) return (
    <form onSubmit={save} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Delete guest details after {days} days?</DialogTitle>
        <DialogDescription>{losing ? `${many(losing)} ${losing === 1 ? "is" : "are"} older than that and will lose guest details in the next few minutes. ` : "No booking is that old yet. "}Names, emails, answers, and private notes go for good, for every host. Nobody can bring them back.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="days-again">Type the number of days again</Label>
        <Input id="days-again" type="number" inputMode="numeric" autoFocus required value={again} onChange={(e) => setAgain(e.target.value)} className="w-32" />
      </div>
      {problem}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => { setLosing(null); setAgain(""); setError(""); }}>Go back</Button>
        <Button type="submit" variant="destructive" disabled={busy || Number(again) !== Number(days)}>Delete after {days} days</Button>
      </DialogFooter>
    </form>
  );
  return (
    <form onSubmit={save} className="grid gap-6">
      <DialogHeader>
        <DialogTitle>Rules for {team.name}</DialogTitle>
        <DialogDescription>These cover the team's own event types and bookings. What people do on their own stays up to them.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        <div className="flex items-start justify-between gap-4">
          <div className="grid gap-1">
            <Label htmlFor="limit-places">Only meet in places you choose</Label>
            <p className="text-sm text-muted-foreground">For shared links and event types you give to members.</p>
          </div>
          <Switch id="limit-places" checked={limited} onCheckedChange={setLimited} />
        </div>
        {limited && (
          <div role="group" aria-label="Allowed meeting places" className="grid grid-cols-2 gap-3">
            {Object.entries(ALL).map(([k, n]) => <label key={k} className="flex items-center gap-3 text-sm"><Checkbox checked={places.includes(k)} onCheckedChange={(on) => setPlaces(on ? [...places, k] : places.filter((x) => x !== k))} />{n}</label>)}
          </div>
        )}
      </div>
      <div className="grid gap-4 border-t pt-6">
        <div className="flex items-start justify-between gap-4">
          <div className="grid gap-1">
            <Label htmlFor="limit-days">Delete old guest details</Label>
            <p className="text-sm text-muted-foreground">Only for meetings booked through shared links. The booking stays, without the guest.</p>
          </div>
          <Switch id="limit-days" checked={deletes} onCheckedChange={setDeletes} />
        </div>
        {deletes && (
          <div className="grid gap-2">
            <Label htmlFor="keep-days">Days after the meeting</Label>
            <Input id="keep-days" type="number" inputMode="numeric" min={30} max={3650} required value={days} onChange={(e) => setDays(e.target.value)} className="w-32" aria-describedby="keep-help" />
            <p id="keep-help" className="text-sm text-muted-foreground">30 or more. Copies in hosts' calendars and inboxes stay.</p>
          </div>
        )}
      </div>
      {problem}
      <DialogFooter><Button type="submit" disabled={busy}>Save rules</Button></DialogFooter>
    </form>
  );
}
