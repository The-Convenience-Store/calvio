import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Plus, TriangleAlert, CalendarDays } from "lucide-react";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/ui/dropdown-menu";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { RadioGroup, RadioGroupItem } from "@/ui/radio-group";
import { Skeleton } from "@/ui/skeleton";
import { Textarea } from "@/ui/textarea";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { GoogleCalendarLogo, OutlookLogo } from "../ui/calendar-logos";
import { act, config } from "../api";
import { CloudSteps, GoogleGuide, NotReady, SETTINGS } from "../ui/self-host";
import { calendarName, calendarsOf, type Account, type Calendars as All } from "./use-setup";

const KIND = {
  google: { name: "Google Calendar", start: "/oauth/google/start", set: "set_calendars", disconnect: "disconnect_calendar",
    broken: "Google stopped letting us in, so guests see no times. Reconnect to fix it.",
    lose: "Its busy times will stop blocking bookings, and new bookings won't go on it." },
  outlook: { name: "Outlook", start: "/oauth/microsoft/start", set: "set_outlook_calendars", disconnect: "disconnect_outlook",
    broken: "Microsoft stopped letting us in, so guests see no times. Reconnect to fix it.",
    lose: "Its busy times will stop blocking bookings, and new bookings won't go on it. Microsoft Teams links need an Outlook account connected." },
  caldav: { name: "iCloud or other CalDAV", start: "", set: "set_caldav_calendars", disconnect: "disconnect_caldav",
    broken: "The app password stopped working, so guests see no times. Reconnect with a new one.",
    lose: "Its busy times will stop blocking bookings, new bookings won't go on it, and we forget the app password." },
} as const;
const KINDS = Object.keys(KIND) as (keyof typeof KIND)[];
const titleOf = (c: Account) => c.account ?? KIND[c.provider].name;

/** Every calendar account the owner connected, and which one gets new bookings. */
export function Calendars() {
  const [all, setAll] = useState<All | null>(null);
  const [login, setLogin] = useState<{ server_url: string; username: string } | null>(null);
  const [choosing, setChoosing] = useState<Account | null>(null);
  const [leaving, setLeaving] = useState<Account | null>(null);
  const load = () => act<All>("list_calendars").then(setAll, (e) => toast.error(e.message));
  useEffect(() => { load(); }, []);
  if (!all) return <Skeleton className="h-24 rounded-xl" />;

  const makeDefault = async (c: Account) => {
    try { setAll(await act<All>("set_default_calendar", { connection_id: c.connection_id })); toast.success("New bookings go on " + titleOf(c)); } catch (e: any) { toast.error(e.message); }
  };
  const disconnect = async () => {
    try { await act(KIND[leaving!.provider].disconnect, { connection_id: leaving!.connection_id }); toast.success("Calendar disconnected"); load(); } catch (e: any) { toast.error(e.message); }
  };
  const newLogin = () => setLogin({ server_url: "https://caldav.icloud.com", username: "" });

  return (
    <section className="grid gap-2" aria-labelledby="calendars-title">
      <div className="flex flex-wrap items-center gap-4">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2 id="calendars-title" className="text-lg font-medium">Calendars</h2>
          <p className="text-sm text-muted-foreground">
            {all.calendars.length ? "Busy times on every calendar below block bookings." : "Connect the calendars you use, so guests never book over your plans."}
            {all.calendars.length >= all.max_accounts && ` You've connected ${all.max_accounts}, the most you can have.`}
          </p>
        </div>
        {all.calendars.length < all.max_accounts && KINDS.some((k) => all.can_connect[k]) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant={all.calendars.length ? "outline" : "default"}><Plus />Add calendar</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {KINDS.filter((k) => all.can_connect[k]).map((k) => k === "caldav"
                ? <DropdownMenuItem key={k} onSelect={newLogin}><CalendarDays className="size-5" aria-hidden />{KIND[k].name}</DropdownMenuItem>
                : <DropdownMenuItem key={k} asChild><a href={KIND[k].start}>{k === "google" ? <GoogleCalendarLogo /> : <OutlookLogo />}{KIND[k].name}</a></DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {all.calendars.length > 0 && (
        <ul className="divide-y">
          {all.calendars.map((c) => {
            const k = KIND[c.provider], target = calendarName(c), n = c.busy_calendars.length;
            return (
              <li key={c.connection_id} className="flex flex-wrap items-center gap-4 py-4 sm:flex-nowrap">
                <div className="grid min-w-0 grow basis-full gap-0.5 sm:basis-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="min-w-0 font-medium break-words">{titleOf(c)}</h3>
                    {c.gets_new_bookings && <Badge variant="open">Gets new bookings</Badge>}
                  </div>
                  {c.needs_reconnect ? (
                    <p className="text-sm text-muted-foreground"><span className="font-medium text-foreground"><TriangleAlert className="mr-1.5 mb-0.5 inline size-4 text-amber-600 dark:text-amber-400" aria-hidden />Reconnect needed.</span> {k.broken}</p>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      <span className="mr-1.5 mb-px inline-block size-2 rounded-full bg-open-foreground" aria-hidden />Connected to {c.provider === "caldav" ? new URL(c.server!).host : k.name}.
                      {n > 1 && ` ${n} calendars are checked.`}
                      {c.gets_new_bookings && target && target !== titleOf(c) && ` Bookings go on ${target}.`}
                    </p>
                  )}
                  {!!c.unreadable_events_in?.length && (
                    <p className="text-sm text-muted-foreground">
                      <TriangleAlert className="mr-1.5 mb-0.5 inline size-4 text-amber-600 dark:text-amber-400" aria-hidden /><span className="font-medium text-foreground">Some events can't be read.</span> They're on {c.unreadable_events_in.join(", ")}, and all the time they could cover is kept busy. Check their timezone or repeat in your calendar app.
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 sm:shrink-0">
                  {c.needs_reconnect
                    ? c.provider === "caldav" ? <Button onClick={() => setLogin({ server_url: c.server!, username: c.account ?? "" })}>Reconnect</Button> : <Button asChild><a href={k.start}>Reconnect</a></Button>
                    : <>
                        {!c.gets_new_bookings && c.new_events_calendar && <Button variant="outline" onClick={() => makeDefault(c)} aria-label={`Make ${titleOf(c)} the default`}>Make default</Button>}
                        <Button variant="outline" onClick={() => setChoosing(c)} aria-label={`Choose calendars for ${titleOf(c)}`}>Choose calendars</Button>
                      </>}
                  <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setLeaving(c)} aria-label={`Disconnect ${titleOf(c)}`}>Disconnect</Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {KINDS.filter((k) => !all.can_connect[k] && (config.hosted || k !== "google")).map((k) => <NotReady key={k} line={k === "caldav" ? "iCloud and other calendars aren't ready yet." : KIND[k].name + " isn't ready yet."}>{SETTINGS[k]}</NotReady>)}
      {!config.hosted && !all.can_connect.google && <GoogleSteps />}
      {config.local && <div className="grid gap-2"><h3 className="font-medium">Your links only work on this computer</h3><CloudSteps /></div>}

      <Dialog open={!!login} onOpenChange={(v) => { if (!v) setLogin(null); }}>
        <DialogContent>{login && <Login start={login} onDone={() => { setLogin(null); load(); }} />}</DialogContent>
      </Dialog>
      <Dialog open={!!choosing} onOpenChange={(v) => { if (!v) setChoosing(null); }}>
        <DialogContent className="max-h-[90svh] overflow-y-auto">{choosing && <Choose c={choosing} onDone={() => { setChoosing(null); load(); }} />}</DialogContent>
      </Dialog>
      <AlertDialog open={!!leaving} onOpenChange={(v) => { if (!v) setLeaving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {leaving && titleOf(leaving)}?</AlertDialogTitle>
            <AlertDialogDescription>{leaving && KIND[leaving.provider].lose}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={disconnect}>Disconnect</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/** On your own copy, the steps that set Google Calendar up. */
function GoogleSteps() {
  const [open, setOpen] = useState(false);
  return (
    <div className="grid justify-items-start gap-2 text-sm text-muted-foreground">
      <p>Google Calendar isn't ready yet.</p>
      <Button variant="outline" onClick={() => setOpen(true)}>Set up Google Calendar</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg"><GoogleGuide /></DialogContent>
      </Dialog>
    </div>
  );
}

/** Connects a CalDAV account with an app password. */
function Login({ start, onDone }: { start: { server_url: string; username: string }; onDone: () => void }) {
  const [form, setForm] = useState({ ...start, password: "" });
  const [busy, setBusy] = useState(false);
  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { await act("connect_caldav", form); toast.success("Calendar connected"); onDone(); } catch (err: any) { toast.error(err.message); }
    setBusy(false);
  };
  return (
    <form onSubmit={connect} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Connect a calendar</DialogTitle>
        <DialogDescription>For iCloud, make an app-specific password at account.apple.com and use your Apple ID email. Other services list their CalDAV address in their help pages.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="cd-server">Server address</Label>
        <Input id="cd-server" type="url" required value={form.server_url} onChange={(e) => setForm({ ...form, server_url: e.target.value })} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="cd-user">Username</Label>
        <Input id="cd-user" required autoComplete="username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="cd-pass">App password</Label>
        <Input id="cd-pass" type="password" required autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        <p className="text-xs text-muted-foreground">Stored encrypted. Use an app password, never your main one.</p>
      </div>
      <DialogFooter><Button type="submit" disabled={busy}>{busy ? "Connecting" : "Connect calendar"}</Button></DialogFooter>
    </form>
  );
}

/** Picks which of one account's calendars count as busy, and which one its bookings go on. Google doesn't list calendars, so those are typed in. */
function Choose({ c, onDone }: { c: Account; onDone: () => void }) {
  const cals = calendarsOf(c), typed = c.provider === "google";
  const [busy, setBusy] = useState(c.busy_calendars);
  const [ids, setIds] = useState(c.busy_calendars.join("\n"));
  const [write, setWrite] = useState(c.new_events_calendar ?? "none");
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await act(KIND[c.provider].set, { connection_id: c.connection_id, new_events_calendar: write === "none" ? "" : write.trim(),
        busy_calendars: typed ? ids.split(/[\n,]/).map((x) => x.trim()).filter(Boolean) : busy });
      toast.success("Calendars saved");
      onDone();
    } catch (err: any) { toast.error(err.message); }
  };
  return (
    <form onSubmit={save} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Choose calendars</DialogTitle>
        <DialogDescription>{typed
          ? "Use primary for your main calendar. For others, copy the calendar ID from Google Calendar settings, under Integrate calendar."
          : `Busy times on the calendars you tick block bookings. These are on ${titleOf(c)}.`}</DialogDescription>
      </DialogHeader>
      {typed ? (
        <>
          <div className="grid gap-2">
            <Label htmlFor="busy-ids">Check these for busy times</Label>
            <Textarea id="busy-ids" rows={3} value={ids} onChange={(e) => setIds(e.target.value)} />
            <p className="text-xs text-muted-foreground">One calendar ID per line, up to 10.</p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="write-id">Add bookings to</Label>
            <Input id="write-id" required value={write} onChange={(e) => setWrite(e.target.value)} />
          </div>
        </>
      ) : (
        <>
          <div className="grid gap-3">
            <p className="text-sm font-medium">Check for busy times</p>
            {cals.map((x) => (
              <Label key={x.id} className="font-normal">
                <Checkbox checked={busy.includes(x.id)} onCheckedChange={(v) => setBusy(v === true ? [...busy, x.id] : busy.filter((y) => y !== x.id))} />{x.name}
              </Label>
            ))}
          </div>
          <div className="grid gap-3">
            <p className="text-sm font-medium">Add bookings to</p>
            <RadioGroup value={write} onValueChange={setWrite} aria-label="Add bookings to">
              {cals.filter((x) => x.editable).map((x) => <Label key={x.id} className="font-normal"><RadioGroupItem value={x.id} />{x.name}</Label>)}
              <Label className="font-normal"><RadioGroupItem value="none" />None of them</Label>
            </RadioGroup>
          </div>
        </>
      )}
      <DialogFooter><Button type="submit" disabled={!typed && !busy.length}>Save calendars</Button></DialogFooter>
    </form>
  );
}
