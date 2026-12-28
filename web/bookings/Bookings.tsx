import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowRight, Check, ChevronDown, Clock, Mail, MailCheck, MailWarning, MapPin, MessageSquareText, Trash2, Video } from "lucide-react";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card } from "@/ui/card";
import { Checkbox } from "@/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Label } from "@/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { RadioGroup, RadioGroupItem } from "@/ui/radio-group";
import { Skeleton } from "@/ui/skeleton";
import { Textarea } from "@/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/ui/tabs";
import { Week } from "./Week";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { cn } from "@/ui/utils";
import { act } from "../api";
import { UNREADABLE } from "../ui/self-host";
import { DiaryDate, EmptyState } from "../ui/HeroArt";
import { names, waitsForYou, type Profile } from "../format";
import { Polls } from "../polls/Polls";
import type { TeamEvents } from "../teams/TeamHosts";
import { TimePicker } from "../events/TimePicker";

export type Booking = {
  id: string; start_utc: number; end_utc: number; status: "confirmed" | "pending" | "cancelled" | "declined"; guest_name: string; guest_email: string;
  event_title: string; event_slug: string; meet_url: string | null; where: string | null; answers: { question: string; answer: string }[];
  cancelled_by: "owner" | "guest" | "unconfirmed" | null; cancel_reason: string | null; /** places is null when they were booked from a poll. */ group?: { places: number | null; guests: number };
  calendar_event_id?: string | null;
  /** How the email telling the guest this time fared. Null when nothing is known. */
  text_reminder?: "sending" | "unsure" | "sent" | "delivered" | "failed" | null;
  email_delivery?: "delivered" | "delayed" | "bounced" | "blocked" | "complained" | "failed" | null;
  /** Whether the guest said they're coming. Null when they weren't asked. */
  attendance?: "coming" | "waiting" | null;
  /** When the owner said the guest didn't come. */
  no_show_at?: number | null;
  /** When it's cancelled unless the guest confirms. */
  release_at?: number | null;
  /** The form that led to it. */
  form?: string;
  /** Its place among meetings booked together. */
  series?: { id: string; number: number; of: number };
  /** For a team's booking, who holds it and who else joins. Only they and the team's admins can change it. */
  team?: string; host?: { name: string; you: boolean }; can_change?: boolean; also_hosting?: string[];
};

/** Someone else on the team holds it. */
const theirs = (b: Booking) => b.host?.you === false;
const canChange = (b: Booking) => !b.host || !!b.can_change;
/** Who holds a team's booking, and who joins it. */
const hostLine = (b: Booking) => `${b.team}, hosted by ${names([b.host!.you ? "you" : b.host!.name, ...b.also_hosting!])}`;

/** The guest wasn't told about this time by email, and hasn't said they're coming. */
export const untold = (b: Booking) => b.attendance !== "coming" && (b.email_delivery === "bounced" || b.email_delivery === "blocked" || b.email_delivery === "failed");
const TEXTED: Record<string, string> = { sent: "Text sent", delivered: "Text delivered", failed: "Text not delivered" };
const DELIVERY: Record<string, string> = { delivered: "Email delivered", delayed: "Email delayed", complained: "Email marked as spam" };

const F = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, o);
// Google and Outlook tell the guest themselves; otherwise only an email does. A CalDAV event stays on the owner's calendar.
const told = (me: Profile, b: Booking) => me.emails === "on" || (!!b.calendar_event_id && !b.calendar_event_id.startsWith("caldav:"));
const OFF = " Emails are off, so let them know yourself.";
const TAB = "flex-none px-0 group-data-[orientation=horizontal]/tabs:after:-bottom-px"; // the active line sits on the list's rule

/** The person's bookings, or every one of a team's for its admins. */
export function Bookings({ me, onWaiting }: { me: Profile; onWaiting: (n: number) => void }) {
  const [teams, setTeams] = useState<TeamEvents[]>([]);
  const [view, setView] = useState("mine");
  useEffect(() => { act<TeamEvents[]>("list_team_events").then((l) => setTeams(l.filter((t) => t.role === "admin" && t.event_types.some((e) => e.mode !== "each"))), () => {}); }, []);
  return (
    <div className="grid gap-6">
      {teams.length > 0 && (
        <Select value={view} onValueChange={setView}>
          <SelectTrigger className="w-full sm:w-72" aria-label="Whose bookings"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="mine">Your bookings</SelectItem>{teams.map((t) => <SelectItem key={t.team_id} value={t.team_id}>Everyone in {t.team}</SelectItem>)}</SelectContent>
        </Select>
      )}
      <List key={view} me={me} team={view === "mine" ? undefined : view} onWaiting={onWaiting} />
    </div>
  );
}

function List({ me, team, onWaiting }: { me: Profile; team?: string; onWaiting: (n: number) => void }) {
  const [tab, setTab] = useState("upcoming");
  const [all, setAll] = useState<Booking[] | null>(null);
  const [moving, setMoving] = useState<Booking | null>(null);
  const [cancelling, setCancelling] = useState<Booking | null>(null);
  /** Whether the ones booked with it that come after go too. */
  const [rest, setRest] = useState(false);
  const [declining, setDeclining] = useState<Booking | null>(null);
  const [missed, setMissed] = useState<Booking | null>(null);
  const [blocking, setBlocking] = useState<Booking | null>(null);
  const [whole, setWhole] = useState(false);
  const [reason, setReason] = useState("");
  const [onlyWaiting, setOnlyWaiting] = useState(false);
  const [past, setPast] = useState<Booking[] | null>(null);
  const [more, setMore] = useState(false);
  const time = F({ hour: "numeric", minute: "2-digit", hour12: me.time_format !== "24h" });

  const load = () => act<Booking[]>("list_bookings", { include_cancelled: true, team_id: team }).then((l) => { setAll(l); if (!team) onWaiting(l.filter(waitsForYou).length); }, (e) => toast.error(e.message));
  useEffect(() => { load(); }, []);
  const PAGE = 50; // the server's page size for past bookings
  const loadPast = (from: Booking[]) => act<Booking[]>("list_bookings", { past: true, offset: from.length, team_id: team })
    .then((p) => { setPast([...from, ...p]); setMore(p.length === PAGE); }, (e) => toast.error(e.message));

  const upcoming = all?.filter((b) => b.status === "confirmed" || b.status === "pending") ?? [];
  const gone = all?.filter((b) => b.status === "cancelled" || b.status === "declined") ?? [];
  const unconfirmed = upcoming.filter((b) => b.attendance === "waiting");
  const only = onlyWaiting && unconfirmed.length > 0; // the last one answering brings everyone back
  const days = useMemo(() => {
    const m = new Map<string, Booking[]>();
    for (const b of only ? unconfirmed : upcoming) { const k = new Date(b.start_utc).toDateString(); m.set(k, [...(m.get(k) ?? []), b]); }
    return [...m.values()];
  }, [all, only]);

  const domain = blocking?.guest_email.split("@").pop();
  const block = async () => {
    if (!blocking) return;
    setBlocking(null);
    try { const { blocked } = await act<{ blocked: string }>("block_guest", { value: whole ? domain : blocking.guest_email, confirm: true }); toast.success(blocked + " is blocked"); } catch (e: any) { toast.error(e.message); }
  };
  const later = cancelling?.series ? upcoming.filter((b) => b.series?.id === cancelling.series!.id && b.start_utc > cancelling.start_utc).length : 0;
  const cancel = async () => {
    if (!cancelling) return;
    // Closed before the wait, so finishing this one can't close a dialog opened for another.
    setCancelling(null);
    try { await (rest && later ? act("cancel_series", { id: cancelling.series!.id, from: cancelling.id }) : act("cancel_booking", { id: cancelling.id })); toast.success(rest && later ? later + 1 + " bookings cancelled" : "Booking cancelled"); load(); } catch (e: any) { toast.error(e.message); }
  };
  const approve = async (b: Booking) => {
    try { await act("approve_booking", { id: b.id }); toast.success("Booking approved"); load(); } catch (e: any) { toast.error(e.message); }
  };
  const coming = async (b: Booking) => {
    try { await act("mark_coming", { id: b.id }); toast.success(b.guest_name + " is marked as coming"); load(); } catch (e: any) { toast.error(e.message); }
  };
  const keep = async (b: Booking) => {
    try { await act("keep_booking", { id: b.id }); toast.success("Your meeting with " + b.guest_name + " stays"); load(); } catch (e: any) { toast.error(e.message); }
  };
  const noShow = async () => {
    if (!missed) return;
    const { id } = missed;
    setMissed(null);
    try {
      const { no_show_at } = await act<{ no_show_at: number }>("mark_no_show", { id });
      setPast((l) => l?.map((b) => (b.id === id ? { ...b, no_show_at } : b)) ?? null);
      toast.success("Marked as a no-show");
    } catch (e: any) { toast.error(e.message); }
  };
  const decline = async () => {
    if (!declining) return;
    setDeclining(null); setReason("");
    try { await act("decline_booking", { id: declining.id, reason: reason.trim() || undefined }); toast.success("Request declined"); load(); } catch (e: any) { toast.error(e.message); }
  };

  return (
    <div className="grid gap-8">
      {all === null ? <div className="grid gap-3">{[0, 1].map((i) => <Skeleton key={i} className="h-32 rounded-xl" />)}</div> : (
        <Tabs value={tab} className="@container gap-6 wrap-anywhere" onValueChange={(v) => { setTab(v); if (v === "past" && past === null) loadPast([]); }}>
          <TabsList variant="line" className="h-10! w-full justify-start gap-2 border-b p-0 min-[375px]:gap-4 @max-[18rem]:h-auto! @max-[18rem]:flex-wrap @max-[18rem]:*:h-8!">
            <TabsTrigger value="upcoming" className={TAB}>Upcoming<span className="font-normal text-muted-foreground tabular-nums">{upcoming.length}</span></TabsTrigger>
            {!team && <TabsTrigger value="week" className={TAB}>Week</TabsTrigger>}
            <TabsTrigger value="past" className={TAB}>Past</TabsTrigger>
            <TabsTrigger value="cancelled" className={TAB}>Cancelled<span className="font-normal text-muted-foreground tabular-nums">{gone.length}</span></TabsTrigger>
            {!team && <TabsTrigger value="polls" className={TAB}>Polls</TabsTrigger>}
          </TabsList>

          {/* A meeting in the week opens the list, where its actions are. */}
          <TabsContent value="week" onClick={(e) => (e.target as Element).closest('a[href="#bookings"]') && setTab("upcoming")}><Week list={upcoming} me={me} /></TabsContent>
          <TabsContent value="upcoming" className="grid">
            {unconfirmed.length > 0 && (
              <Label className="w-fit font-normal"><Checkbox checked={only} onCheckedChange={(v) => setOnlyWaiting(v === true)} />Only show the {unconfirmed.length === 1 ? "1 guest" : unconfirmed.length + " guests"} yet to confirm</Label>
            )}
            {days.length ? days.map((day) => {
              const d = new Date(day[0].start_utc);
              return (
                <section key={d.toDateString()} className="grid gap-x-10 border-b py-4 last:border-0 sm:grid-cols-[6.5rem_1fr]" aria-label={F({ weekday: "long", month: "long", day: "numeric" }).format(d)}>
                  <div className="sm:pt-5"><DiaryDate date={d} today={d.toDateString() === new Date().toDateString()} /></div>
                  <div className="divide-y">
                    {day.map((b) => (
                      <div key={b.id} className="grid gap-3 py-5">
                        <div className="flex flex-wrap items-start gap-4">
                          <div className="grid min-w-0 flex-1 basis-full gap-1 sm:basis-0">
                            <p className="flex flex-wrap items-center gap-2 font-semibold tabular-nums">{time.format(b.start_utc)} to {time.format(b.end_utc)}{b.status === "pending" && <Badge variant="sun">Waiting for {theirs(b) ? b.host!.name : "you"}</Badge>}{b.series && <Badge variant="secondary">{b.series.number} of {b.series.of}</Badge>}{b.group && <Badge variant="secondary">{b.group.places === null ? (b.group.guests === 1 ? "From a poll" : "Shared by " + b.group.guests + " guests") : `${b.group.guests} of ${b.group.places} places taken`}</Badge>}{untold(b) && <Badge variant="sun"><MailWarning />Email didn't arrive</Badge>}{b.attendance === "coming" && <Badge variant="open"><Check />Coming</Badge>}{b.attendance === "waiting" && <Badge variant="secondary"><Clock />Yet to confirm</Badge>}</p>
                            <p className="text-lg leading-snug">{b.event_title} with {b.guest_name}</p>
                            {b.team && <p className="text-sm wrap-anywhere text-muted-foreground">{hostLine(b)}</p>}
                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                              {b.guest_email && <a href={"mailto:" + b.guest_email} className="flex min-w-0 items-center gap-1.5 wrap-anywhere hover:text-foreground hover:underline"><Mail className="size-3.5 shrink-0" />{b.guest_email}</a>}
                              {b.where && <span className="flex min-w-0 items-center gap-1.5 wrap-anywhere"><MapPin className="size-3.5 shrink-0" />{b.where}</span>}
                              {b.email_delivery && DELIVERY[b.email_delivery] && <span className="flex items-center gap-1.5">{b.email_delivery === "delivered" ? <MailCheck className="size-3.5 shrink-0" /> : <MailWarning className="size-3.5 shrink-0" />}{DELIVERY[b.email_delivery]}</span>}
                              {b.text_reminder && TEXTED[b.text_reminder] && <span className="flex items-center gap-1.5"><MessageSquareText className="size-3.5 shrink-0" />{TEXTED[b.text_reminder]}</span>}
                            </div>
                            {untold(b) && <p className="text-sm">{b.guest_name} may not know when you're meeting. Check their address for a typo, or reach them another way.</p>}
                            {b.release_at && <p className="text-sm">Will be cancelled on {F({ weekday: "long", day: "numeric", month: "short" }).format(b.release_at)} at {time.format(b.release_at)} unless {b.guest_name} confirms.</p>}
                          </div>
                          {b.meet_url && b.status !== "pending" && <Button asChild variant="outline"><a href={b.meet_url} target="_blank" rel="noreferrer"><Video />Join meeting</a></Button>}
                        </div>
                        {(!!b.answers.length || b.form) && (
                          <dl className="grid gap-2 max-w-[75ch] rounded-md bg-muted p-3 text-sm">
                            {b.form && <div className="grid gap-0.5"><dt className="text-muted-foreground">Came from your form</dt><dd className="wrap-anywhere">{b.form}</dd></div>}
                            {b.answers.map((a, i) => (
                              <div key={i} className="grid gap-0.5">
                                <dt className="text-muted-foreground">{a.question}</dt>
                                <dd className="whitespace-pre-wrap">{a.answer}</dd>
                              </div>
                            ))}
                          </dl>
                        )}
                        {canChange(b) && <div className="flex flex-wrap items-center gap-2">
                          {b.status === "pending" ? <>
                            <Button size="sm" onClick={() => approve(b)}>Approve</Button>
                            <Button variant="outline" size="sm" onClick={() => setDeclining(b)}>Decline</Button>
                          </> : <>
                            {!theirs(b) && b.attendance === "waiting" && <Button variant="outline" size="sm" onClick={() => coming(b)}>Mark as coming</Button>}
                            {!theirs(b) && b.release_at && <Button variant="outline" size="sm" onClick={() => keep(b)}>Keep this meeting</Button>}
                            {!b.group && <Button variant="ghost" size="sm" className={cn("text-muted-foreground", (theirs(b) || b.attendance !== "waiting") && "-ml-3")} onClick={() => setMoving(b)}>Move</Button>}
                            <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => { setRest(false); setCancelling(b); }}>Cancel booking</Button>
                            {!theirs(b) && b.guest_email && <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => { setWhole(false); setBlocking(b); }}>Block guest</Button>}
                          </>}
                          {!theirs(b) && <PrivateNotes id={b.id} />}
                        </div>}
                      </div>
                    ))}
                  </div>
                </section>
              );
            }) : (
              <EmptyState title="No upcoming bookings" text="Share an event type link and new bookings show up here.">
                <Button variant="outline" asChild><a href="#events">See event types<ArrowRight /></a></Button>
              </EmptyState>
            )}
          </TabsContent>

          <TabsContent value="past" className="grid gap-4">
            {past === null ? <Skeleton className="h-32 rounded-xl" /> : past.length ? (<>
              <Card className="gap-0 divide-y p-0">
                {past.map((b) => (
                  <div key={b.id} className="grid gap-1 p-5">
                    <p className="text-sm text-muted-foreground tabular-nums">{F({ weekday: "long", day: "numeric", month: "short", year: "numeric" }).format(b.start_utc)}, {time.format(b.start_utc)}</p>
                    <p className="flex flex-wrap items-center gap-2 font-medium"><span>{b.event_title} with {b.guest_name}</span>{b.no_show_at && <Badge variant="secondary">No-show</Badge>}</p>
                    {b.guest_email && <a href={"mailto:" + b.guest_email} className="flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground hover:underline"><Mail className="size-3.5" />{b.guest_email}</a>}
                    {(!!b.answers.length || b.form) && (
                      <dl className="mt-2 grid gap-2 max-w-[75ch] rounded-md bg-muted p-3 text-sm">
                        {b.form && <div className="grid gap-0.5"><dt className="text-muted-foreground">Came from your form</dt><dd className="wrap-anywhere">{b.form}</dd></div>}
                        {b.answers.map((a, i) => (
                          <div key={i} className="grid gap-0.5">
                            <dt className="text-muted-foreground">{a.question}</dt>
                            <dd className="whitespace-pre-wrap">{a.answer}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    {b.team && <p className="text-sm wrap-anywhere text-muted-foreground">{hostLine(b)}</p>}
                    {!theirs(b) && <div className="-ml-3 flex flex-wrap items-center gap-2">
                      {!b.no_show_at && <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setMissed(b)}>Mark as no-show</Button>}
                      <PrivateNotes id={b.id} />
                    </div>}
                  </div>
                ))}
              </Card>
              {more && <Button variant="outline" className="justify-self-center" onClick={() => loadPast(past)}>Show older</Button>}
            </>) : <EmptyState title="No past bookings" text="Meetings show here once they're over, newest first." />}
          </TabsContent>

          <TabsContent value="cancelled">
            {gone.length ? (
              <Card className="gap-0 divide-y p-0">
                {gone.map((b) => (
                  <div key={b.id} className="grid gap-1 p-5">
                    <p className="text-sm text-muted-foreground tabular-nums">{F({ weekday: "long", day: "numeric", month: "short" }).format(b.start_utc)}, {time.format(b.start_utc)}</p>
                    <p className="font-medium">{b.event_title} with {b.guest_name}</p>
                    <p className="text-sm text-muted-foreground">{b.status === "declined" ? "Declined" : b.cancelled_by === "unconfirmed" ? "Cancelled because " + b.guest_name + " didn't confirm" : b.cancelled_by === "guest" ? "Cancelled by " + b.guest_name : b.team ? "Cancelled by your team" : "Cancelled by you"}</p>
                    {b.cancel_reason && <blockquote className="mt-1 border-l-2 pl-3 text-sm">{b.cancel_reason}</blockquote>}
                  </div>
                ))}
              </Card>
            ) : <EmptyState title="Nothing cancelled" text="Upcoming bookings that you or a guest cancel show here." />}
          </TabsContent>

          <TabsContent value="polls"><Polls me={me} onBooked={load} /></TabsContent>
        </Tabs>
      )}

      <Dialog open={moving !== null} onOpenChange={(o) => !o && setMoving(null)}>
        <DialogContent className="sm:max-w-lg">
          {moving && <MoveForm b={moving} time={time} told={told(me, moving)} onMoved={() => { setMoving(null); load(); }} />}
        </DialogContent>
      </Dialog>

      <AlertDialog open={cancelling !== null} onOpenChange={(o) => !o && setCancelling(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel the booking with {cancelling?.guest_name}?</AlertDialogTitle>
            <AlertDialogDescription>{cancelling && (told(me, cancelling) ? `${rest && later ? "They come" : "It comes"} off both calendars, and ${cancelling.guest_name} is told.` : (rest && later ? "They come" : "It comes") + " off both calendars." + OFF)}</AlertDialogDescription>
          </AlertDialogHeader>
          {later > 0 && (
            <RadioGroup value={rest ? "rest" : "one"} onValueChange={(v) => setRest(v === "rest")} aria-label="What to cancel">
              <label className="flex items-center gap-2 text-sm"><RadioGroupItem value="one" />Just this booking</label>
              <label className="flex items-center gap-2 text-sm"><RadioGroupItem value="rest" />This one and the {later === 1 ? "one" : later} after it</label>
            </RadioGroup>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Keep booking</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={cancel}>{rest && later ? `Cancel ${later + 1} bookings` : "Cancel booking"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={blocking !== null} onOpenChange={(o) => !o && setBlocking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Block {blocking?.guest_name}?</AlertDialogTitle>
          </AlertDialogHeader>
          <RadioGroup value={whole ? "domain" : "one"} onValueChange={(v) => setWhole(v === "domain")} aria-label="Who to block">
            <label className="flex items-center gap-2 text-sm wrap-anywhere"><RadioGroupItem value="one" />Only {blocking?.guest_email}</label>
            <label className="flex items-center gap-2 text-sm wrap-anywhere"><RadioGroupItem value="domain" />Everyone at {domain}</label>
          </RadioGroup>
          <AlertDialogDescription>They can't book you again, and they aren't told. Bookings already made stay.</AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Not now</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={block}>Block</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={missed !== null} onOpenChange={(o) => !o && setMissed(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mark {missed?.guest_name} as a no-show?</AlertDialogTitle>
            <AlertDialogDescription>Any no-show emails you wrote go out now, and your webhooks hear about it. This can't be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not now</AlertDialogCancel>
            <AlertDialogAction onClick={noShow}>Mark as no-show</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={declining !== null} onOpenChange={(o) => { if (!o) { setDeclining(null); setReason(""); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Decline the request from {declining?.guest_name}?</AlertDialogTitle>
            <AlertDialogDescription>{declining && (told(me, declining) ? `The time opens up again, and ${declining.guest_name} is told.` : "The time opens up again." + OFF)}</AlertDialogDescription>
          </AlertDialogHeader>
          <Textarea aria-label="Reason" placeholder="Reason, if you want to give one" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          <AlertDialogFooter>
            <AlertDialogCancel>Keep request</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={decline}>Decline</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

type Note = { id: string; text: string | null; source: string | null; created_at: number };

/* The owner's own notes on a booking, also written by their AI over MCP. Loaded when opened; the guest never sees them. */
export function PrivateNotes({ id }: { id: string }) {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  // Deleting takes two clicks, since it can't be undone.
  const [armed, setArmed] = useState<string | null>(null);
  const load = () => act<Note[]>("list_meeting_notes", { booking_id: id }).then(setNotes, (e) => toast.error(e.message));
  const add = async () => {
    if (!text.trim()) return;
    setSaving(true);
    try { await act("add_meeting_note", { booking_id: id, text }); setText(""); await load(); } catch (e: any) { toast.error(e.message); }
    setSaving(false);
  };
  const remove = async (n: Note) => {
    try { await act("delete_meeting_note", { id: n.id }); toast.success("Note deleted"); await load(); } catch (e: any) { toast.error(e.message); }
  };
  const when = F({ day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

  return (
    <Collapsible className="contents" onOpenChange={(o) => o && load()}>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="group w-fit text-muted-foreground has-[>svg]:px-3">Private notes<ChevronDown className="transition-transform group-data-[state=open]:rotate-180" /></Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="grid basis-full gap-3 pt-2">
        <p className="text-sm text-muted-foreground">Only you see these. Your AI can add them too.</p>
        {notes === null ? <Skeleton className="h-12" /> : notes.map((n) => (
          <div key={n.id} className="flex items-start gap-2 max-w-[75ch] rounded-md bg-muted p-3 text-sm">
            <div className="grid min-w-0 flex-1 gap-1">
              <p className="whitespace-pre-wrap wrap-anywhere">{n.text ?? <span className="text-muted-foreground">{UNREADABLE}</span>}</p>
              <p className="text-xs text-muted-foreground">{when.format(n.created_at)}{n.source ? " · " + n.source : ""}</p>
            </div>
            {armed === n.id
              ? <Button variant="destructive" size="sm" className="h-7" onClick={() => { setArmed(null); remove(n); }} onBlur={() => setArmed(null)} autoFocus>Delete for good</Button>
              : <Button variant="ghost" size="icon" className="size-7 text-muted-foreground hover:text-destructive" aria-label="Delete note" onClick={() => setArmed(n.id)}><Trash2 /></Button>}
          </div>
        ))}
        <Textarea aria-label="New note" placeholder="Add a note" maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} />
        <Button size="sm" variant="outline" className="w-fit" onClick={add} disabled={saving || !text.trim()}>Add note</Button>
      </CollapsibleContent>
    </Collapsible>
  );
}

/* Pick a new time: a day on the calendar, then one of its open times. The summary above the button is the confirmation. */
function MoveForm({ b, time, told, onMoved }: { b: Booking; time: Intl.DateTimeFormat; told: boolean; onMoved: () => void }) {
  const [pick, setPick] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const move = async () => {
    if (!pick) return;
    setSaving(true);
    try { const { host } = await act<{ host?: string }>("reschedule_booking", { id: b.id, start: pick }); toast.success(host ? `Booking moved, and ${host} hosts it now` : "Booking moved"); onMoved(); } catch (e: any) { toast.error(e.message); }
    setSaving(false);
  };
  const long = F({ weekday: "long", month: "long", day: "numeric" });

  return (
    <div className="grid gap-5 @max-[12rem]:w-[100cqw] @max-[12rem]:grid-cols-1">
      <DialogHeader>
        <DialogTitle>Move {b.event_title} with {b.guest_name}</DialogTitle>
        <DialogDescription>Now {long.format(b.start_utc)}, {time.format(b.start_utc)}.{told ? " Their calendar invite moves too." : OFF}{b.team && !b.also_hosting!.length && ` If ${b.host!.you ? "you aren't" : b.host!.name + " isn't"} free at the new time, another host may take it.`}</DialogDescription>
      </DialogHeader>
      <TimePicker slug={b.event_slug} exclude={b.id} first={b.start_utc} time={time} picked={pick ? [pick] : []} onPick={setPick} onTurn={() => setPick(null)} />
      <DialogFooter className="items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">{pick ? "Move to " + long.format(Date.parse(pick)) + ", " + time.format(Date.parse(pick)) : ""}</p>
        <Button className="h-auto min-h-9 whitespace-normal" onClick={move} disabled={!pick || saving}>Move booking</Button>
      </DialogFooter>
    </div>
  );
}
