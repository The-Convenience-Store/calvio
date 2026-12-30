import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy } from "lucide-react";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card } from "@/ui/card";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { act } from "../api";
import { copy } from "../ui/copy";
import { setGuestSite } from "../format";

type Domain = { hostname: string; status: "waiting" | "live" | "failed"; url: string; problem?: string; records: { type: string; name: string; value: string }[] };
type Status = { available: boolean; in_plan?: boolean; domain?: Domain | null };
const SAID = { waiting: "Waiting for your records", live: "Live", failed: "Not working" };

/** The owner's own web address for their booking pages. Shown only where the server is set up for it. */
export function OwnAddressCard() {
  const [s, setS] = useState<Status | null>(null);
  const [host, setHost] = useState("");
  const [busy, setBusy] = useState(false);
  // What the dialog asks stays put while it closes, so its words don't change on the way out.
  const [asking, setAsking] = useState<"add" | "remove">("add");
  const [open, setOpen] = useState(false);
  const ask = (what: "add" | "remove") => { setAsking(what); setOpen(true); };
  const load = () => act<Status>("get_custom_domain").then((got) => { setGuestSite(got.domain); setS(got); }, (e) => toast.error(e.message));
  useEffect(() => { load(); }, []);
  if (!s?.available) return null;
  const d = s.domain;

  const run = async (tool: string, args: Record<string, unknown>, done?: string) => {
    setBusy(true);
    try { await act(tool, args); if (done) toast.success(done); setOpen(false); await load(); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <Card className="gap-4 p-5">
      <div className="flex flex-wrap items-center gap-4">
        <div className="grid min-w-60 flex-1 gap-0.5">
          <h2 className="flex flex-wrap items-center gap-2 font-medium">Your own web address{d && <Badge variant="secondary">{SAID[d.status]}</Badge>}</h2>
          <p className="text-sm text-muted-foreground">
            {d?.status === "live" ? `Guests book at ${d.hostname}, and new links and emails use it.`
              : d ? (d.problem ?? "Add the two records below where your web address is managed.")
              : s.in_plan === false ? "Your plan doesn't include this. See plans above to add it."
              : "Put your booking pages at an address such as book.yourname.com. Your dashboard stays here."}
          </p>
        </div>
        {d && (
          <div className="flex flex-wrap gap-2">
            {d.status !== "live" && <Button variant="outline" disabled={busy} onClick={() => run("set_custom_domain", { hostname: d.hostname })}>Check now</Button>}
            <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => ask("remove")}>Remove</Button>
          </div>
        )}
      </div>
      {!d && s.in_plan !== false && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); ask("add"); }}>
          <div className="grid min-w-60 flex-1 gap-2">
            <Label htmlFor="own_host">Web address</Label>
            <Input id="own_host" value={host} onChange={(e) => setHost(e.target.value.trim().toLowerCase())} placeholder="book.yourname.com" autoCapitalize="none" spellCheck={false} required />
          </div>
          <Button type="submit" disabled={!host}>Add address</Button>
        </form>
      )}
      {d && d.status !== "live" && (
        <ul className="grid gap-3 border-t pt-4">
          {d.records.map((r) => (
            <li key={r.type} className="grid gap-2">
              <span className="text-sm font-medium">{r.type} record</span>
              <div className="grid gap-2 sm:grid-cols-2">
                {(["name", "value"] as const).map((k) => (
                  <div key={k} className="grid gap-1">
                    <Label htmlFor={`own_${r.type}_${k}`} className="text-xs text-muted-foreground">{k === "name" ? "Name" : "Value"}</Label>
                    <div className="flex gap-2">
                      <Input id={`own_${r.type}_${k}`} readOnly value={r[k]} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
                      <Button variant="outline" size="icon" aria-label={`Copy the ${r.type} record ${k}`} onClick={() => copy(r[k], "Copied")}><Copy /></Button>
                    </div>
                  </div>
                ))}
              </div>
            </li>
          ))}
          <li className="text-sm text-muted-foreground">It goes live by itself once both are seen, often within an hour. After 7 days without them it's removed.</li>
        </ul>
      )}
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{asking === "remove" ? `Remove ${d?.hostname}?` : `Use ${host}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {asking === "remove"
                ? (d?.status === "live" ? "Your pages stop opening there, and links you sent with that address stop working. Links on this app's address keep working." : "Nothing was live yet, so no link changes.")
                : "You'll add two records where your web address is managed. Once they're seen, guests book there and new links use it. Links you already sent keep working."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{asking === "remove" ? "Keep it" : "Not now"}</AlertDialogCancel>
            {asking === "remove"
              ? <AlertDialogAction variant="destructive" disabled={busy} onClick={(e) => { e.preventDefault(); run("remove_custom_domain", { confirm: true }, "Address removed"); }}>Remove</AlertDialogAction>
              : <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); run("set_custom_domain", { hostname: host, confirm: true }); }}>Show my records</AlertDialogAction>}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
