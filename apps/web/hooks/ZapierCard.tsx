import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy } from "lucide-react";
import { Button } from "@/ui/button";
import { Card } from "@/ui/card";
import { Input } from "@/ui/input";
import { Skeleton } from "@/ui/skeleton";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { act } from "../api";
import { copy } from "../ui/copy";
import { account } from "../account/Access";

type Status = { configured: boolean; connected: boolean; url: string | null; key: { id: string; last_used_at: number | null } | null; listening: Record<string, number> };
const SAID: Record<string, string> = { booked: "booked", rescheduled: "moved", cancelled: "cancelled" };

/** The key that lets the owner's Zaps hear about meetings, and nothing more. */
export function ZapierCard() {
  const [s, setS] = useState<Status | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const load = () => act<Status>("zapier_status").then(setS, (e) => toast.error(e.message));
  useEffect(() => { load(); }, []);
  if (!s) return <Skeleton className="h-24 rounded-xl" />;
  if (!s.configured && !s.connected) return null;

  const make = async () => {
    try { setKey((await account<{ token: string }>("create_zapier_key")).token); load(); } catch (e: any) { toast.error(e.message); }
  };
  const disconnect = async () => {
    try { await account("revoke_token", { id: s.key!.id }); setKey(null); toast.success("Zapier disconnected"); load(); } catch (e: any) { toast.error(e.message); }
  };
  const zaps = Object.values(s.listening).reduce((a, n) => a + n, 0), when = Object.keys(SAID).filter((e) => s.listening[e]).map((e) => SAID[e]);
  return (
    <Card className="flex-row flex-wrap items-center gap-4 p-5">
      <div className="grid min-w-60 flex-1 gap-0.5">
        <h2 className="flex items-center gap-2 font-medium">{s.connected && <span className="size-2 rounded-full bg-open-foreground" aria-hidden />}{!s.connected ? "Connect Zapier" : s.key?.last_used_at ? "Zapier connected" : "Zapier key made"}</h2>
        <p className="text-sm text-muted-foreground">
          {!s.connected ? "Send meetings to your sheets, chat and to-do list. Guests' names, emails and answers go to Zapier when a Zap is on."
            : zaps ? `${zaps === 1 ? "1 Zap is" : `${zaps} Zaps are`} listening for meetings that are ${new Intl.ListFormat("en", { type: "disjunction" }).format(when)}.`
            : s.key?.last_used_at ? "No Zap is on yet. Turn one on in Zapier." : "Paste the key into Zapier when it asks for it."}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {s.url && s.connected ? <Button variant="outline" asChild><a href={s.url} target="_blank" rel="noopener">Open Zapier</a></Button> : null}
        {s.connected ? <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setAsking(true)}>Disconnect</Button> : <Button onClick={make}>Make a Zapier key</Button>}
      </div>
      {key && (
        <div role="status" className="grid w-full gap-2 border-t pt-4">
          <p className="text-sm font-medium">Copy your Zapier key now. You won't see it again.</p>
          <div className="flex gap-2">
            <Input readOnly value={key} className="font-mono text-xs" aria-label="Zapier key" onFocus={(e) => e.target.select()} />
            <Button variant="outline" onClick={() => copy(key, "Key copied")}><Copy />Copy</Button>
          </div>
        </div>
      )}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect Zapier?</AlertDialogTitle>
            <AlertDialogDescription>Your Zaps stop hearing about meetings right away. What they already sent to other apps stays there.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay connected</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={disconnect}>Disconnect</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
