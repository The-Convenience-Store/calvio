import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ArrowDown, ArrowUp, Check, ChevronDown, Copy, ExternalLink, Link2, MapPin, MoreHorizontal, Pencil, Ticket, Code,
  Phone, Plus, Trash2, Video, X,
} from "lucide-react";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card } from "@/ui/card";
import { Checkbox } from "@/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/ui/collapsible";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/ui/dropdown-menu";
import { Input } from "@/ui/input";
import { LinkField } from "@/ui/LinkField";
import { Label } from "@/ui/label";
import { RadioGroup, RadioGroupItem } from "@/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/ui/sheet";
import { Skeleton } from "@/ui/skeleton";
import { Textarea } from "@/ui/textarea";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { cn } from "@/ui/utils";
import { act } from "../api";
import { emailOff } from "../ui/self-host";
import { calendarName, calendarsOf, type Account, type Calendars } from "../calendar/use-setup";
import { EmptyState } from "../ui/HeroArt";
import { copy, linkShared } from "../ui/copy";
import { SeePlans, usePlan } from "../account/PlanCard";
import { EmbedDialog } from "./EmbedDialog";
import { AddressForm, HostPicker, type Hosting, type TeamEvents, type TeamType } from "../teams/TeamHosts";
import { Dialog, DialogContent } from "@/ui/dialog";
import { WaitlistDialog, type Waiting } from "../bookings/Waitlist";
import { Field, QuestionList, fromDraft, toDraft, type Draft } from "./Questions";
import { AFTER_SUMMARY, AfterBookingFields, fromAfterDraft, toAfterDraft } from "./AfterBooking";
import { Switch } from "@/ui/switch";
import { SeeEachOther } from "./SeeEachOther";
import { editorSwitch, writesTo } from "./guests";
import { LOCKS, LOCK_KEYS, type Lock } from "../../server/shared/locks";
import { KINDS, PLACES, START_TIME_CHOICES, sentLocation, startTimeHint, copyText, guestSite, dur, limitText, names, type EventType, type HoursSet, type Location, type Profile, type Question } from "../format";

type OnceLink = { token: string; url: string; event_title: string; created_at: number; used_at: number | null };

/** Every calendar an event type's bookings could go on, plus the one it uses now if that isn't listed. */
function destinations(accounts: Account[], et: EventType | null) {
  const several = accounts.length > 1;
  const all = accounts.flatMap((c) => calendarsOf(c).filter((x) => x.id && x.editable).map((x) => ({ value: c.connection_id + " " + x.id, label: several && c.account && x.name !== c.account ? `${x.name} (${c.account})` : x.name })));
  const w = et?.write_calendar, now = w && w.connection_id + " " + w.calendar_id;
  return now && accounts.length && !all.some((p) => p.value === now) ? [...all, { value: now, label: w.calendar_id }] : all;
}

const PLACE_ICON = { google_meet: Video, zoom: Video, teams: Video, phone: Phone, in_person: MapPin, link: Link2, none: MapPin } as const;

export function EventTypes({ me }: { me: Profile }) {
  const [list, setList] = useState<EventType[] | null>(null);
  const [editing, setEditing] = useState<EventType | "new" | null>(null);
  const [teams, setTeams] = useState<TeamEvents[]>([]);
  const [hours, setHours] = useState<HoursSet[]>([]);
  /** The team being edited for, or null for the owner's own. */
  const [forTeam, setForTeam] = useState<TeamEvents | null>(null);
  const [moving, setMoving] = useState<TeamEvents | null>(null);
  const [deleting, setDeleting] = useState<EventType | null>(null);
  const [links, setLinks] = useState<OnceLink[]>([]);
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [showing, setShowing] = useState<EventType | null>(null);
  const dirty = useRef(false);
  const [discarding, setDiscarding] = useState(false);
  const shut = () => { dirty.current = false; setEditing(null); };
  const back = useRef<HTMLElement | null>(null);
  const close = () => {
    if (!dirty.current) return shut();
    back.current = document.activeElement as HTMLElement | null;
    setDiscarding(true);
  };
  const [revoking, setRevoking] = useState<OnceLink | null>(null);

  const load = () => {
    act<TeamEvents[]>("list_team_events").then(setTeams, (e) => toast.error(e.message));
    act<HoursSet[]>("list_hours").then(setHours, (e) => toast.error(e.message));
    return act<EventType[]>("list_event_types").then(setList, (e) => toast.error(e.message));
  };
  const edit = (et: EventType | "new", team: TeamEvents | null = null) => { setForTeam(team); setEditing(et); };
  const loadLinks = () => act<OnceLink[]>("list_single_use_links").then(setLinks, () => {});
  const loadWaiting = () => act<Waiting[]>("list_waitlist").then(setWaiting, () => {});
  useEffect(() => { load(); loadLinks(); loadWaiting(); }, []);
  const { r: plan, leave } = usePlan(load);
  const limit = plan?.meters?.find((m) => m.meter === "event_types")?.limit ?? null;
  // One a team gave doesn't count towards this person's plan.
  const own = list?.filter((e) => !e.managed).length ?? 0;
  const full = limit !== null && own >= limit;
  const [asked, setAsked] = useState(false);
  const add = () => (full ? setAsked(true) : edit("new"));
  const keep = async (et: EventType) => {
    try {
      const { now_paused } = await act<{ now_paused: string[] }>("update_event_type", { id: et.id, keep_live: true });
      toast.success(et.title + " is live", now_paused.length ? { description: now_paused.join(", ") + (now_paused.length === 1 ? " is" : " are") + " paused instead." } : undefined);
      load();
    } catch (e: any) { toast.error(e.message); }
  };

  const makeLink = async (et: EventType) => {
    try {
      const l = await act<OnceLink>("create_single_use_link", { event_type_id: et.id });
      if (await copyText(l.url)) toast.success("Single-use link copied", { description: "It works for one booking of " + et.title + "." });
      else toast.success("Single-use link made", { description: "Copy it from Single-use links below." });
      loadLinks();
    } catch (e: any) { toast.error(e.message); }
  };
  const revoke = async (l: OnceLink) => {
    try { await act("revoke_single_use_link", { token: l.token }); toast.success("Link revoked"); loadLinks(); } catch (e: any) { toast.error(e.message); }
  };

  const remove = async () => {
    if (!deleting) return;
    try { await act("delete_event_type", { id: deleting.id }); toast.success("Event type deleted"); load(); }
    catch (e: any) { toast.error(e.message); }
    setDeleting(null);
  };

  return (
    <div className="grid gap-8">
      <div role="status" className="empty:hidden">
        {asked && full && (
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-xl bg-accent px-5 py-4 text-accent-foreground">
            <p>{limit ? `Your plan allows ${limit} event ${limit === 1 ? "type" : "types"}. ${plan?.upgrade_url ? "Upgrade to add more, or delete" : "To add another, delete"} ${own > limit ? "some" : "one"}.` : "Your plan doesn't include event types."}</p>
            <SeePlans url={plan?.upgrade_url} onLeave={leave} size="sm" />
          </div>
        )}
      </div>
      {list === null ? <Skeleton className="h-96 rounded-xl" /> : list.length ? (
        <div className="grid grid-cols-1 gap-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-muted-foreground">Meetings people can book with you</p>
            <Button className="h-auto min-h-9 min-w-0 shrink whitespace-normal" onClick={add}><Plus />New event type</Button>
          </div>
          <ul className="divide-y border-y">
            {list.map((et) => <EventRow key={et.id} et={et} path={`/${me.handle}/${et.slug}`} color={me.brand_color} waiting={waiting.filter((w) => w.event_type_id === et.id).length} onWaiting={() => setShowing(et)} onEdit={() => edit(et)} onDelete={et.managed ? undefined : () => setDeleting(et)} onOnce={() => makeLink(et)} onKeep={limit && !et.managed ? () => keep(et) : undefined} />)}
          </ul>
        </div>
      ) : (
        <EmptyState title="Create your first event type" text="An event type is a kind of meeting people can book, like a 30 minute intro call.">
          <Button onClick={add}><Plus />New event type</Button>
        </EmptyState>
      )}

      {list !== null && teams.map((t) => {
        const admin = t.role === "admin";
        return (admin || t.event_types.length > 0) && (
          <section key={t.team_id} aria-labelledby={"team-" + t.team_id} className="grid gap-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="grid min-w-0 gap-1">
                <h2 id={"team-" + t.team_id} className="text-xl font-semibold wrap-anywhere">{t.team}</h2>
                <p className="text-muted-foreground">{t.event_types.length ? "Meetings people can book with your team" : "Share one link for the whole team, or give everyone the same event type"}</p>
              </div>
              {admin && (
                <div className="flex flex-wrap items-center gap-1">
                  <Button variant={list.length ? "outline" : "default"} onClick={() => edit("new", t)}><Plus />New team event type</Button>
                  {t.path && <Button variant="ghost" onClick={() => setMoving(t)}>Change address</Button>}
                </div>
              )}
            </div>
            {t.event_types.length > 0 && (
              <ul className="divide-y border-y">
                {t.event_types.map((et) => <EventRow key={et.id} et={et} path={et.path} color={me.brand_color} hosts={et} onEdit={admin ? () => edit(et, t) : undefined} onDelete={() => setDeleting(et)} />)}
              </ul>
            )}
          </section>
        );
      })}

      <WaitlistDialog et={showing} list={waiting.filter((w) => w.event_type_id === showing?.id)} onClose={() => setShowing(null)} onChange={loadWaiting} />

      <Dialog open={moving !== null} onOpenChange={(o) => !o && setMoving(null)}>
        <DialogContent>{moving && <AddressForm team={moving} onDone={() => { setMoving(null); load(); }} />}</DialogContent>
      </Dialog>

      {!!links.length && (
        <div className="grid gap-3">
          <div className="grid gap-1">
            <h2 className="text-lg font-medium">Single-use links</h2>
            <p className="text-sm text-muted-foreground">Each one books once, then stops working.</p>
          </div>
          <Card className="gap-0 divide-y p-0">
            {links.map((l) => (
              <div key={l.token} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <p className="truncate font-medium">{l.event_title}</p>
                  <p className="text-sm text-muted-foreground">
                    {l.used_at ? "Used " + new Date(l.used_at).toLocaleDateString() : "Made " + new Date(l.created_at).toLocaleDateString() + ", not used yet"}
                  </p>
                </div>
                {!l.used_at && <Button variant="outline" size="sm" onClick={() => copy(l.url, "Link copied")}><Copy />Copy</Button>}
                <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => (l.used_at ? revoke(l) : setRevoking(l))}><X />{l.used_at ? "Remove" : "Revoke"}</Button>
              </div>
            ))}
          </Card>
        </div>
      )}

      <Sheet open={editing !== null} onOpenChange={(o) => !o && close()}>
        <SheetContent className="w-full gap-0 sm:max-w-xl">
          {editing !== null && (
            <EventForm key={editing === "new" ? "new" : editing.id} et={editing === "new" ? null : editing} team={forTeam} me={me} hours={hours} dirty={dirty}
              onCancel={close} onDone={() => { shut(); load(); }} />
          )}
        </SheetContent>
      </Sheet>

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

      <AlertDialog open={revoking !== null} onOpenChange={(o) => !o && setRevoking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke this link for {revoking?.event_title}?</AlertDialogTitle>
            <AlertDialogDescription>Anyone you sent it to can no longer book with it. This can't be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => revoking && revoke(revoking)} variant="destructive">Revoke link</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.title}?</AlertDialogTitle>
            <AlertDialogDescription>{(deleting as TeamType | null)?.mode === "each" ? "Everyone you gave it to loses it, and people can no longer book it. Existing bookings stay." : "People can no longer book it. Existing bookings stay."}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={remove} variant="destructive">Delete event type</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** onEdit is left out for someone who can only share it, and onOnce for a team's. */
function EventRow({ et, path, color, hosts, waiting = 0, onWaiting, onEdit, onDelete, onOnce, onKeep }: { et: EventType; path: string | null; color?: string | null; hosts?: TeamType; waiting?: number; onWaiting?: () => void; onEdit?: () => void; onDelete?: () => void; onOnce?: () => void; onKeep?: () => void }) {
  const url = path === null ? null : (path.startsWith("/team/") ? location.origin : guestSite()) + path;
  const [copied, setCopied] = useState(false);
  const [embedding, setEmbedding] = useState(false);
  const limits = limitText(et);
  const copyLink = async () => {
    if (!url || !(await copy(url, "Link copied"))) return;
    linkShared();
    setCopied(true); setTimeout(() => setCopied(false), 1500);
  };
  const facts = [
    names((et.places ?? [et.location ?? { kind: "none" as const }]).map((l) => PLACES[l.kind]), true), et.seats > 1 && `up to ${et.seats} guests`,
    !!et.requires_approval && "needs approval", !!et.questions.length && (et.questions.length === 1 ? "1 question" : et.questions.length + " questions"), limits,
  ].filter(Boolean).join(", ");
  return (
    <li className={cn("grid gap-x-8 gap-y-2 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-center", (et.hidden || et.paused) && "text-muted-foreground")}>
      <div className="grid min-w-0 content-start gap-1">
        <h2 className="flex flex-wrap items-center gap-2 font-semibold wrap-anywhere">{et.title}{!!et.hidden && <Badge variant="secondary">Hidden</Badge>}{et.paused && <Badge variant="secondary">Paused</Badge>}</h2>
        {url && <a href={url} target="_blank" rel="noreferrer" className="w-fit text-sm wrap-anywhere text-muted-foreground hover:text-foreground hover:underline">
          {url.replace(/^https?:\/\//, "")}
        </a>}
        {et.paused && <p className="text-sm">{et.managed ? "Not taking new bookings while you're suspended from the team." : `Not taking new bookings on ${hosts ? "the team owner's" : "your"} plan.`}</p>}
        {et.managed && <p className="text-sm wrap-anywhere">Managed by {et.managed.team}</p>}
        {!!et.managed?.needs.length && <p className="text-sm wrap-anywhere">To offer this, connect {names(et.managed.needs)}. Then edit it and turn off Hide from your page.</p>}
        {waiting > 0 && <Button variant="link" size="sm" className="h-auto w-fit p-0" onClick={onWaiting} aria-label={`See who is waiting for ${et.title}`}>{waiting === 1 ? "1 person" : waiting + " people"} waiting for a time</Button>}
        {hosts?.mode === "each" && (hosts.hosts.length ? <>
          <p className="text-sm wrap-anywhere">On the pages of {hosts.hosts.map((h, i) => <span key={h.id}>{i ? (i === hosts.hosts.length - 1 ? " and " : ", ") : ""}<a href={h.path} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-foreground">{h.name}</a></span>)}</p>
          {hosts.hosts.filter((h) => h.suspended).map((h) => <p key={h.id} className="text-sm wrap-anywhere">{h.name} is suspended, so theirs takes no bookings.</p>)}
          {hosts.hosts.filter((h) => h.needs).map((h) => <p key={h.id} className="text-sm wrap-anywhere">{h.name} needs to connect {names(h.needs!)} first.</p>)}
        </> : <p className="text-sm">Nobody has this yet</p>)}
        {hosts && hosts.mode !== "each" && <p className="text-sm wrap-anywhere">{hosts.hosts.length ? "Hosted by " + names(hosts.hosts.map((h) => h.name), hosts.mode === "round_robin") : "Nobody hosts this, so it can't be booked"}</p>}
      </div>
      <p className="text-sm"><span className="font-medium">{et.lengths ? names(et.lengths.map((l) => l.minutes).sort((a, b) => a - b).map(String), true) + " minutes" : dur(et.minutes)}</span><span className="block text-muted-foreground">{facts}</span></p>
      <div className="flex flex-wrap items-center gap-1">
        {et.paused ? onKeep && <Button size="sm" variant="outline" className="text-foreground" onClick={onKeep} aria-label={"Keep " + et.title + " live"}>Keep this one live</Button>
          : url && <Button size="sm" variant="outline" onClick={copyLink} aria-label={"Copy link to " + et.title}>{copied ? <Check /> : <Copy />}Copy link</Button>}
        {onEdit && <Button variant="ghost" size="sm" onClick={onEdit} aria-label={"Edit " + et.title}>Edit</Button>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={"More for " + et.title}><MoreHorizontal /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {onEdit && <DropdownMenuItem onSelect={onEdit}><Pencil />Edit</DropdownMenuItem>}
            {url && <DropdownMenuItem asChild><a href={url} target="_blank" rel="noreferrer"><ExternalLink />Open booking page</a></DropdownMenuItem>}
            {!et.paused && onOnce && <DropdownMenuItem onSelect={onOnce}><Ticket />Copy a single-use link</DropdownMenuItem>}
            {url && <DropdownMenuItem onSelect={() => setEmbedding(true)}><Code />Add to your site</DropdownMenuItem>}
            {onEdit && onDelete && <><DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onDelete}><Trash2 />Delete</DropdownMenuItem></>}
          </DropdownMenuContent>
        </DropdownMenu>
        {path !== null && <EmbedDialog path={path} what={et.title} color={color} open={embedding} onOpenChange={setEmbedding} />}
      </div>
    </li>
  );
}

const slugOf = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

function EventForm({ et, team, me, hours, dirty, onCancel, onDone }: {
  et: EventType | null; team: TeamEvents | null; me: Profile; hours: HoursSet[]; dirty: React.RefObject<boolean>; onCancel: () => void; onDone: () => void;
}) {
  const [title, setTitle] = useState(et?.title ?? "");
  const [slug, setSlug] = useState(et?.slug ?? "");
  const slugTouched = useRef(!!et);
  const [minutes, setMinutes] = useState(String(et?.minutes ?? 30));
  // Guests can only choose a length on this person's own. The first is the usual one, picked for them when the page opens.
  const own = !team && !et?.managed;
  const [lengths, setLengths] = useState(et?.lengths?.map((l) => l.minutes) ?? [et?.minutes ?? 30]);
  const usual = own ? lengths[0] ?? 0 : Number(minutes);
  const [description, setDescription] = useState(et?.description ?? "");
  const [loc, setLoc] = useState<Location>(et?.location ?? { kind: "none" });
  /** Every place on this person's own, usual one first. loc is a team's or managed one's. */
  const [spots, setSpots] = useState<Location[]>(et?.places ?? (et?.location ? [et.location] : []));
  // Google Meet is only chosen for the owner's own, as a team's hosts may not all have it.
  const locTouched = useRef(!!et || !!team);
  const wasHosted = team && et ? (et as TeamType) : null;
  const [hosting, setHosting] = useState<Hosting>({ mode: wasHosted?.mode ?? "round_robin", ids: wasHosted?.hosts.map((h) => h.id) ?? [] });
  const each = !!team && hosting.mode === "each";
  const [locks, setLocks] = useState<Lock[]>(wasHosted?.locked ?? ["title", "minutes"]);
  /** What the team's admin locked on this person's copy. */
  const allowed = team ? team.places : et?.managed?.places ?? null;
  const fixed = (k: Lock) => !!et?.managed?.locked.includes(k);
  const losing = wasHosted?.mode === "each" ? wasHosted.hosts.filter((h) => !hosting.ids.includes(h.id)).map((h) => h.name) : [];
  const [taking, setTaking] = useState(false);
  const [meet, setMeet] = useState(true);
  const [zoom, setZoom] = useState(true);
  // null: this server has no Microsoft app, so Teams isn't offered and there's nothing to connect.
  const [teams, setTeams] = useState<boolean | null>(true);
  const [qs, setQs] = useState<Draft[]>((et?.questions ?? []).map(toDraft));
  const noticeInHours = !!et?.min_notice && et.min_notice % 60 === 0;
  const [every, setEvery] = useState<number[]>(et?.repeats?.every ?? []);
  const [most, setMost] = useState(String(et?.repeats?.max ?? 8));
  const [limits, setLimits] = useState({
    buffer_before: String(et?.buffer_before || ""), buffer_after: String(et?.buffer_after || ""),
    min_notice: String(et?.min_notice ? (noticeInHours ? et.min_notice / 60 : et.min_notice) : ""), notice_unit: noticeInHours ? "60" : "1",
    max_days_ahead: String(et?.max_days_ahead || ""), daily_cap: String(et?.daily_cap || ""), week_cap: String(et?.week_cap || ""), month_cap: String(et?.month_cap || ""),
  });
  const [startEvery, setStartEvery] = useState<"length" | "15" | "30">(et?.start_every === 15 ? "15" : et?.start_every === 30 ? "30" : "length");
  const start_every = startEvery === "15" ? 15 : startEvery === "30" ? 30 : null;
  const [hoursId, setHoursId] = useState(et?.hours_id ?? "first");
  /** Hours before the start, or null for any time. */
  const [change, setChange] = useState<string | null>(et?.change_hours ? String(et.change_hours) : null);
  const changeText = change === null ? "Any time before" : change === "1" ? "1 hour before" : `${change || 0} hours before`;
  /** How often a guest can move one booking, or null for any number of times. */
  const [moves, setMoves] = useState<string | null>(et?.max_moves ? String(et.max_moves) : null);
  const [approval, setApproval] = useState(!!et?.requires_approval);
  const [hidden, setHidden] = useState(!!et?.hidden);
  const [waitlist, setWaitlist] = useState(!!et?.waitlist);
  const [seats, setSeats] = useState(et && et.seats > 1 ? String(et.seats) : "");
  const [guestsOff, setGuestsOff] = useState(!!et?.guests_off);
  const [hideGuests, setHideGuests] = useState(!!et?.hide_guests);
  const [confirm, setConfirm] = useState(et?.confirm_hours ? String(et.confirm_hours) : "none");
  const [release, setRelease] = useState(et?.release_hours ? String(et.release_hours) : "none");
  // The guest needs at least two hours between the email that asks and the deadline.
  const releases = [...new Set(["2", "4", "12", "24", ...(release === "none" ? [] : [release])])].filter((h) => +h <= +confirm - 2).sort((a, b) => +a - +b);
  const frees = releases.includes(release) ? release : "none";
  const [warned, setWarned] = useState(false);
  const [after, setAfter] = useState(() => toAfterDraft(et?.after_booking));
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [listed, setListed] = useState(false);
  const wasGoing = et?.write_calendar ? et.write_calendar.connection_id + " " + et.write_calendar.calendar_id : "default";
  const [goes, setGoes] = useState(wasGoing);
  const places = destinations(accounts, et);
  const first = accounts.find((c) => c.gets_new_bookings), picked = accounts.find((c) => goes.startsWith(c.connection_id + " "));
  const meets = (k: Location["kind"]) => own ? spots.some((l) => l.kind === k) : loc.kind === k;
  const phoneOnly = own ? spots.length === 1 && spots[0].kind === "phone" : loc.kind === "phone";
  const needs = [meets("google_meet") && { provider: "google", text: "Google Meet links only come from Google, so these bookings go on your Google calendar." },
    meets("teams") && { provider: "outlook", text: "Teams links only come from Outlook, so these bookings go on your Outlook calendar." }].filter((n) => !!n);
  // All of a run is booked at once, for one guest, with one person.
  const canRepeat = !approval && !(+seats > 1);
  // Guests can't move a request or a shared time, so there is nothing to limit.
  const moveLimit = canRepeat ? moves : null;
  const [saving, setSaving] = useState(false);
  // Location only counts once the owner picks one: new forms switch to Google Meet on their own.
  const snapshot = JSON.stringify([title, slug, minutes, lengths, description, locTouched.current && [loc, spots], qs, limits, startEvery, hoursId, change, moves, approval, hidden, seats, guestsOff, hideGuests, confirm, frees, after, goes, hosting, locks, every, most, waitlist]);
  const start = useRef(snapshot);
  dirty.current = snapshot !== start.current;

  // Google Meet needs Google Calendar to make the meeting. New event types default to it when it's connected.
  useEffect(() => {
    // A team's hosts use their own accounts, which the server checks when it's saved.
    if (team) return;
    act<Calendars>("list_calendars").then((st) => {
      setMeet(st.meet_ready);
      if (st.meet_ready && !locTouched.current) setSpots([{ kind: "google_meet" }]);
      setTeams(st.can_connect.outlook ? st.teams_ready : null);
      setAccounts(st.calendars);
      setListed(true);
    }, () => {});
    act<{ connected: boolean; needs_reconnect?: boolean; }>("zoom_status").then((st) => { setZoom(st.connected && !st.needs_reconnect); }, () => {});
  }, []);

  const setLimit = (k: keyof typeof limits) => (e: React.ChangeEvent<HTMLInputElement>) => setLimits({ ...limits, [k]: e.target.value });

  /** asked counts the questions below already answered. */
  const save = async (e?: React.FormEvent, asked = 0) => {
    e?.preventDefault();
    if (asked < 1 && frees !== "none" && !et?.release_hours) return setWarned(true);
    if (asked < 2 && losing.length) return setTaking(true);
    const location = sentLocation(loc);
    if (team && !hosting.ids.length) return void toast.error(each ? "Choose at least one person." : "Choose at least one host.");
    if (!usual) return void toast.error("Choose at least one length.");
    const args: Record<string, unknown> = {
      title, slug, minutes: usual, ...(own ? { lengths: lengths.map((n) => ({ minutes: n })) } : {}), description, location: own ? spots : location,
      questions: qs.map(fromDraft),
      buffer_before: Number(limits.buffer_before || 0), buffer_after: Number(limits.buffer_after || 0),
      min_notice: Number(limits.min_notice || 0) * Number(limits.notice_unit), max_days_ahead: Number(limits.max_days_ahead || 0), daily_cap: Number(limits.daily_cap || 0), week_cap: Number(limits.week_cap || 0), month_cap: Number(limits.month_cap || 0),
      ...(fixed("limits") ? {} : { start_every }), ...(!team && hours.length >= 2 ? { hours_id: hoursId } : {}),
      change_hours: change === null ? null : Number(change),
      max_moves: moveLimit === null ? null : Number(moveLimit),
      requires_approval: approval, hidden, ...(me.colleague_guests === "on" ? { guests_off: guestsOff } : {}), seats: Number(seats || 1), hide_guests: hideGuests, repeats: every.length && canRepeat ? { every, max: Number(most) } : null, after_booking: fromAfterDraft(after),
      // Only a new choice is sent, as it's checked with the calendar.
      ...(goes !== wasGoing ? { write_calendar: goes === "default" ? null : { connection_id: goes.split(" ")[0], calendar_id: goes.slice(goes.indexOf(" ") + 1) } } : {}),
      ...(!team && (me.emails === "on" || !waitlist) ? { waitlist: waitlist && !(+seats > 1) } : {}),
      ...(me.emails === "on" || confirm === "none" ? { confirm_hours: confirm === "none" ? null : Number(confirm) } : {}),
      ...(me.email_results === "on" || frees === "none" ? { release_hours: frees === "none" ? null : Number(frees) } : {}),
      ...(team ? { host_ids: hosting.ids, mode: hosting.mode, ...(each ? { locked: locks } : {}), ...(et ? {} : { team_id: team.team_id }) } : {}),
    };
    // Left out rather than sent back as they are, since only the admin can change them.
    for (const k of et?.managed?.locked ?? []) for (const f of LOCKS[k][1]) delete args[f];
    setSaving(true);
    try {
      await (et ? act("update_event_type", { id: et.id, ...args }) : act("create_event_type", args));
      toast.success(et ? "Changes saved" : "Event type created");
      onDone();
    } catch (err: any) { toast.error(err.message); }
    setSaving(false);
  };

  const limitsSummary = limitText({ ...(et ?? ({} as EventType)), buffer_before: +limits.buffer_before || 0, buffer_after: +limits.buffer_after || 0,
    min_notice: (+limits.min_notice || 0) * +limits.notice_unit, max_days_ahead: +limits.max_days_ahead || 0, start_every, daily_cap: +limits.daily_cap || 0, week_cap: +limits.week_cap || 0, month_cap: +limits.month_cap || 0 });

  return (
    <form onSubmit={save} className="flex h-full min-h-0 flex-col">
      <SheetHeader className="border-b p-6">
        <SheetTitle className="text-xl">{et ? "Edit " + et.title : team ? "New team event type" : "New event type"}</SheetTitle>
        <SheetDescription>{et?.managed ? et.managed.team + " manages this. Changes apply to new bookings." : each && et ? "Changes to what you locked reach everyone at once." : et ? "Changes apply to new bookings." : team ? "A kind of meeting people can book with your team." : "A kind of meeting people can book with you."}</SheetDescription>
      </SheetHeader>

      <div className="grid flex-1 grid-cols-1 content-start gap-6 overflow-y-auto p-6">
        <div className={cn("grid gap-4", !own && "sm:grid-cols-[1fr_9rem]")}>
          <Fixed on={fixed("title")}><Field label="Title" id="title">
            <Input id="title" required maxLength={100} value={title} placeholder="Intro call" autoFocus
              onChange={(e) => { setTitle(e.target.value); if (!slugTouched.current) setSlug(slugOf(e.target.value)); }} />
          </Field></Fixed>
          {own ? <Lengths value={lengths} onChange={setLengths} group={+seats > 1} /> : <Fixed on={fixed("minutes")}><Field label="Length in minutes" id="minutes">
            <Input id="minutes" type="number" min={5} max={480} step={5} required value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          </Field></Fixed>}
        </div>

        <Field label="Link" id="slug" hint={!each ? undefined : et ? "Used for people you add. Everyone who has it keeps their own link." : "Everyone gets it under their own address."}>
          <LinkField id="slug" prefix={location.host + (each ? "/…" : team ? (team.path ?? "/team/…") : "/" + me.handle) + "/"} required pattern="[a-z0-9][a-z0-9\-]{0,40}" title="Lowercase letters, digits and dashes" value={slug}
            onChange={(e) => { slugTouched.current = true; setSlug(e.target.value); }} />
        </Field>

        {team && <HostPicker teamId={team.team_id} known={wasHosted?.hosts ?? []} isNew={!et} value={hosting} onChange={setHosting} />}
        {each && (
          <fieldset className="grid gap-3">
            <legend className="mb-3 text-sm font-medium">What members can't change</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {LOCK_KEYS.map((k) => (
                <label key={k} className="flex items-center gap-3 text-sm"><Checkbox checked={locks.includes(k)} onCheckedChange={(on) => setLocks(on ? [...locks, k] : locks.filter((x) => x !== k))} />{LOCKS[k][0]}</label>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">When you change these, everyone's copy changes too. The rest is copied once, and then it's theirs to change.</p>
          </fieldset>
        )}

        <Fixed on={fixed("description")}><Field label="Description" id="description" hint="Shown on the booking page. Optional.">
          <Textarea id="description" rows={3} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field></Fixed>

        {own ? <Places value={spots} onChange={(v) => { locTouched.current = true; setSpots(v); }} ready={{ google_meet: meet, zoom, teams: !!teams }} hide={teams === null ? "teams" : undefined} group={+seats > 1} />
        : <Fixed on={fixed("location")}><div className="grid grid-cols-1 gap-3">
          <Label>Location</Label>
          <Select value={loc.kind} onValueChange={(k) => { locTouched.current = true; setLoc({ ...loc, kind: k as Location["kind"] }); }}>
            <SelectTrigger className="w-full" aria-label="Location"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(PLACES).filter(([v]) => !allowed || allowed.includes(v) || v === loc.kind).filter(([v]) => v !== "teams" || teams !== null || et?.location?.kind === "teams").map(([v, label]) => {
                const Icon = PLACE_ICON[v as Location["kind"]];
                return <SelectItem key={v} value={v} disabled={(v === "google_meet" && !meet) || (v === "zoom" && !zoom && et?.location?.kind !== "zoom") || (v === "teams" && !teams && et?.location?.kind !== "teams")}><Icon />{label}</SelectItem>;
              })}
            </SelectContent>
          </Select>
          {!fixed("location") && allowed && <p className="text-sm text-muted-foreground">Your team chose where it can meet.</p>}
          {!fixed("location") && !meet && <p className="text-sm text-muted-foreground">Google Meet needs Google Calendar. Connect it under Hours.</p>}
          {!fixed("location") && !zoom && <p className="text-sm text-muted-foreground">Zoom needs your Zoom account. Connect it under Settings.</p>}
          {!fixed("location") && teams === false && <p className="text-sm text-muted-foreground">Microsoft Teams needs an Outlook work or school calendar. Connect it under Hours.</p>}
          {loc.kind === "zoom" && <p className="text-sm text-muted-foreground">Each booking gets its own Zoom meeting. Guests get the link once they book.</p>}
          {loc.kind === "phone" && (
            <div className="grid gap-3 rounded-lg border bg-muted/30 p-4">
              <RadioGroup value={loc.caller ?? "owner"} onValueChange={(c) => setLoc({ ...loc, caller: c as "owner" | "guest" })} aria-label="Who calls">
                <label className="flex items-center gap-2 text-sm"><RadioGroupItem value="owner" />{team ? "The host calls" : "I call"} the guest. They give their number when booking.</label>
                <label className="flex items-center gap-2 text-sm"><RadioGroupItem value="guest" />The guest calls {team ? "us" : "me"}.</label>
              </RadioGroup>
              {loc.caller === "guest" && (
                <Field label={team ? "Phone number" : "Your phone number"} id="loc_number">
                  <Input id="loc_number" type="tel" maxLength={30} required autoComplete="tel" value={loc.number ?? ""} onChange={(e) => setLoc({ ...loc, number: e.target.value })} />
                </Field>
              )}
            </div>
          )}
          {loc.kind === "in_person" && (
            <Field label="Address" id="loc_address">
              <Textarea id="loc_address" rows={2} maxLength={300} required value={loc.address ?? ""} onChange={(e) => setLoc({ ...loc, address: e.target.value })} />
            </Field>
          )}
          {loc.kind === "link" && (
            <Field label="Meeting link" id="loc_url" hint="Guests get this link once they book.">
              <Input id="loc_url" type="url" maxLength={500} required value={loc.url ?? ""} onChange={(e) => setLoc({ ...loc, url: e.target.value })} />
            </Field>
          )}
        </div></Fixed>}

        {!team && hours.length >= 2 && (
          <Field label="Hours" id="hours_id">
            <Select value={hoursId} onValueChange={setHoursId}>
              <SelectTrigger id="hours_id" className="w-full" aria-label="Hours"><SelectValue /></SelectTrigger>
              <SelectContent>
                {hours.map((h) => <SelectItem key={h.id} value={h.id}>{h.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
        )}

        {places.length > 1 && (
          <div className="grid grid-cols-1 gap-3">
            <Label htmlFor="goes">Add new bookings to</Label>
            <Select value={goes} onValueChange={setGoes}>
              <SelectTrigger id="goes" className="w-full min-w-0 [&>span]:truncate"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="default">Default{first ? ` (${calendarName(first) ?? first.account})` : ""}</SelectItem>
                {places.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
              </SelectContent>
            </Select>
            {picked && needs.filter((n) => n.provider !== picked.provider).map((n) => <p key={n.provider} className="text-sm text-muted-foreground">{n.text}</p>)}
          </div>
        )}

        <Section title="Booking questions" summary={qs.length ? (qs.length === 1 ? "1 question" : qs.length + " questions") : "Name and email only"} open={qs.length > 0} fixed={fixed("questions")}>
          <p className="text-sm text-muted-foreground">Guests always give their name and email. Add up to 10 more questions.</p>
          <QuestionList qs={qs} setQs={setQs} kinds={["short", "long", "phone", "choice", "many"]} />
        </Section>

        <Section title="Booking limits" summary={limitsSummary || "None set"} open={!!limitsSummary} fixed={fixed("limits")}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Start times" id="start_every" hint={startTimeHint(startEvery) || undefined}>
                <Select value={startEvery} onValueChange={(v) => setStartEvery(v as "length" | "15" | "30")} disabled={fixed("limits")}>
                  <SelectTrigger id="start_every" className="w-full" aria-label="Start times"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {START_TIME_CHOICES.map((choice) => <SelectItem key={choice.value} value={choice.value}>{choice.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <NumField id="buffer_before" label="Free time before" hint="Minutes kept clear before each meeting." max={240} value={limits.buffer_before} onChange={setLimit("buffer_before")} />
            <NumField id="buffer_after" label="Free time after" hint="Minutes kept clear after each meeting." max={240} value={limits.buffer_after} onChange={setLimit("buffer_after")} />
            <Field label="Minimum notice" id="min_notice" hint="How soon before a meeting people can still book.">
              <div className="flex gap-2">
                <Input id="min_notice" type="number" min={0} max={43200} placeholder="0" inputMode="numeric" value={limits.min_notice} onChange={setLimit("min_notice")} />
                <Select value={limits.notice_unit} onValueChange={(u) => setLimits({ ...limits, notice_unit: u })}>
                  <SelectTrigger className="w-28" aria-label="Notice unit"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="1">minutes</SelectItem><SelectItem value="60">hours</SelectItem></SelectContent>
                </Select>
              </div>
            </Field>
            <NumField id="max_days_ahead" label="Days ahead" hint="How far ahead people can book. Leave empty for no limit." max={730} value={limits.max_days_ahead} onChange={setLimit("max_days_ahead")} />
            <NumField id="daily_cap" label="Bookings per day" hint="Most of these meetings in one day. Leave empty for no limit." max={100} placeholder="No limit" value={limits.daily_cap} onChange={setLimit("daily_cap")} />
            <NumField id="week_cap" label="Bookings per week" hint="Weeks start on Monday. Leave empty for no limit." max={700} placeholder="No limit" value={limits.week_cap} onChange={setLimit("week_cap")} />
            <NumField id="month_cap" label="Bookings per month" hint="Calendar months. Leave empty for no limit." max={3100} placeholder="No limit" value={limits.month_cap} onChange={setLimit("month_cap")} />
          </div>
        </Section>

        <Section title="Late changes" summary={changeText} open={change !== null || moveLimit !== null} fixed={fixed("limits")}>
          <Field label="Guests can cancel or move until" id="change" hint={team ? "After that, only the host can" : "After that, only you can"}>
            <Select value={change === null ? "any" : "hours"} onValueChange={(v) => setChange(v === "any" ? null : change ?? "24")}>
              <SelectTrigger id="change" className="w-full"><SelectValue>{changeText}</SelectValue></SelectTrigger>
              <SelectContent><SelectItem value="any">Any time before</SelectItem><SelectItem value="hours">A number of hours before</SelectItem></SelectContent>
            </Select>
            {change !== null && <Input type="number" min={1} max={720} required inputMode="numeric" aria-label="Hours before" value={change} onChange={(e) => setChange(e.target.value)} />}
          </Field>
          {canRepeat && <Field label="Guests can move a booking" id="moves">
            <Select value={moves === null ? "any" : "times"} onValueChange={(v) => setMoves(v === "any" ? null : moves ?? "2")}>
              <SelectTrigger id="moves" className="w-full"><SelectValue>{moves === null ? "As often as they like" : "A number of times"}</SelectValue></SelectTrigger>
              <SelectContent><SelectItem value="any">As often as they like</SelectItem><SelectItem value="times">A number of times</SelectItem></SelectContent>
            </Select>
            {moves !== null && <Input type="number" min={1} max={10} required inputMode="numeric" aria-label="Number of times" value={moves} onChange={(e) => setMoves(e.target.value)} />}
          </Field>}
        </Section>

        {(!team || each) && <Section title="Repeat bookings" summary={every.length && canRepeat ? `Up to ${most} meetings in one go` : "One meeting at a time"} open={every.length > 0} fixed={fixed("repeats")}>
          {!canRepeat ? <p className="text-sm text-muted-foreground">Guests can't repeat a meeting you approve or one that several guests share.</p> : <>
            <fieldset className="grid gap-3">
              <legend className="mb-3 text-sm font-medium">Let guests book the same time</legend>
              {[1, 2, 4].map((n) => <label key={n} className="flex items-center gap-3 text-sm"><Checkbox checked={every.includes(n)} onCheckedChange={(on) => setEvery(on ? [...every, n].sort((a, b) => a - b) : every.filter((x) => x !== n))} />{n === 1 ? "Every week" : `Every ${n} weeks`}</label>)}
            </fieldset>
            {every.length > 0 && <Field label="Most meetings in one go" id="most" hint={+limits.max_days_ahead > 0 ? `From 2 to 26. Guests only book ${limits.max_days_ahead} days ahead, so a run can't go past that.` : "From 2 to 26."}>
              <Input id="most" type="number" min={2} max={26} required inputMode="numeric" value={most} onChange={(e) => setMost(e.target.value)} />
            </Field>}
          </>}
        </Section>}

        {!team && <Section title="Waitlist" summary={waitlist && !(+seats > 1) ? "On" : "Off"} open={waitlist}>
          <div className="flex items-start justify-between gap-6">
            <div className="grid gap-1">
              <Label htmlFor="waitlist">Tell guests when a time opens up</Label>
              <p id="waitlist_hint" className="text-sm text-muted-foreground">{me.emails !== "on" ? emailOff.waitlist : +seats > 1 ? "This only works with one guest per time." : hidden ? "Guests can't join while this is hidden from your page." : "Guests who find no time leave their email and the days that work. They're told one at a time, 30 minutes apart, and the time isn't held."}</p>
            </div>
            <Switch id="waitlist" aria-describedby="waitlist_hint" checked={waitlist && !(+seats > 1)} onCheckedChange={setWaitlist} disabled={(me.emails !== "on" && !waitlist) || +seats > 1} />
          </div>
        </Section>}

        <Section title="Ask guests to confirm" summary={confirm === "none" ? "Not asked" : confirm + " hours before"} open={confirm !== "none"} fixed={fixed("confirm")}>
          <Field label="When to ask" id="confirm" hint={me.emails === "on" ? "Guests get an email with a button to say they're coming, and you see who has. People who already booked are asked too." : emailOff.confirm}>
            <Select value={confirm} onValueChange={setConfirm} disabled={me.emails !== "on"}>
              <SelectTrigger id="confirm" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Don't ask</SelectItem>
                {[...new Set(["4", "24", "48", "72", ...(confirm === "none" ? [] : [confirm])])].sort((a, b) => +a - +b).map((h) => <SelectItem key={h} value={h}>{h} hours before</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          {confirm !== "none" && (
            <Field label="If they don't answer" id="release" hint={me.email_results !== "on" ? emailOff.release : +confirm < 4 ? "Ask at least 4 hours before to free the time." : "You and your guest are both warned first. If we can't be sure our emails reached them, the meeting stays."}>
              <Select value={frees} onValueChange={setRelease} disabled={me.email_results !== "on" || (!releases.length && frees === "none")}>
                <SelectTrigger id="release" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Keep the meeting</SelectItem>
                  {releases.map((h) => <SelectItem key={h} value={h}>Cancel it {h} hours before</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          )}
        </Section>

        <Section title="After booking" summary={AFTER_SUMMARY[after.kind]} open={after.kind !== "usual"} fixed={fixed("after_booking")}>
          <AfterBookingFields d={after} set={setAfter} approval={approval} et={{ slug: slug || "intro", minutes: usual || 30 }} />
        </Section>

        <Section title="Who can book" summary={[+seats > 1 && "Up to " + seats + " guests", hidden && "Hidden", approval && (team ? "the host approves each booking" : "you approve each booking")].filter(Boolean).join(", ") || "Anyone with the link"} open={hidden || approval || +seats > 1}>
          {(!team || each) && <Fixed on={fixed("seats")}><NumField id="seats" label="Guests per time" hint="For workshops and classes. Leave empty for one guest. Guests share one calendar event and meeting." max={100} value={seats} onChange={(e) => setSeats(e.target.value)}
            disabled={own && !(+seats > 1) && (spots.length > 1 || lengths.length > 1)} /></Fixed>}
          {(() => {
            const provider = writesTo(accounts, goes === "default" ? undefined : picked?.connection_id, own ? spots[0]?.kind : loc.kind)?.provider, kind = editorSwitch({ seats: +seats, team: !!team, listed, provider });
            return kind && <SeeEachOther invites={kind === "switch"} hide={hideGuests} onChange={setHideGuests} />;
          })()}
          {me.colleague_guests === "on" && <Fixed on={fixed("limits")}><div className="flex items-start justify-between gap-4">
            <div className="grid gap-1">
              <Label htmlFor="guests_off">Guests can add others</Label>
              <p id="guests_off_hint" className="text-sm text-muted-foreground">{phoneOnly ? "Not on phone calls. The calendar note holds the guest's number" : "Up to 10 emails. One booking"}</p>
            </div>
            <Switch id="guests_off" aria-describedby="guests_off_hint" checked={!phoneOnly && !guestsOff} onCheckedChange={(on) => setGuestsOff(!on)} disabled={phoneOnly} />
          </div></Fixed>}
          {!each && <div className="flex items-start justify-between gap-4">
            <div className="grid gap-1">
              <Label htmlFor="hidden">Hide from {team ? "the team's" : "your"} page</Label>
              <p className="text-sm text-muted-foreground">It won't show on {team ? "the team's" : "your"} public page. Its link{team ? " still works" : " and single-use links still work"}.</p>
            </div>
            <Switch id="hidden" checked={hidden} onCheckedChange={setHidden} />
          </div>}
          <Fixed on={fixed("approval")}><div className="flex items-start justify-between gap-4">
            <div className="grid gap-1">
              <Label htmlFor="requires_approval">Approve each booking</Label>
              <p className="text-sm text-muted-foreground">Guests send a request. The time is held until {team ? "the host approves or declines" : "you approve or decline"} it.</p>
            </div>
            <Switch id="requires_approval" checked={approval} onCheckedChange={setApproval} />
          </div></Fixed>
        </Section>
      </div>

      <SheetFooter className="flex-row flex-wrap justify-end gap-2 border-t p-4 *:h-auto *:min-h-9 *:max-w-full *:whitespace-normal">
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={saving}>{et ? "Save changes" : "Create event type"}</Button>
      </SheetFooter>

      <AlertDialog open={warned} onOpenChange={setWarned}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel meetings automatically?</AlertDialogTitle>
            <AlertDialogDescription>If a guest hasn't confirmed {frees} hours before, their meeting is cancelled and the time opens up. Someone who missed our emails could lose their meeting. This applies to new bookings only, and you can turn it off any time.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back</AlertDialogCancel>
            <AlertDialogAction onClick={() => save(undefined, 1)}>Turn it on</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={taking} onOpenChange={setTaking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Take this away from {names(losing)}?</AlertDialogTitle>
            <AlertDialogDescription>People can no longer book it with them. Their bookings stay.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back</AlertDialogCancel>
            <AlertDialogAction onClick={() => save(undefined, 2)}>Save changes</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}

/** Every length guests can pick from, usual one first. */
// The server takes several lengths or places only with one guest per time.
const ONE_GUEST = "This only works with one guest per time.";

function Lengths({ value, onChange, group }: { value: number[]; onChange: (v: number[]) => void; group: boolean }) {
  const [rows, setRows] = useState(() => [...new Set([15, 30, 45, 60, ...value])]);
  const [adding, setAdding] = useState(false);
  const shut = group && value.length > 0;
  const add = (box: HTMLInputElement) => {
    const n = Number(box.value);
    if (box.value && !box.reportValidity()) return;
    setAdding(false);
    if (!n) return;
    setRows([...new Set([...rows, n])]);
    if (!value.includes(n)) onChange([...value, n]);
  };
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-1 text-sm font-medium">Length</legend>
      <p className="text-sm text-muted-foreground">Tick every length you offer. Guests pick one when they book.</p>
      {shut && <p className="text-sm text-muted-foreground">{ONE_GUEST}</p>}
      {[...rows].sort((a, b) => a - b).map((n) => (
        <label key={n} className="flex items-center gap-3 text-sm"><Checkbox checked={value.includes(n)} disabled={(shut || value.length >= 8) && !value.includes(n)} onCheckedChange={(on) => onChange(on ? [...value, n] : value.filter((x) => x !== n))} />{n} minutes</label>
      ))}
      {adding
        ? <Input type="number" min={5} max={480} step={1} autoFocus aria-label="Length in minutes" placeholder="Minutes" className="w-32" onBlur={(e) => add(e.target)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(e.currentTarget); } }} />
        : <Button type="button" variant="outline" size="sm" className="justify-self-start" disabled={shut || value.length >= 8} onClick={() => setAdding(true)}><Plus />Another length</Button>}
    </fieldset>
  );
}

const NOT_READY: Partial<Record<Location["kind"], string>> = { google_meet: "Google Meet needs Google Calendar. Connect it under Hours.", zoom: "Connect Zoom under Settings first.", teams: "Needs an Outlook work or school calendar." };

/** Every place guests can pick from, usual one first. */
function Places({ value, onChange, ready, hide, group }: { value: Location[]; onChange: (v: Location[]) => void; ready: Partial<Record<Location["kind"], boolean>>; hide?: Location["kind"]; group: boolean }) {
  const shut = group && value.length > 0;
  // What was typed comes back when a place is unticked by mistake.
  const typed = useRef<Partial<Record<Location["kind"], Location>>>({});
  const tick = (kind: Location["kind"], on: boolean) => {
    const cur = value.find((l) => l.kind === kind);
    if (cur) typed.current[kind] = cur;
    onChange(on ? [...value, typed.current[kind] ?? (kind === "phone" ? { kind, caller: "owner" } : { kind })] : value.filter((l) => l !== cur));
  };
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-1 text-sm font-medium">Where you meet</legend>
      <p className="text-sm text-muted-foreground">Tick every place that works. Guests pick one when they book.</p>
      {shut && <p className="text-sm text-muted-foreground">{ONE_GUEST}</p>}
      {(["in_person", "google_meet", "zoom", "teams", "phone", "link"] as const).map((kind) => {
        const l = value.find((x) => x.kind === kind), off = ready[kind] === false;
        const set = (patch: Partial<Location>) => onChange(value.map((x) => (x === l ? { ...x, ...patch } : x)));
        if (kind === hide && !l) return null;
        return (
          <div key={kind} className="grid gap-3">
            <label className="flex items-center gap-3 text-sm"><Checkbox checked={!!l} disabled={(off || shut) && !l} onCheckedChange={(on) => tick(kind, on === true)} />{kind === "link" ? "Your own link" : PLACES[kind]}</label>
            {off && <p className="pl-7 text-sm text-muted-foreground">{NOT_READY[kind]}</p>}
            {l && kind === "in_person" && <div className="grid gap-3 pl-7">
              <Field label="Area" id="loc_area" hint="Guests see this before they book."><Input id="loc_area" maxLength={80} value={l.area ?? ""} onChange={(e) => set({ area: e.target.value })} /></Field>
              <Field label="Address" id="loc_address" hint="Only booked guests see this."><Input id="loc_address" maxLength={300} required value={l.address ?? ""} onChange={(e) => set({ address: e.target.value })} /></Field>
            </div>}
            {l && kind === "phone" && <div className="grid gap-3 pl-7">
              <RadioGroup value={l.caller ?? "owner"} onValueChange={(c) => set({ caller: c as "owner" | "guest" })} aria-label="Who calls">
                <label className="flex items-center gap-2 text-sm"><RadioGroupItem value="owner" />I call the guest</label>
                <label className="flex items-center gap-2 text-sm"><RadioGroupItem value="guest" />The guest calls me</label>
              </RadioGroup>
              {l.caller === "guest" && <Field label="Your phone number" id="loc_number"><Input id="loc_number" type="tel" maxLength={30} required autoComplete="tel" value={l.number ?? ""} onChange={(e) => set({ number: e.target.value })} /></Field>}
            </div>}
            {l && kind === "link" && <div className="pl-7"><Field label="Meeting link" id="loc_url" hint="Guests get this link once they book."><Input id="loc_url" type="url" maxLength={500} required value={l.url ?? ""} onChange={(e) => set({ url: e.target.value })} /></Field></div>}
          </div>
        );
      })}
    </fieldset>
  );
}

function NumField({ id, label, hint, max, placeholder = "0", value, onChange, disabled }: { id: string; label: string; hint: string; max: number; placeholder?: string; value: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; disabled?: boolean }) {
  return (
    <Field label={label} id={id} hint={disabled ? "Several lengths or places only work with one guest per time." : hint}>
      <Input disabled={disabled} id={id} type="number" min={0} max={max} placeholder={placeholder} inputMode="numeric" value={value} onChange={onChange} />
    </Field>
  );
}

/** Something only the team's admin can change, when on. */
function Fixed({ on, children }: { on: boolean; children: React.ReactNode }) {
  return on ? <fieldset disabled className="grid min-w-0 content-start gap-2">{children}<p className="text-sm text-muted-foreground">Your team admin set this.</p></fieldset> : <>{children}</>;
}

function Section({ title, summary, open, fixed = false, children }: { title: string; summary: string; open: boolean; fixed?: boolean; children: React.ReactNode }) {
  return (
    <Collapsible defaultOpen={open} className="group/s rounded-lg border">
      <CollapsibleTrigger className="flex w-full items-center gap-3 px-4 py-3 text-left">
        <span className="font-medium">{title}</span>
        <span className="truncate text-sm text-muted-foreground">{summary}</span>
        <ChevronDown className="ml-auto size-4 shrink-0 transition-transform group-data-[state=open]/s:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="grid gap-4 border-t px-4 py-4"><Fixed on={fixed}>{children}</Fixed></CollapsibleContent>
    </Collapsible>
  );
}
