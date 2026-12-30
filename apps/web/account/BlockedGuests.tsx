import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/ui/button";
import { Card } from "@/ui/card";
import { Input } from "@/ui/input";
import { act } from "../api";

type Blocked = { value: string; created_at: number };
const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long" });

/** Who can't book the owner. */
export function BlockedGuests() {
  const [list, setList] = useState<Blocked[] | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => act<Blocked[]>("list_blocked_guests").then(setList, (e) => toast.error(e.message));
  useEffect(() => { load(); }, []);
  const run = async (tool: string, args: Record<string, unknown>, done?: () => void) => {
    setBusy(true);
    try { await act(tool, args); done?.(); await load(); } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  return (
    <Card className="gap-4 p-5">
      <div className="grid gap-0.5">
        <h2 className="font-medium">Blocked guests</h2>
        <p className="text-sm text-muted-foreground">They can't book you, and they aren't told.</p>
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); run("block_guest", { value, confirm: true }, () => setValue("")); }}>
        <Input aria-label="Email or domain" placeholder="Email or domain" required maxLength={254} autoCapitalize="none" autoComplete="off" spellCheck={false} value={value} onChange={(e) => setValue(e.target.value)} />
        <Button type="submit" variant="outline" disabled={busy}>Block</Button>
      </form>
      {list && (list.length ? (
        <ul className="divide-y">
          {list.map((b) => (
            <li key={b.value} className="flex items-center gap-4 py-3 first:pt-0 last:pb-0">
              <div className="grid min-w-0 flex-1 text-sm">
                <span className="wrap-anywhere">{b.value}</span>
                <span className="text-muted-foreground">{b.value.includes("@") ? "Blocked " : "Everyone at this domain, blocked "}{day.format(b.created_at)}</span>
              </div>
              <Button variant="ghost" size="sm" disabled={busy} aria-label={"Unblock " + b.value} onClick={() => run("unblock_guest", { value: b.value, confirm: true })}>Unblock</Button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">Nobody is blocked.</p>)}
    </Card>
  );
}
