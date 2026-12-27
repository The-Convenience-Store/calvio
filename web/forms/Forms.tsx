import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Code, Copy, Download, ExternalLink, Eye, EyeOff, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card } from "@/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Sheet, SheetContent } from "@/ui/sheet";
import { Skeleton } from "@/ui/skeleton";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { cn } from "@/ui/utils";
import { act } from "../api";
import type { EventType, Profile } from "../format";
import { EmptyState } from "../ui/HeroArt";
import { copy, linkShared } from "../ui/copy";
import { csv } from "../ui/csv";
import { EmbedDialog } from "../events/EmbedDialog";
import { FormEditor, type RoutingForm } from "./FormEditor";
import { SeePlans, usePlan } from "../account/PlanCard";

/** Forms that ask a few questions, then send each visitor to the right event type. */
export function Forms({ me }: { me: Profile }) {
  const [list, setList] = useState<RoutingForm[] | null>(null);
  const [events, setEvents] = useState<EventType[]>([]);
  const [editing, setEditing] = useState<RoutingForm | "new" | null>(null);
  const [reading, setReading] = useState<RoutingForm | null>(null);
  const [deleting, setDeleting] = useState<RoutingForm | null>(null);
  const [embedding, setEmbedding] = useState<RoutingForm | null>(null);
  const dirty = useRef(false);
  const [discarding, setDiscarding] = useState(false);
  const back = useRef<HTMLElement | null>(null);
  const load = () => act<RoutingForm[]>("list_forms").then(setList, (e) => toast.error(e.message));
  useEffect(() => { load(); act<EventType[]>("list_event_types").then(setEvents, () => {}); }, []);
  const shut = () => { dirty.current = false; setEditing(null); };
  const close = () => {
    if (!dirty.current) return shut();
    back.current = document.activeElement as HTMLElement | null;
    setDiscarding(true);
  };

  const { r: plan, leave } = usePlan(load);
  const limit = plan?.meters?.find((m) => m.meter === "routing_forms")?.limit ?? null;
  const full = limit !== null && list !== null && list.filter((f) => f.active).length >= limit;
  const [asked, setAsked] = useState(false);
  const add = () => (full ? setAsked(true) : setEditing("new"));

  const turn = async (f: RoutingForm) => {
    try { await act("update_form", { id: f.id, active: !f.active }); toast.success(f.active ? "Form closed" : "Form open"); load(); } catch (e: any) { toast.error(e.message); }
  };
  const remove = async () => {
    if (!deleting) return;
    try { await act("delete_form", { id: deleting.id }); toast.success("Form deleted"); load(); } catch (e: any) { toast.error(e.message); }
    setDeleting(null);
  };

  if (reading) return <Responses form={reading} events={events} me={me} onBack={() => setReading(null)} />;
  return (
    <div className="grid gap-8">
      <div role="status" className="empty:hidden">
        {asked && full && (
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-xl bg-accent px-5 py-4 text-accent-foreground">
            <p>{limit ? `Your plan allows ${limit} open ${limit === 1 ? "form" : "forms"}. Close one to add another${plan?.upgrade_url ? ", or upgrade" : ""}.` : "Your plan doesn't include forms."}</p>
            <SeePlans url={plan?.upgrade_url} onLeave={leave} size="sm" />
          </div>
        )}
      </div>
      {list === null ? <Skeleton className="h-96 rounded-xl" /> : list.length ? (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-muted-foreground">Ask first, then send people to the right meeting</p>
            <Button onClick={add}><Plus />New form</Button>
          </div>
          <ul className="divide-y border-y">
            {list.map((f) => (
              <li key={f.id} className={cn("grid gap-x-8 gap-y-2 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-center", !f.active && "text-muted-foreground")}>
                <div className="grid min-w-0 content-start gap-1">
                  <h2 className="flex flex-wrap items-center gap-2 font-semibold wrap-anywhere">{f.title}{!f.active && <Badge variant="secondary">Closed</Badge>}</h2>
                  <a href={f.url} target="_blank" rel="noreferrer" className="w-fit text-sm wrap-anywhere text-muted-foreground hover:text-foreground hover:underline">{f.url.replace(/^https?:\/\//, "")}</a>
                  {!!f.deleted_event_types && <p className="text-sm text-destructive">It leads to an event type you deleted. Edit it to pick another.</p>}
                </div>
                <p className="text-sm"><span className="font-medium">{f.this_month.responses === 1 ? "1 answer" : f.this_month.responses + " answers"} this month</span>
                  {!!f.this_month.responses && <span className="block text-muted-foreground">{f.this_month.booked} booked, {Math.round((100 * f.this_month.booked) / f.this_month.responses)}%</span>}</p>
                <div className="flex items-center gap-1">
                  <Button size="sm" variant="outline" className="text-foreground" onClick={() => copy(f.url, "Link copied").then((ok) => { if (ok) linkShared(); })} aria-label={"Copy link to " + f.title}><Copy />Copy link</Button>
                  <Button variant="ghost" size="sm" onClick={() => setReading(f)} aria-label={"Answers to " + f.title}>Answers</Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={"More for " + f.title}><MoreHorizontal /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setEditing(f)}><Pencil />Edit</DropdownMenuItem>
                      <DropdownMenuItem asChild><a href={f.url} target="_blank" rel="noreferrer"><ExternalLink />Open form</a></DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setEmbedding(f)}><Code />Add to your site</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => turn(f)}>{f.active ? <><EyeOff />Close form</> : <><Eye />Open to visitors</>}</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(f)}><Trash2 />Delete</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <EmptyState title="Send people to the right meeting" text="Ask a few questions first. Each visitor then goes to the event type, page or message that suits them.">
          <Button onClick={add}><Plus />New form</Button>
        </EmptyState>
      )}

      <Sheet open={editing !== null} onOpenChange={(o) => !o && close()}>
        <SheetContent className="w-full gap-0 sm:max-w-xl">
          {editing !== null && <FormEditor key={editing === "new" ? "new" : editing.id} form={editing === "new" ? null : editing} events={events} me={me} dirty={dirty} onCancel={close} onDone={() => { shut(); load(); }} />}
        </SheetContent>
      </Sheet>
      {embedding && <EmbedDialog path={new URL(embedding.url).pathname} what={embedding.title} color={me.brand_color} open onOpenChange={(o) => !o && setEmbedding(null)} />}

      <AlertDialog open={discarding} onOpenChange={setDiscarding}>
        {/* No trigger button to return to, so put focus back where the owner was typing. */}
        <AlertDialogContent onCloseAutoFocus={(e) => { if (dirty.current && back.current?.isConnected) { e.preventDefault(); back.current.focus(); } }}>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard changes?</AlertDialogTitle>
            <AlertDialogDescription>You have changes that aren't saved. They will be lost.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={shut} variant="destructive">Discard changes</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.title}?</AlertDialogTitle>
            <AlertDialogDescription>Its link stops working and every answer sent to it is deleted. Bookings made from it stay. This can't be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={remove} variant="destructive">Delete form</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

type Response = { id: string; answers: { question: string; answer: string }[]; outcome: "event" | "url" | "message" | "disqualified"; target: string | null; booking_id: string | null; created_at: number };
const SHOW = { all: "Everyone", booked: "Booked", not_booked: "Didn't book", disqualified: "Not a fit" };
const PAGE = 50;

function Responses({ form, events, me, onBack }: { form: RoutingForm; events: EventType[]; me: Profile; onBack: () => void }) {
  const [show, setShow] = useState<keyof typeof SHOW>("all");
  const [list, setList] = useState<Response[] | null>(null);
  const [more, setMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const wanted = useRef(show);
  const page = (offset: number) => act<Response[]>("list_form_responses", { form_id: form.id, offset, ...(show === "all" ? {} : { show }) });
  const load = async (have: Response[] | null) => {
    try {
      const got = await page(have?.length ?? 0);
      // The owner may have picked another filter while this was loading.
      if (wanted.current !== show) return;
      setList([...(have ?? []), ...got]); setMore(got.length === PAGE);
    } catch (e: any) { toast.error(e.message); }
  };
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => { wanted.current = show; setList(null); load(null); }, [show]);

  const when = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: me.time_format !== "24h" });
  const went = (r: Response) => r.outcome === "event" ? "Sent to " + (events.find((e) => e.id === r.target)?.title ?? "an event type you deleted") : r.outcome === "url" ? "Sent to " + r.target : "Shown your message";
  const said = (r: Response) => r.booking_id ? "Booked" : r.outcome === "disqualified" ? "Not a fit" : "Didn't book";

  const download = async () => {
    setSaving(true);
    try {
      const all: Response[] = [];
      for (let got = await page(0); ; got = await page(all.length)) { all.push(...got); if (got.length < PAGE) break; }
      const asked = [...new Set([...form.fields.map((f) => f.label), ...all.flatMap((r) => r.answers.map((a) => a.question))])];
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv([["Sent", ...asked, "Result", "Next step"], ...all.map((r) => [new Date(r.created_at).toISOString(), ...asked.map((q) => r.answers.find((x) => x.question === q)?.answer ?? ""), said(r), went(r)])])], { type: "text/csv" }));
      a.download = `${form.slug}-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e: any) { toast.error(e.message); }
    setSaving(false);
  };

  return (
    <div className="grid gap-6">
      <div className="grid justify-items-start gap-2">
        <Button variant="ghost" size="sm" className="-ml-3 text-muted-foreground" onClick={onBack}><ArrowLeft />All forms</Button>
        <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold outline-none wrap-anywhere">Answers to {form.title}</h2>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Select value={show} onValueChange={(v) => setShow(v as keyof typeof SHOW)}>
          <SelectTrigger className="w-44" aria-label="Show"><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(SHOW).map(([k, t]) => <SelectItem key={k} value={k}>{t}</SelectItem>)}</SelectContent>
        </Select>
        <Button variant="outline" onClick={download} disabled={saving || !list?.length}><Download />Download as CSV</Button>
      </div>
      {list === null ? <Skeleton className="h-64 rounded-xl" /> : list.length ? <>
        <Card className="gap-0 divide-y p-0">
          {list.map((r) => (
            <div key={r.id} className="grid gap-3 p-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="tabular-nums">{when.format(r.created_at)}</span>
                <Badge variant={r.booking_id ? "open" : "secondary"}>{said(r)}</Badge>
                <span className="text-muted-foreground wrap-anywhere">{went(r)}</span>
              </div>
              <dl className="grid grid-cols-1 gap-x-8 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                {r.answers.map((a, i) => <div key={i} className="grid content-start gap-0.5"><dt className="text-muted-foreground">{a.question}</dt><dd className="whitespace-pre-wrap wrap-anywhere">{a.answer}</dd></div>)}
              </dl>
            </div>
          ))}
        </Card>
        {more && <Button variant="outline" className="justify-self-center" onClick={() => load(list)}>Show older</Button>}
      </> : <p role="status" className="border-t pt-8 text-muted-foreground">{show === "all" ? "Nobody has answered yet. Share the form's link and answers show up here." : "Nobody here yet."}</p>}
    </div>
  );
}
