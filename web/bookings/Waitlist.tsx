import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import { act } from "../api";
import type { EventType } from "../format";

export type Waiting = { id: string; event_type_id: string; name: string; email: string; from: string; to: string; last_told_at: string | null };

/** Who is waiting for one event type, first in line first. */
export function WaitlistDialog({ et, list, onClose, onChange }: { et: EventType | null; list: Waiting[]; onClose: () => void; onChange: () => Promise<unknown> }) {
  /** Asked once more before someone is taken off. */
  const [sure, setSure] = useState<string | null>(null);
  const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" }), when = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const remove = async (w: Waiting) => {
    try { await act("remove_from_waitlist", { id: w.id, confirm: true }); toast.success(w.name + " is off the waitlist"); if (list.length === 1) onClose(); await onChange(); } catch (e: any) { toast.error(e.message); }
    setSure(null);
  };
  return (
    <Dialog open={et !== null} onOpenChange={(o) => { if (!o) { setSure(null); onClose(); } }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader><DialogTitle>Waiting for {et?.title}</DialogTitle><DialogDescription>They're told in this order when a time opens up on their days.</DialogDescription></DialogHeader>
        <ol className="divide-y border-y">
          {list.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="grid min-w-0 gap-0.5 wrap-anywhere">
                <p className="font-medium">{w.name}</p>
                <p className="text-sm text-muted-foreground">{w.email}</p>
                <p className="text-sm tabular-nums">{day.formatRange(new Date(w.from), new Date(w.to))}</p>
                {w.last_told_at && <p className="text-sm text-muted-foreground tabular-nums">Told about a time on {when.format(new Date(w.last_told_at))}</p>}
              </div>
              {sure === w.id
                ? <div className="flex gap-1"><Button size="sm" variant="destructive" autoFocus onClick={() => remove(w)}>Take them off</Button><Button size="sm" variant="ghost" onClick={() => setSure(null)}>Keep</Button></div>
                : <Button size="sm" variant="ghost" aria-label={"Remove " + w.name} onClick={() => setSure(w.id)}>Remove</Button>}
            </li>
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  );
}
