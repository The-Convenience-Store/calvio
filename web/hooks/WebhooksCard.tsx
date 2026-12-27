import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Check, ChevronDown, Copy, KeyRound, Plus, Trash2, Webhook, X } from "lucide-react";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { Checkbox } from "@/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/ui/collapsible";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { Skeleton } from "@/ui/skeleton";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import { act } from "../api";
import { copy } from "../ui/copy";

const EVENTS = ["booked", "requested", "declined", "rescheduled", "cancelled", "email_failed", "no_show", "form_submitted", "guest_deleted"] as const;
const LABEL: Record<string, string> = { booked: "Booked", requested: "Requested", declined: "Declined", rescheduled: "Moved", cancelled: "Cancelled", email_failed: "Email didn't arrive", no_show: "No-show", form_submitted: "Form filled in", guest_deleted: "Guest deleted" };
type Delivery = { id: string; event: string; status: "pending" | "sending" | "sent" | "failed"; attempts: number; response_code: number | null; error: string | null; created_at: number };
type Hook = { id: string; url: string; events: string[]; zapier?: boolean; recent: Delivery[] };
type Ask = { hook: Hook; what: "remove" | "roll" };

/** The owner's webhooks: their own addresses that hear when bookings change. */
export function WebhooksCard() {
  const [hooks, setHooks] = useState<Hook[] | null>(null);
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<string[]>([...EVENTS]);
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const load = () => act<Hook[]>("list_webhooks").then((all) => setHooks(all.filter((h) => !h.zapier)), (e) => toast.error(e.message));
  useEffect(() => { load(); }, []);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdding(true);
    try {
      const h = await act<{ secret: string }>("add_webhook", { url, events });
      setSecret(h.secret); setUrl(""); setEvents([...EVENTS]); load();
    } catch (err: any) { toast.error(err.message); }
    setAdding(false);
  };
  const confirm = async () => {
    if (!ask) return;
    try {
      if (ask.what === "remove") { await act("remove_webhook", { id: ask.hook.id }); toast.success("Webhook removed"); }
      else setSecret((await act<{ secret: string }>("roll_webhook_secret", { id: ask.hook.id })).secret);
      load();
    } catch (err: any) { toast.error(err.message); }
    setAsk(null);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Webhooks</CardTitle>
        <CardDescription>Tell your own tools when bookings change. Each call is signed, and failed calls are tried again.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {hooks === null ? <Skeleton className="h-16 rounded-lg" /> : hooks.map((h) => (
          <Collapsible key={h.id} className="group/h rounded-lg border">
            <div className="flex flex-wrap items-center gap-3 p-3">
              <Webhook className="size-4 shrink-0 text-muted-foreground" />
              <div className="grid min-w-0 flex-1 gap-1">
                <p className="truncate font-mono text-sm">{h.url}</p>
                <div className="flex flex-wrap gap-1">{h.events.map((e) => <Badge key={e} variant="secondary">{LABEL[e]}</Badge>)}</div>
              </div>
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="sm">Deliveries<ChevronDown className="transition-transform group-data-[state=open]/h:rotate-180" /></Button>
              </CollapsibleTrigger>
              <Button variant="ghost" size="sm" onClick={() => setAsk({ hook: h, what: "roll" })}><KeyRound />New secret</Button>
              <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setAsk({ hook: h, what: "remove" })}><Trash2 />Remove</Button>
            </div>
            <CollapsibleContent className="border-t">
              {h.recent.length ? h.recent.map((d) => (
                <div key={d.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                  {d.status === "sent" ? <Check className="size-4 text-open-foreground" /> : d.status === "failed" ? <X className="size-4 text-destructive" /> : <span className="size-4" />}
                  <span className="font-medium">{LABEL[d.event] ?? d.event}</span>
                  <span className="text-muted-foreground">{new Date(d.created_at).toLocaleString()}</span>
                  <span className="ml-auto text-muted-foreground">
                    {d.status === "sent" ? "Delivered" : d.status === "failed" ? "Gave up after " + d.attempts + " tries" : d.attempts ? "Trying again soon" : "Sending"}
                    {d.error && d.status !== "sent" ? ". " + d.error : ""}
                  </span>
                </div>
              )) : <p className="px-3 py-2 text-sm text-muted-foreground">Nothing sent yet.</p>}
            </CollapsibleContent>
          </Collapsible>
        ))}

        <form onSubmit={add} className="grid gap-3 rounded-lg border border-dashed p-3">
          <div className="grid gap-2">
            <Label htmlFor="hook-url">Address</Label>
            <Input id="hook-url" type="url" required placeholder="https://example.com/hooks/bookings" value={url} onChange={(e) => setUrl(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {EVENTS.map((e) => (
              <Label key={e} className="font-normal">
                <Checkbox checked={events.includes(e)} onCheckedChange={(v) => setEvents(v === true ? EVENTS.filter((x) => x === e || events.includes(x)) : events.filter((x) => x !== e))} />
                {LABEL[e]}
              </Label>
            ))}
          </div>
          <Button type="submit" variant="outline" className="justify-self-start" disabled={adding || !events.length}><Plus />Add webhook</Button>
        </form>
      </CardContent>

      <Dialog open={secret !== null} onOpenChange={(o) => !o && setSecret(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Your signing secret</DialogTitle>
            <DialogDescription>Copy it now. It won't be shown again. Your tool uses it to check each call came from here.</DialogDescription>
          </DialogHeader>
          <div className="flex gap-2">
            <Input readOnly value={secret ?? ""} className="font-mono" aria-label="Signing secret" />
            <Button variant="outline" onClick={() => copy(secret ?? "", "Secret copied")}><Copy />Copy</Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={ask !== null} onOpenChange={(o) => !o && setAsk(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ask?.what === "remove" ? "Remove this webhook?" : "Make a new secret?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {ask?.what === "remove" ? "It gets nothing more, and its delivery history goes too." : "The old secret stops working at once, so update your tool with the new one."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction variant={ask?.what === "remove" ? "destructive" : "default"} onClick={confirm}>{ask?.what === "remove" ? "Remove webhook" : "Make new secret"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
