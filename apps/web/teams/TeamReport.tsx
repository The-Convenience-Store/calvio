import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Download } from "lucide-react";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Skeleton } from "@/ui/skeleton";
import { act } from "../api";
import { LoadFailed } from "../ui/ErrorBoundary";
import { downloadCsv } from "../ui/download";

type Counts = { bookings: number; cancelled: number; no_shows: number };
type Report = { days: number; total: Counts; members: (Counts & { id: string; name: string; left?: true })[] };
const PERIODS = { 30: "Last 30 days", 90: "Last 90 days", 365: "Last 365 days" };

/** How many team bookings each person hosted, for the team's admins. */
export function TeamReport({ team, onBack }: { team: { id: string; name: string }; onBack: () => void }) {
  const [days, setDays] = useState("30");
  const [got, setGot] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const wanted = useRef(days);
  const load = () => {
    wanted.current = days; setGot(null); setFailed(false);
    // Another period may have been picked while this was loading.
    act<Report>("get_team_report", { team_id: team.id, days: Number(days) }).then((r) => { if (wanted.current === days) setGot(r); }, () => { if (wanted.current === days) setFailed(true); });
  };
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(load, [days]);
  const cells = (c: Counts) => [c.bookings, c.cancelled, c.no_shows];
  return (
    <div className="grid gap-6">
      <div className="grid justify-items-start gap-2">
        <Button variant="ghost" size="sm" className="-ml-3 text-muted-foreground" onClick={onBack}><ArrowLeft />Back to your team</Button>
        <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold outline-none wrap-anywhere">Bookings in {team.name}</h2>
        <p className="max-w-[70ch] text-muted-foreground">Who hosted meetings booked through the team's shared links. Bookings on people's own pages aren't counted.</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Select value={days} onValueChange={setDays}>
          <SelectTrigger className="w-44" aria-label="Period"><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(PERIODS).map(([k, n]) => <SelectItem key={k} value={k}>{n}</SelectItem>)}</SelectContent>
        </Select>
        <Button variant="outline" disabled={!got?.total.bookings} onClick={() => got && downloadCsv("team-bookings", [["Name", "Bookings", "Cancelled", "No-shows"], ...got.members.map((m) => [m.name, ...cells(m).map(String)])])}><Download />Download as CSV</Button>
      </div>
      {failed ? <LoadFailed onRetry={load} label="Try again" /> : got === null ? <Skeleton className="h-64 rounded-xl" /> : got.total.bookings ? (
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground"><tr><th scope="col" className="py-2 font-normal">Name</th>{["Bookings", "Cancelled", "No-shows"].map((h) => <th key={h} scope="col" className="py-2 pl-4 text-right font-normal">{h}</th>)}</tr></thead>
          <tbody className="divide-y">
            {got.members.map((m) => (
              <tr key={m.id}>
                <th scope="row" className="py-3 text-left font-medium wrap-anywhere">{m.name}{m.left && <Badge variant="secondary" className="ml-2">Left</Badge>}</th>
                {cells(m).map((n, i) => <td key={i} className="py-3 pl-4 text-right tabular-nums">{n}</td>)}
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t"><tr><th scope="row" className="py-3 text-left font-semibold">Whole team</th>{cells(got.total).map((n, i) => <td key={i} className="py-3 pl-4 text-right font-semibold tabular-nums">{n}</td>)}</tr></tfoot>
        </table>
      ) : <p role="status" className="border-t pt-8 text-muted-foreground">No team bookings in this time.</p>}
      {!!got?.total.bookings && <p className="max-w-[70ch] text-sm text-muted-foreground">Bookings include cancelled ones. A meeting that several people host counts for each of them, and once for the whole team.</p>}
    </div>
  );
}
