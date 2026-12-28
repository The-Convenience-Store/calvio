import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowRight, Check, Copy, Plus, X } from "lucide-react";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Skeleton } from "@/ui/skeleton";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { cn } from "@/ui/utils";
import { act } from "../api";
import { EmptyState } from "../ui/HeroArt";
import { copyText, dur, type EventType, type Profile } from "../format";
import { TimePicker } from "../events/TimePicker";
import { SeeEachOther } from "../events/SeeEachOther";
import { pollSwitch, showsInvitees, writesTo } from "../events/guests";
import type { Calendars } from "../calendar/use-setup";

type Row = { id: string; title: string; url: string; status: "open" | "booked" | "closed"; event_title: string; times: number; votes: number; booked: string | null; closes_at: string | null };
type Choice = "yes" | "maybe" | "no";
type Option = { id: string; start: string; yes: number; maybe: number; no: number; free: boolean | null; booked: boolean };
type Voter = { id: string; name: string; email: string; answers: Record<string, Choice> };
type Poll = { id: string; title: string; url: string; status: Row["status"]; closes_at: string | null; event_type: { id: string; slug: string; title: string; minutes: number }; options: Option[]; voters: { list: Voter[] } };
type Link = { id: string; name: string; manage_url: string };

const MAX = 10;
const fails = (e: any) => { toast.error(e.message); };
const copy = async (text: string, said: string) => { if (await copyText(text)) toast.success(said); else toast.error("Couldn't copy. Select the link and copy it by hand.", { description: text }); };
/** A poll asks only for a name and email, so an event type that needs more can't use one. */
const canPoll = (et: EventType) => !et.paused && !(et.location?.kind === "phone" && et.location.caller === "owner") && !et.questions.some((q) => q.required);
/** The free time most people can make, those who said yes counting first when it's a tie. */
const best = (options: Option[]) => options.filter((o) => o.free !== false && o.yes + o.maybe > 0).sort((a, b) => b.yes + b.maybe - a.yes - a.maybe || b.yes - a.yes || a.start.localeCompare(b.start))[0];

export function Polls({ me, onBooked }: { me: Profile; onBooked: () => void }) {
  const [list, setList] = useState<Row[] | null>(null);
  const [making, setMaking] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const hour12 = me.time_format !== "24h";
  const when = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12 });
  const load = () => act<Row[]>("list_polls").then(setList, fails);
  useEffect(() => { load(); }, []);

  return (
    <>
      {list === null ? <Skeleton className="h-32 rounded-xl" /> : list.length ? (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-muted-foreground">Offer a few times and let people tell you which ones work.</p>
            <Button onClick={() => setMaking(true)}><Plus />New poll</Button>
          </div>
          <ul className="divide-y border-y">
            {list.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
                <div className="grid min-w-0 flex-1 basis-60 gap-0.5">
                  <p className="flex flex-wrap items-center gap-2 font-medium">{p.title}{p.status !== "open" && <Badge variant={p.status === "booked" ? "open" : "secondary"}>{p.status === "booked" ? "Booked" : "Closed"}</Badge>}</p>
                  <p className="text-sm text-muted-foreground tabular-nums">
                    {p.booked ? when.format(Date.parse(p.booked)) : `${p.times} times, ${p.votes === 0 ? "no answers yet" : p.votes === 1 ? "1 answer" : p.votes + " answers"}`}
                  </p>
                </div>
                {p.status === "open" && <Button variant="outline" size="sm" onClick={() => copy(p.url, "Poll link copied")}><Copy />Copy link</Button>}
                <Button variant="ghost" size="sm" onClick={() => setOpen(p.id)} aria-label={"See answers to " + p.title}>See answers</Button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <EmptyState title="Find a time for a group" text="Offer a few times and let people tell you which ones work.">
          <Button onClick={() => setMaking(true)}><Plus />New poll</Button>
        </EmptyState>
      )}

      <Dialog open={making} onOpenChange={setMaking}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <PollForm hour12={hour12} when={when} onDone={(p) => { setMaking(false); load(); setOpen(p.id); }} />
        </DialogContent>
      </Dialog>
      <Dialog open={open !== null} onOpenChange={(o) => { if (!o) { setOpen(null); load(); } }}>
        <DialogContent className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-3xl">
          {open && <Answers id={open} me={me} hour12={hour12} when={when} onBooked={onBooked} onClosed={() => { setOpen(null); load(); }} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
/** The value a date and time input takes, in this device's timezone. */
const local = (iso: string | null) => { if (!iso) return ""; const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/* Makes a poll, or changes the one given. */
function PollForm({ poll, hour12, when, onDone }: { poll?: Poll; hour12: boolean; when: Intl.DateTimeFormat; onDone: (p: Poll) => void }) {
  const [types, setTypes] = useState<EventType[] | null>(null);
  const [slug, setSlug] = useState(poll?.event_type.slug ?? "");
  const [title, setTitle] = useState(poll?.title ?? "");
  const [closes, setCloses] = useState(local(poll?.closes_at ?? null));
  const [times, setTimes] = useState<string[]>(poll?.options.map((o) => o.start) ?? []);
  const [accounts, setAccounts] = useState<Calendars["calendars"] | null>(null);
  const [hideGuests, setHideGuests] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!poll) act<Calendars>("list_calendars").then((c) => setAccounts(c.calendars), fails);
    if (!poll) act<EventType[]>("list_event_types").then((l) => { const ok = l.filter(canPoll); setTypes(ok); setSlug(ok[0]?.slug ?? ""); }, fails);
  }, []);
  const et = types?.find((t) => t.slug === slug);
  const toggle = (s: string) => {
    if (times.includes(s)) setTimes(times.filter((t) => t !== s));
    else if (times.length >= MAX) toast.error(`A poll can have ${MAX} times. Take one off first.`);
    else setTimes([...times, s].sort());
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const closes_at = closes ? new Date(closes).toISOString() : null;
    try {
      const p = poll
        ? await act<Poll>("update_poll", { id: poll.id, title, ...(closes !== local(poll.closes_at) ? { closes_at } : {}), add_times: times.filter((t) => !poll.options.some((o) => o.start === t)), remove_options: poll.options.filter((o) => !times.includes(o.start)).map((o) => o.id) })
        : await act<Poll>("create_poll", { event_type_id: et!.id, times, title: title.trim() || undefined, closes_at: closes_at ?? undefined, hide_guests: hideGuests });
      toast.success(poll ? "Poll saved" : "Poll made");
      onDone(p);
    } catch (err) { fails(err); }
    setSaving(false);
  };

  return (
    <form onSubmit={save} className="grid grid-cols-1 gap-5 @max-[12rem]:w-[100cqw]">
      <DialogHeader>
        <DialogTitle>{poll ? "Change this poll" : "New poll"}</DialogTitle>
        <DialogDescription>Offer 2 to {MAX} times. They stay open to other bookings until you pick one.</DialogDescription>
      </DialogHeader>
      {!poll && types === null ? <Skeleton className="h-64" /> : !poll && !types?.length ? (
        <div className="grid justify-items-start gap-3">
          <p className="text-sm text-muted-foreground">You need an event type that's free, has no required questions and doesn't have you phoning the guest.</p>
          <Button variant="outline" asChild><a href="#events">See event types<ArrowRight /></a></Button>
        </div>
      ) : (<>
        {!poll && (
          <div className="grid gap-2 @max-[12rem]:grid-cols-1">
            <Label htmlFor="poll_type">Event type</Label>
            <Select value={slug} onValueChange={(v) => { setSlug(v); setTimes([]); }}>
              <SelectTrigger id="poll_type" className="w-full @max-[12rem]:h-auto! @max-[12rem]:gap-1 @max-[12rem]:px-1 @max-[12rem]:whitespace-normal @max-[12rem]:text-left @max-[12rem]:*:data-[slot=select-value]:line-clamp-none"><SelectValue /></SelectTrigger>
              <SelectContent>{types!.map((t) => <SelectItem key={t.id} value={t.slug}>{t.title}, {dur(t.minutes)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
        <TimePicker key={slug} slug={slug} time={new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", hour12 })} picked={times} onPick={toggle} />
        {times.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Times in this poll">
            {times.map((t) => (
              <li key={t}><Button type="button" variant="secondary" size="sm" className="tabular-nums" onClick={() => toggle(t)} aria-label={"Take off " + when.format(Date.parse(t))}>{when.format(Date.parse(t))}<X /></Button></li>
            ))}
          </ul>
        )}
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="poll_title">Title</Label>
            <Input id="poll_title" maxLength={100} value={title} placeholder={et?.title} required={Boolean(poll)} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="poll_closes">Answer by</Label>
            <Input id="poll_closes" type="datetime-local" className="pointer-coarse:appearance-none" value={closes} onChange={(e) => setCloses(e.target.value)} aria-describedby="poll_closes_hint" />
            <p id="poll_closes_hint" className="text-sm text-muted-foreground">Optional. Without it, answers stop once the last time passes.</p>
          </div>
        </div>
        {!poll && et && accounts && <SeeEachOther invites={showsInvitees(writesTo(accounts, et.write_calendar?.connection_id, et.location?.kind)?.provider)} {...pollSwitch(!!et.hide_guests, hideGuests)} onChange={setHideGuests} />}
        <DialogFooter><Button type="submit" disabled={saving || times.length < 2}>{poll ? "Save poll" : "Make poll"}</Button></DialogFooter>
      </>)}
    </form>
  );
}

const WORDS: Record<Choice, string> = { yes: "Works", maybe: "If needed", no: "No" };

/* Who can make which time. Picking a time ticks the people it suits, and one button books them all. */
function Answers({ id, me, hour12, when, onBooked, onClosed }: { id: string; me: Profile; hour12: boolean; when: Intl.DateTimeFormat; onBooked: () => void; onClosed: () => void }) {
  const [poll, setPoll] = useState<Poll | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [invited, setInvited] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState<"book" | "close" | null>(null);
  const [saving, setSaving] = useState(false);
  const [links, setLinks] = useState<Link[]>([]);
  const choose = (p: Poll, option?: string) => {
    setPick(option ?? null);
    setInvited(option ? p.voters.list.filter((v) => v.answers[option] === "yes" || v.answers[option] === "maybe").map((v) => v.id) : []);
  };
  const show = (p: Poll) => { setPoll(p); choose(p, p.status === "open" ? best(p.options)?.id : undefined); };
  useEffect(() => { act<Poll>("get_poll", { id }).then(show, (e) => { fails(e); onClosed(); }); }, [id]);
  // On a phone the chosen time can start out of view.
  useEffect(() => { document.getElementById("chosen_time")?.scrollIntoView({ inline: "nearest", block: "nearest" }); }, [pick, editing]);
  if (!poll) return <><DialogHeader><DialogTitle>Answers</DialogTitle><DialogDescription>Checking which times are still free.</DialogDescription></DialogHeader><Skeleton className="h-64" /></>;
  if (editing) return <PollForm poll={poll} hour12={hour12} when={when} onDone={(p) => { setEditing(false); show(p); }} />;

  const people = poll.voters.list, isOpen = poll.status === "open", top = isOpen ? best(poll.options) : undefined;
  const chosen = poll.options.find((o) => o.id === pick), done = poll.options.find((o) => o.booked);
  const guests = people.filter((v) => invited.includes(v.id));
  const day = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" }), time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", hour12 });

  const book = async () => {
    setAsking(null); setSaving(true);
    try {
      const r = await act<{ bookings: Link[] }>("confirm_poll", { id, option_id: pick, voter_ids: invited });
      toast.success("Booked");
      onBooked();
      // With emails off nobody has their link yet, so the owner passes them on.
      if (me.emails !== "on") setLinks(r.bookings);
      show(await act<Poll>("get_poll", { id }));
    } catch (e) { fails(e); act<Poll>("get_poll", { id }).then(setPoll, () => {}); }
    setSaving(false);
  };
  const close = async () => { setAsking(null); try { await act("close_poll", { id }); toast.success("Poll closed"); onClosed(); } catch (e) { fails(e); } };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="pr-6 wrap-anywhere">{poll.title}</DialogTitle>
        <DialogDescription>
          {done ? "Booked for " + when.format(Date.parse(done.start)) + "." : !isOpen ? "This poll is closed." : people.length ? "Pick a time, then choose who to invite." : "Nobody has answered yet. Send the link to your group."}
        </DialogDescription>
      </DialogHeader>
      {isOpen && poll.options.every((o) => o.free === false) && <p className="rounded-md bg-sun-soft px-4 py-3 text-sm text-sun-soft-foreground">None of these times are free any more. Change the times to offer new ones.</p>}
      {isOpen && poll.options.some((o) => o.free === null) && <p className="rounded-md bg-sun-soft px-4 py-3 text-sm text-sun-soft-foreground">Your calendar couldn't be checked, so some of these times may be taken.</p>}

      <div className="relative overflow-x-auto rounded-md border" tabIndex={0} role="region" aria-label="Answers by time">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b align-top">
              <th scope="col" className="sticky left-0 z-10 min-w-32 @max-[20rem]:min-w-20 bg-background sm:min-w-56 p-3 text-left font-medium">{people.length === 1 ? "1 person" : people.length + " people"}</th>
              {poll.options.map((o) => (
                <th key={o.id} id={o.id === pick ? "chosen_time" : undefined} scope="col" className={cn("min-w-24 @max-[20rem]:min-w-19 scroll-ml-32 p-0.5 sm:min-w-28 sm:scroll-ml-56 sm:p-1 font-normal", o.id === pick && "bg-accent/50")}>
                  <button type="button" disabled={!isOpen || o.free === false} aria-pressed={isOpen ? o.id === pick : undefined} onClick={() => choose(poll, o.id)}
                    className="grid w-full justify-items-center gap-1 rounded-sm px-0.5 py-2 text-center tabular-nums sm:px-2 outline-none focus-visible:ring-2 focus-visible:ring-ring enabled:cursor-pointer enabled:hover:bg-accent">
                    <span className={cn("grid", o.free === false && "text-muted-foreground line-through")}><span>{day.format(Date.parse(o.start))}</span><span className="font-semibold">{time.format(Date.parse(o.start))}</span></span>
                    {o.free === false ? <span className="text-xs text-muted-foreground">No longer free</span> : <span className="text-xs text-muted-foreground">{o.yes + o.maybe} of {people.length}</span>}
                    {o.id === top?.id && <Badge variant="open">Best</Badge>}
                    {o.booked && <Badge variant="open">Booked</Badge>}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {people.map((v) => (
              <tr key={v.id} className="border-b last:border-0">
                <th scope="row" className="sticky left-0 z-10 max-w-32 bg-background sm:max-w-64 p-3 text-left font-normal">
                  <Label className="items-start font-normal">
                    {chosen && <Checkbox className="mt-0.5" checked={invited.includes(v.id)} onCheckedChange={(c) => setInvited(c === true ? [...invited, v.id] : invited.filter((i) => i !== v.id))} aria-label={"Invite " + v.name} />}
                    <span className="grid min-w-0 gap-0.5"><span className="font-medium wrap-anywhere">{v.name}</span><span className="text-xs text-muted-foreground wrap-anywhere">{v.email}</span></span>
                  </Label>
                </th>
                {poll.options.map((o) => {
                  const c = v.answers[o.id];
                  return <td key={o.id} className={cn("p-3 text-center", c !== "yes" && c !== "maybe" && "text-muted-foreground", o.id === pick && "bg-accent/50")}>{c === "yes" ? <><Check className="mx-auto size-4 text-primary" aria-hidden /><span className="sr-only">Works</span></> : c ? WORDS[c] : <span className="sr-only">Not answered</span>}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {links.length > 0 && (
        <div className="grid gap-2">
          <p className="text-sm">Emails are off, so send each person their own link. They can see the details or cancel there.</p>
          <ul className="divide-y border-y">{links.map((l) => <li key={l.id} className="flex items-center justify-between gap-3 py-2 text-sm"><span className="min-w-0 wrap-anywhere">{l.name}</span><Button variant="outline" size="sm" onClick={() => copy(l.manage_url, "Link copied")}><Copy />Copy link</Button></li>)}</ul>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Answers are deleted 30 days after a poll is booked or closed.</p>

      {isOpen && (
        <DialogFooter className="flex-wrap sm:justify-between">
          <div className="flex flex-wrap gap-2 *:max-w-full @max-[15.625rem]:*:h-auto @max-[15.625rem]:*:min-h-8 @max-[15.625rem]:*:whitespace-normal">
            <Button variant="outline" size="sm" onClick={() => copy(poll.url, "Poll link copied")}><Copy />Copy link</Button>
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>Change times</Button>
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setAsking("close")}>Close poll</Button>
          </div>
          <Button disabled={!chosen || !guests.length || saving} onClick={() => setAsking("book")}>{chosen ? "Book " + when.format(Date.parse(chosen.start)) : "Book this time"}</Button>
        </DialogFooter>
      )}

      <AlertDialog open={asking !== null} onOpenChange={(o) => !o && setAsking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{asking === "close" ? "Close this poll?" : `Book ${chosen ? when.format(Date.parse(chosen.start)) : ""} for ${guests.length === 1 ? "1 person" : guests.length + " people"}?`}</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">{asking === "close" ? "Nobody can answer it any more, and no meeting is booked. It can't be opened again."
              : guests.map((g) => g.name).join(", ") + (me.emails === "on" ? ". Each gets the usual booking email, and the poll closes." : ". The poll closes. Emails are off, so you'll get a link to send each of them.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{asking === "close" ? "Keep it open" : "Not yet"}</AlertDialogCancel>
            <AlertDialogAction onClick={asking === "close" ? close : book}>{asking === "close" ? "Close poll" : "Book this time"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
