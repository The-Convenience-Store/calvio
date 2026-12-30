import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowUp, X } from "lucide-react";
import { Button } from "@/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { RadioGroup, RadioGroupItem } from "@/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { act } from "../api";
import type { Lock } from "../../server/shared/locks";
import { names, type EventType } from "../format";

/** A team's event type, with its shared link and who hosts it. */
export type TeamType = EventType & { /** Null for one given to each member, as every copy has its own. */ path: string | null; mode: "round_robin" | "collective" | "each"; /** What members can't change on their copy. */ locked?: Lock[]; hosts: Host[] };
export type Host = { id: string; name: string; /** Their own copy, for one given to each member. */ path?: string; /** What they still have to connect to host it. */ needs?: string[]; suspended?: true };
export type TeamEvents = { team_id: string; team: string; role: "admin" | "member" | "read_only"; path: string | null; /** Where the team's rules let it meet. Null means anywhere. */ places: string[] | null; event_types: TeamType[] };
export type Hosting = { mode: TeamType["mode"]; ids: string[] };

const MODES = {
  round_robin: ["Pick a free host", "Bookings are shared out evenly. The first person in your list goes first on a tie."],
  collective: ["Everyone must be free", "The first person in your list holds the meeting, and the others join it."],
  each: ["Each gets their own", "Everyone you pick gets it on their own page, with their own link and hours."],
} as const;
const MAX = { round_robin: 10, collective: 10, each: 50 };

/** Who hosts a team's event type, in order, and how a host is picked. */
export function HostPicker({ teamId, known, isNew, value, onChange }: { teamId: string; known: Host[]; isNew: boolean; value: Hosting; onChange: (h: Hosting) => void }) {
  const [people, setPeople] = useState(known);
  useEffect(() => {
    act<{ id: string; members: { id: string; name: string; role: string; you: boolean; suspended?: true }[] }[]>("list_teams").then((ts) => {
      const all = ts.find((t) => t.id === teamId)?.members.filter((m) => m.role !== "read_only" && (!m.suspended || value.ids.includes(m.id))) ?? [];
      setPeople(all);
      if (!value.ids.length) onChange({ ...value, ids: all.filter((m) => m.you).map((m) => m.id) });
    }, (e) => toast.error(e.message));
  }, []);
  const { ids } = value, each = value.mode === "each", modes = Object.entries(MODES).filter(([m]) => isNew || (m !== "each" && !each && ids.length > 1));
  const set = (next: string[]) => onChange({ ...value, ids: next });
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? "", rest = people.filter((p) => !ids.includes(p.id));
  const needs = (id: string) => { const h = known.find((x) => x.id === id); return h?.needs && names(h.needs); };
  return (
    <div className="grid gap-5">
      {modes.length > 0 && (
        <RadioGroup value={value.mode} onValueChange={(m) => onChange({ ...value, mode: m as Hosting["mode"] })} aria-label="How a host is picked" className="gap-3">
          {modes.map(([m, [label, hint]]) => (
            <label key={m} className="flex items-start gap-3"><RadioGroupItem value={m} className="mt-1" /><span className="grid gap-0.5"><span className="font-medium">{label}</span><span className="text-sm text-muted-foreground">{hint}</span></span></label>
          ))}
        </RadioGroup>
      )}
      <div className="grid gap-3">
        <Label id="hosts-label">{each ? "Who gets it" : "Who hosts"}</Label>
        {ids.length > 0 && (
          <ol aria-labelledby="hosts-label" className="divide-y border-y">
            {ids.map((id, i) => (
              <li key={id} className="flex min-h-12 items-center gap-1 py-1">
                <span className="mr-auto min-w-0 wrap-anywhere">{name(id)}{needs(id) && <span className="ml-2 text-sm text-muted-foreground">Needs {needs(id)}</span>}</span>
                {i > 0 && !each && <Button type="button" variant="ghost" size="icon" aria-label={`Move ${name(id)} up`} onClick={() => set([...ids.slice(0, i - 1), id, ids[i - 1], ...ids.slice(i + 1)])}><ArrowUp /></Button>}
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${name(id)}`} onClick={() => set(ids.filter((x) => x !== id))}><X /></Button>
              </li>
            ))}
          </ol>
        )}
        {rest.length > 0 && ids.length < MAX[value.mode] && (
          <Select value="" onValueChange={(id) => set([...ids, id])}>
            <SelectTrigger className="w-full" aria-label={each ? "Add someone" : "Add a host"}><SelectValue placeholder={each ? "Add someone" : "Add a host"} /></SelectTrigger>
            <SelectContent>{rest.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
          </Select>
        )}
        {each && rest.length > 1 && <Button type="button" variant="outline" className="justify-self-start" onClick={() => set([...ids, ...rest.map((p) => p.id)].slice(0, MAX.each))}>Add everyone</Button>}
      </div>
    </div>
  );
}

export function AddressForm({ team, onDone }: { team: TeamEvents; onDone: () => void }) {
  const [handle, setHandle] = useState(team.path!.slice(6));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    try { await act("set_team_address", { team_id: team.team_id, handle }); toast.success("Address saved"); onDone(); } catch (x: any) { setError(x.message); setBusy(false); }
  };
  return (
    <form onSubmit={save} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Change {team.team}'s address</DialogTitle>
        <DialogDescription>Links you've already shared stop working.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="team-address">Address</Label>
        <div className="flex rounded-md border shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring">
          <span className="flex shrink-0 items-center rounded-l-md border-r bg-muted px-3 text-sm text-muted-foreground">/team/</span>
          <Input id="team-address" required value={handle} onChange={(e) => setHandle(e.target.value)} aria-invalid={!!error} aria-describedby={error ? "address-error" : undefined} className="border-0 shadow-none focus-visible:ring-0" />
        </div>
        {error && <p id="address-error" role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
      <DialogFooter><Button type="submit" disabled={busy}>Save address</Button></DialogFooter>
    </form>
  );
}
