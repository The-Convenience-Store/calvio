import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Download } from "lucide-react";
import { Button } from "@/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Skeleton } from "@/ui/skeleton";
import { act } from "../api";
import type { Profile } from "../format";
import { downloadCsv } from "../ui/download";

type Entry = { id: number; at: string; who: string; /** The AI token that did it. */ with_ai?: string; what: string; /** When the booking is. */ meeting?: string };
type Page = { entries: Entry[]; older?: number };

/** What everyone changed in a team, for its admins. */
export function TeamActivity({ team, me, onBack }: { team: { id: string; name: string; members: { id: string; name: string }[] }; me: Profile; onBack: () => void }) {
  const [who, setWho] = useState("all");
  const [got, setGot] = useState<Page | null>(null);
  const [saving, setSaving] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const wanted = useRef(who);
  const page = (before?: number) => act<Page>("list_team_log", { team_id: team.id, ...(who === "all" ? {} : { member_id: who }), ...(before ? { before } : {}) });
  const load = async (have: Page | null) => {
    try {
      const next = await page(have?.older);
      // Another person may have been picked while this was loading.
      if (wanted.current === who) setGot({ entries: [...(have?.entries ?? []), ...next.entries], older: next.older });
    } catch (e: any) { toast.error(e.message); }
  };
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => { wanted.current = who; setGot(null); load(null); }, [who]);
  const when = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: me.time_format !== "24h", timeZone: me.timezone });

  const download = async () => {
    setSaving(true);
    try {
      const all: Entry[] = [];
      for (let p = await page(); ; p = await page(p.older)) { all.push(...p.entries); if (!p.older) break; }
      downloadCsv("team-activity", [["When", "Who", "With AI", "What", "Meeting"], ...all.map((e) => [e.at, e.who, e.with_ai ?? "", e.what, e.meeting ?? ""])]);
    } catch (e: any) { toast.error(e.message); }
    setSaving(false);
  };

  return (
    <div className="grid gap-6">
      <div className="grid justify-items-start gap-2">
        <Button variant="ghost" size="sm" className="-ml-3 text-muted-foreground" onClick={onBack}><ArrowLeft />Back to your team</Button>
        <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold outline-none wrap-anywhere">Activity in {team.name}</h2>
        <p className="text-muted-foreground">Changes to the team, its event types and its bookings in the last year. What people do in their own accounts isn't here.</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Select value={who} onValueChange={setWho}>
          <SelectTrigger className="w-52" aria-label="Whose changes"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Everyone</SelectItem>{team.members.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}</SelectContent>
        </Select>
        <Button variant="outline" onClick={download} disabled={saving || !got?.entries.length}><Download />Download as CSV</Button>
      </div>
      {got === null ? <Skeleton className="h-64 rounded-xl" /> : got.entries.length ? <>
        <ul className="divide-y border-y">
          {got.entries.map((e) => (
            <li key={e.id} className="grid gap-0.5 py-3">
              <p className="wrap-anywhere">{e.what}{e.meeting && `, ${when.format(new Date(e.meeting))}`}</p>
              <p className="text-sm wrap-anywhere text-muted-foreground">{e.who}{e.with_ai && ` with ${e.with_ai}`}, <time dateTime={e.at}>{when.format(new Date(e.at))}</time></p>
            </li>
          ))}
        </ul>
        {got.older && <Button variant="outline" className="justify-self-center" onClick={() => load(got)}>Show older</Button>}
      </> : <p role="status" className="border-t pt-8 text-muted-foreground">No changes yet.</p>}
    </div>
  );
}
