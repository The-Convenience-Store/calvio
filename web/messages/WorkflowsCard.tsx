import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Mail, Pencil, Plus, Send, Trash2 } from "lucide-react";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { Checkbox } from "@/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Skeleton } from "@/ui/skeleton";
import { Switch } from "@/ui/switch";
import { Textarea } from "@/ui/textarea";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { act } from "../api";
import type { EventType } from "../format";

type Trigger = "before_start" | "after_end" | "no_show";
type Flow = { id: string; trigger: Trigger; offset_min: number; send_to: "guest" | "owner"; event_type_ids: string[] | null; subject: string; body: string; active: boolean; channel?: "email" | "text" };
type List = { emails: "on" | "off"; sent_today: number; daily_limit: number; workflows: Flow[] };
type Draft = Omit<Flow, "id" | "active"> & { id?: string };

const UNITS = { minutes: 1, hours: 60, days: 1440 };
type Unit = keyof typeof UNITS;
const unitOf = (m: number): Unit => (m && m % 1440 === 0 ? "days" : m && m % 60 === 0 ? "hours" : "minutes");
const span = (m: number) => { const u = unitOf(m), n = m / UNITS[u]; return `${n} ${n === 1 ? u.slice(0, -1) : u}`; };
const VARIABLES = [["guest_name", "Guest's name"], ["event", "Event type"], ["start", "Start"], ["end", "End"], ["timezone", "Timezone"], ["join_link", "How to join"], ["manage_link", "Link to move or cancel"], ["owner_name", "Your name"]] as const;

/** What a new email starts from, until the owner types their own words. */
const STARTERS: Record<Trigger, Record<Flow["send_to"], [string, string]>> = {
  before_start: {
    guest: ["{event} is coming up", "Hi {guest_name},\n\nWe're meeting on {start} ({timezone}).\n\nHere's how to join.\n{join_link}\n\nIf the time doesn't work any more, you can change it here.\n{manage_link}\n\n{owner_name}"],
    owner: ["{event} with {guest_name} is coming up", "You're meeting {guest_name} on {start}.\n\n{join_link}"],
  },
  after_end: {
    guest: ["Thank you for your time", "Hi {guest_name},\n\nThank you for meeting with me. Reply to this email if anything else comes to mind.\n\n{owner_name}"],
    owner: ["Follow up with {guest_name}", "Your meeting with {guest_name} is over. Write down what you agreed while it's fresh."],
  },
  no_show: {
    guest: ["Sorry we missed you", "Hi {guest_name},\n\nWe were due to meet on {start}, and I didn't see you there. Reply to this email and we'll find another time.\n\n{owner_name}"],
    owner: ["{guest_name} didn't come", "Check in with {guest_name} about {event}."],
  },
};
const starter = (trigger: Trigger, send_to: Flow["send_to"]) => { const [subject, body] = STARTERS[trigger][send_to]; return { subject, body }; };
const NEW: Draft = { trigger: "before_start", offset_min: 3 * 1440, send_to: "guest", event_type_ids: null, ...starter("before_start", "guest") };

const when = (f: Draft) => f.trigger === "no_show" ? "when you mark a no-show" : f.offset_min === 0 ? "as soon as it ends" : `${span(f.offset_min)} ${f.trigger === "before_start" ? "before the start" : "after the end"}`;

/** Emails the owner writes themselves, sent around a meeting. */
export function WorkflowsCard() {
  const [list, setList] = useState<List | null>(null);
  const [types, setTypes] = useState<EventType[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<Flow | null>(null);
  // Text reminders have their own card.
  const load = () => act<List>("list_workflows").then((l) => setList({ ...l, workflows: l.workflows.filter((f) => f.channel !== "text") }), (e) => toast.error(e.message));
  useEffect(() => { load(); act<EventType[]>("list_event_types").then(setTypes, () => {}); }, []);

  const about = (f: Flow) => {
    const names = f.event_type_ids?.map((id) => types.find((t) => t.id === id)?.title ?? "").filter(Boolean);
    return `Email ${f.send_to === "guest" ? "the guest" : "me"} ${when(f)}, ${names ? "only for " + (new Intl.ListFormat("en").format(names) || "deleted event types") : "all event types"}`;
  };
  const turn = async (f: Flow, active: boolean) => {
    try { await act("update_workflow", { id: f.id, active }); await load(); } catch (e: any) { toast.error(e.message); }
  };
  const remove = async () => {
    if (!removing) return;
    setRemoving(null);
    try { await act("remove_workflow", { id: removing.id }); toast.success("Email removed"); load(); } catch (e: any) { toast.error(e.message); }
  };
  const off = list?.emails === "off";

  return (
    <Card>
      <CardHeader>
        <CardTitle>Your own emails</CardTitle>
        <CardDescription>Remind guests, follow up after a meeting or nudge yourself, in your own words.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {off && <p className="text-sm">Email isn't set up on this server, so these emails can't be sent.</p>}
        {list && list.sent_today >= list.daily_limit && <p role="status" className="rounded-lg bg-accent px-4 py-3 text-sm text-accent-foreground">{list.daily_limit} of these went out in the last day, which is the most we send. The rest wait their turn.</p>}
        {list === null ? <Skeleton className="h-16 rounded-lg" /> : list.workflows.length > 0 && (
          <ul className="divide-y rounded-lg border">
            {list.workflows.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
                <Mail className="size-4 shrink-0 text-muted-foreground" />
                <div className="grid min-w-0 flex-1 basis-56 gap-0.5 wrap-anywhere">
                  <p className="text-sm font-medium">{about(f)}</p>
                  <p className="text-sm text-muted-foreground">{f.subject}</p>
                </div>
                <div className="flex items-center gap-1">
                  <Switch className="mr-2" checked={f.active} disabled={off && !f.active} onCheckedChange={(v) => turn(f, v)} aria-label={`Send "${f.subject}"`} />
                  <Button variant="ghost" size="icon" disabled={off} aria-label={`Edit "${f.subject}"`} onClick={() => setDraft(f)}><Pencil /></Button>
                  <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-destructive" aria-label={`Remove "${f.subject}"`} onClick={() => setRemoving(f)}><Trash2 /></Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Button variant="outline" className="justify-self-start" disabled={!list || off} onClick={() => setDraft(NEW)}><Plus />Write an email</Button>
      </CardContent>

      <Dialog open={draft !== null} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
          {draft && <Editor start={draft} types={types} onDone={() => { setDraft(null); load(); }} />}
        </DialogContent>
      </Dialog>

      <AlertDialog open={removing !== null} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this email?</AlertDialogTitle>
            <AlertDialogDescription>"{removing?.subject}" won't be sent any more. To pause it instead, turn it off.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={remove}>Remove email</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function Editor({ start, types, onDone }: { start: Draft; types: EventType[]; onDone: () => void }) {
  const [f, setF] = useState<Draft>(start);
  const [unit, setUnit] = useState<Unit>(unitOf(start.offset_min));
  const [amount, setAmount] = useState(String(start.offset_min / UNITS[unitOf(start.offset_min)]));
  const [busy, setBusy] = useState(false);
  const body = useRef<HTMLTextAreaElement>(null);
  const set = (more: Partial<Draft>) => setF((x) => {
    const next = { ...x, ...more }, was = starter(x.trigger, x.send_to);
    // Words the owner hasn't touched follow the choices above them.
    return x.subject === was.subject && x.body === was.body && (more.trigger || more.send_to) ? { ...next, ...starter(next.trigger, next.send_to) } : next;
  });
  const known = f.event_type_ids?.filter((id) => types.some((t) => t.id === id)) ?? null;

  const insert = (name: string) => {
    const el = body.current!, at = el.selectionStart, text = `{${name}}`;
    setF({ ...f, body: f.body.slice(0, at) + text + f.body.slice(el.selectionEnd) });
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(at + text.length, at + text.length); });
  };
  const run = async (what: () => Promise<void>) => {
    setBusy(true);
    try { await what(); } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      await act(f.id ? "update_workflow" : "add_workflow", { id: f.id, trigger: f.trigger, offset_min: f.trigger === "no_show" ? 0 : Math.round(Number(amount) * UNITS[unit]), send_to: f.send_to, event_type_ids: known, subject: f.subject, body: f.body });
      toast.success(f.id ? "Email saved" : "Email added");
      onDone();
    });
  };
  const test = () => run(async () => { const r = await act<{ sent_to: string }>("test_workflow", { subject: f.subject, body: f.body, send_to: f.send_to }); toast.success("Sent to " + r.sent_to); });

  return (
    <form onSubmit={save} className="grid min-w-0 gap-5">
      <DialogHeader>
        <DialogTitle>{f.id ? "Edit your email" : "Write an email"}</DialogTitle>
        <DialogDescription>It goes out for bookings whose moment comes after you save.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid content-start gap-2">
          <Label htmlFor="wf-who">Who gets it</Label>
          <Select value={f.send_to} onValueChange={(v) => set({ send_to: v as Flow["send_to"] })}>
            <SelectTrigger id="wf-who" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="guest">The guest</SelectItem><SelectItem value="owner">Me</SelectItem></SelectContent>
          </Select>
        </div>
        <div className="grid content-start gap-2">
          <Label htmlFor="wf-when">When</Label>
          <Select value={f.trigger} onValueChange={(v) => set({ trigger: v as Trigger })}>
            <SelectTrigger id="wf-when" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="before_start">Before the meeting starts</SelectItem><SelectItem value="after_end">After the meeting ends</SelectItem><SelectItem value="no_show">When I mark a no-show</SelectItem></SelectContent>
          </Select>
        </div>
      </div>
      {f.trigger !== "no_show" && (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">{f.trigger === "before_start" ? "How long before" : "How long after"}</legend>
          <div className="flex gap-2">
            <Input className="w-24" type="number" inputMode="numeric" required min={f.trigger === "before_start" && unit === "minutes" ? 5 : f.trigger === "before_start" ? 1 : 0} max={43_200 / UNITS[unit]} value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount" />
            <Select value={unit} onValueChange={(v) => setUnit(v as Unit)}>
              <SelectTrigger className="w-32" aria-label="Unit"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.keys(UNITS).map((u) => <SelectItem key={u} value={u} className="capitalize">{u}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </fieldset>
      )}
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Which event types</legend>
        <Label className="w-fit font-normal"><Checkbox checked={known === null} onCheckedChange={(v) => set({ event_type_ids: v === true ? null : [] })} />All of them</Label>
        {known && types.map((t) => (
          <Label key={t.id} className="ml-6 w-fit font-normal"><Checkbox checked={known.includes(t.id)} onCheckedChange={(v) => set({ event_type_ids: v === true ? [...known, t.id] : known.filter((x) => x !== t.id) })} />{t.title}</Label>
        ))}
      </fieldset>
      <div className="grid gap-2">
        <Label htmlFor="wf-subject">Subject</Label>
        <Input id="wf-subject" required maxLength={150} value={f.subject} onChange={(e) => set({ subject: e.target.value })} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="wf-body">Message</Label>
        <Textarea id="wf-body" ref={body} required maxLength={5000} rows={9} value={f.body} onChange={(e) => set({ body: e.target.value })} aria-describedby="wf-hint" />
        <p id="wf-hint" className="text-sm text-muted-foreground">Add a detail and we fill it in for each booking.</p>
        <div className="flex flex-wrap gap-1.5">
          {VARIABLES.filter(([v]) => v !== "manage_link" || f.send_to === "guest").map(([v, label]) => <Button key={v} type="button" variant="secondary" size="sm" className="font-normal" onClick={() => insert(v)}>{label}</Button>)}
        </div>
      </div>
      <DialogFooter className="sm:justify-between">
        <Button type="button" variant="outline" disabled={busy} onClick={test}><Send />Send me a test</Button>
        <Button type="submit" disabled={busy || known?.length === 0}>{f.id ? "Save email" : "Add email"}</Button>
      </DialogFooter>
    </form>
  );
}
