import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, MessageSquareText, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Switch } from "@/ui/switch";
import { Textarea } from "@/ui/textarea";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { act } from "../api";
import { copy } from "../ui/copy";

type Setup = { available: boolean; in_plan?: boolean; connected?: boolean; account?: string; sender?: string; countries?: string[]; monthly_cap?: number; sent_this_month?: number; replies_url?: string };
type Flow = { id: string; offset_min: number; body: string; active: boolean; channel: "email" | "text"; segments?: number };
type Draft = { id?: string; offset_min: number; body: string };

const MAX = 300;
const NEW: Draft = { offset_min: 60, body: "Hi {guest_name}, a reminder that {event} with {owner_name} is on {start}. Change it here {manage_link}" };
const UNITS = { minutes: 1, hours: 60, days: 1440 };
type Unit = keyof typeof UNITS;
const unitOf = (m: number): Unit => (m % 1440 === 0 ? "days" : m % 60 === 0 ? "hours" : "minutes");
const span = (m: number) => { const u = unitOf(m), n = m / UNITS[u]; return `${n} ${n === 1 ? u.slice(0, -1) : u}`; };
const messages = (n?: number) => (n === 1 ? "1 message" : `${n} messages`);

/** Text reminders through the owner's own Twilio account. Shown only where the server can keep the key safe. */
export function TextsCard() {
  const [s, setS] = useState<Setup | null>(null);
  const [flows, setFlows] = useState<Flow[]>([]);
  const [key, setKey] = useState({ account_sid: "", auth_token: "", sender: "" });
  const [where, setWhere] = useState({ countries: "", cap: "" });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [asking, setAsking] = useState<"disconnect" | Flow | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    try {
      const got = await act<Setup>("get_text_setup");
      setS(got);
      setWhere({ countries: (got.countries ?? []).join(", "), cap: String(got.monthly_cap ?? "") });
      if (got.connected) setFlows((await act<{ workflows: Flow[] }>("list_workflows")).workflows.filter((f) => f.channel === "text"));
    } catch (e: any) { toast.error(e.message); }
  };
  useEffect(() => { load(); }, []);
  if (!s?.available) return null;

  const run = async (what: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try { await what(); if (done) toast.success(done); await load(); } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const connect = (e: React.FormEvent) => { e.preventDefault(); run(async () => { await act("connect_twilio", key); setKey({ account_sid: "", auth_token: "", sender: "" }); }, "Twilio connected"); };
  const save = (e: React.FormEvent) => { e.preventDefault(); run(() => act("set_text_setup", { countries: where.countries.split(/[\s,]+/).filter(Boolean), monthly_cap: Number(where.cap) }), "Saved"); };
  const confirm = () => {
    const what = asking;
    setAsking(null);
    if (what === "disconnect") run(() => act("disconnect_twilio"), "Twilio disconnected");
    else if (what) run(() => act("remove_workflow", { id: what.id }), "Text reminder removed");
  };
  const none = s.connected && !s.countries?.length;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Text reminders</CardTitle>
        <CardDescription>A short text before the meeting, for guests who tick the box when they book. Sent through your own Twilio account, which bills you for each one.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-5">
        {!s.connected ? s.in_plan === false ? <p className="text-sm">Your plan doesn't include text reminders.</p> : (
          <form onSubmit={connect} className="grid gap-4">
            <div className="grid content-start gap-2"><Label htmlFor="tw-sid">Account SID</Label><Input id="tw-sid" required value={key.account_sid} onChange={(e) => setKey({ ...key, account_sid: e.target.value.trim() })} placeholder="AC" autoComplete="off" spellCheck={false} /></div>
            <div className="grid content-start gap-2"><Label htmlFor="tw-token">Auth Token</Label><Input id="tw-token" type="password" required value={key.auth_token} onChange={(e) => setKey({ ...key, auth_token: e.target.value.trim() })} autoComplete="off" /></div>
            <div className="grid content-start gap-2"><Label htmlFor="tw-from">Number texts come from</Label><Input id="tw-from" type="tel" required value={key.sender} onChange={(e) => setKey({ ...key, sender: e.target.value })} placeholder="+14155550123" autoComplete="off" aria-describedby="tw-from-hint" />
              <p id="tw-from-hint" className="text-sm text-muted-foreground">Your Twilio number, or a Messaging Service SID.</p></div>
            <Button type="submit" className="justify-self-start" disabled={busy}>Connect Twilio</Button>
          </form>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-4">
              <p className="min-w-60 flex-1 text-sm"><span className="mr-2 inline-block size-2 rounded-full bg-open-foreground" aria-hidden />Texts come from {s.sender}. {s.sent_this_month} of {s.monthly_cap} sent this month.</p>
              <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setAsking("disconnect")}>Disconnect</Button>
            </div>
            <form onSubmit={save} className="grid gap-4">
              <div className="grid content-start gap-2"><Label htmlFor="tx-where">Countries texts can go to</Label><Input id="tx-where" value={where.countries} onChange={(e) => setWhere({ ...where, countries: e.target.value })} placeholder="+1, +44" aria-describedby="tx-where-hint" />
                <p id="tx-where-hint" className="text-sm text-muted-foreground">{none ? "None yet, so guests aren't asked for a number. Add calling codes such as +1 or +44." : "Calling codes, with commas between. Some countries need your number registered with Twilio first."}</p></div>
              <div className="grid gap-2"><Label htmlFor="tx-cap">Most in a month</Label>
                <div className="flex gap-2"><Input id="tx-cap" className="w-32" type="number" inputMode="numeric" required min={0} max={10000} value={where.cap} onChange={(e) => setWhere({ ...where, cap: e.target.value })} /><Button type="submit" variant="outline" disabled={busy}>Save</Button></div></div>
            </form>
            <div className="grid gap-2">
              <Label htmlFor="tx-replies">Where Twilio sends replies</Label>
              <div className="flex gap-2">
                <Input id="tx-replies" readOnly value={s.replies_url} className="font-mono text-xs" onFocus={(e) => e.target.select()} aria-describedby="tx-replies-hint" />
                <Button variant="outline" size="icon" aria-label="Copy the address" onClick={() => copy(s.replies_url!, "Copied")}><Copy /></Button>
              </div>
              <p id="tx-replies-hint" className="text-sm text-muted-foreground">Paste it into your Twilio number under a message comes in, so a guest's STOP is heard here too.</p>
            </div>
            {flows.length > 0 && (
              <ul className="divide-y rounded-lg border">
                {flows.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
                    <MessageSquareText className="size-4 shrink-0 text-muted-foreground" />
                    <div className="grid min-w-0 flex-1 basis-56 gap-0.5 wrap-anywhere">
                      <p className="text-sm font-medium">Text the guest {span(f.offset_min)} before the start, sent as {messages(f.segments)}</p>
                      <p className="text-sm text-muted-foreground">{f.body}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Switch className="mr-2" checked={f.active} onCheckedChange={(v) => run(() => act("update_workflow", { id: f.id, active: v }))} aria-label="Send this text reminder" />
                      <Button variant="ghost" size="icon" aria-label="Edit this text reminder" onClick={() => setDraft(f)}><Pencil /></Button>
                      <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-destructive" aria-label="Remove this text reminder" onClick={() => setAsking(f)}><Trash2 /></Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <Button variant="outline" className="justify-self-start" onClick={() => setDraft(NEW)}><Plus />Add a text reminder</Button>
          </>
        )}
      </CardContent>

      <Dialog open={draft !== null} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
          {draft && <Editor start={draft} onDone={() => { setDraft(null); load(); }} />}
        </DialogContent>
      </Dialog>

      <AlertDialog open={asking !== null} onOpenChange={(o) => !o && setAsking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{asking === "disconnect" ? "Disconnect Twilio?" : "Remove this text reminder?"}</AlertDialogTitle>
            <AlertDialogDescription>{asking === "disconnect" ? "No more texts are sent, and guests are no longer asked for a number. Your emails aren't affected." : "It won't be sent any more. To pause it instead, turn it off."}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{asking === "disconnect" ? "Stay connected" : "Keep it"}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirm}>{asking === "disconnect" ? "Disconnect" : "Remove"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function Editor({ start, onDone }: { start: Draft; onDone: () => void }) {
  const [body, setBody] = useState(start.body);
  const [unit, setUnit] = useState<Unit>(unitOf(start.offset_min));
  const [amount, setAmount] = useState(String(start.offset_min / UNITS[unitOf(start.offset_min)]));
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const f = await act<Flow>(start.id ? "update_workflow" : "add_workflow", { id: start.id, channel: start.id ? undefined : "text", trigger: "before_start", offset_min: Math.round(Number(amount) * UNITS[unit]), body });
      toast.success(`Saved. A usual one is sent as ${messages(f.segments)}.`);
      onDone();
    } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  return (
    <form onSubmit={save} className="grid min-w-0 gap-5">
      <DialogHeader>
        <DialogTitle>{start.id ? "Edit your text reminder" : "Add a text reminder"}</DialogTitle>
        <DialogDescription>It goes to guests who ticked the box, between 8 in the morning and 9 at night where they are. One due at night goes the evening before.</DialogDescription>
      </DialogHeader>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">How long before the meeting</legend>
        <div className="flex gap-2">
          <Input className="w-24" type="number" inputMode="numeric" required min={unit === "minutes" ? 5 : 1} max={43_200 / UNITS[unit]} value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount" />
          <Select value={unit} onValueChange={(v) => setUnit(v as Unit)}>
            <SelectTrigger className="w-32" aria-label="Unit"><SelectValue /></SelectTrigger>
            <SelectContent>{Object.keys(UNITS).map((u) => <SelectItem key={u} value={u} className="capitalize">{u}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </fieldset>
      <div className="grid gap-2">
        <Label htmlFor="tx-body">Text</Label>
        <Textarea id="tx-body" required maxLength={MAX} rows={4} value={body} onChange={(e) => setBody(e.target.value.replace(/[\r\n]+/g, " "))} aria-describedby="tx-body-hint" />
        <p id="tx-body-hint" className="text-sm text-muted-foreground">{body.length} of {MAX} characters. Keep it short, since each 160 or so is charged as one message, and an emoji halves that. "Reply STOP to end texts." is added for you.</p>
      </div>
      <DialogFooter>
        <Button type="submit" disabled={busy}>{start.id ? "Save text" : "Add text reminder"}</Button>
      </DialogFooter>
    </form>
  );
}
