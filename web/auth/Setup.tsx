import { useEffect, useState } from "react";
import { CalendarPlus, Check, Circle, Copy } from "lucide-react";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import type { Calendars } from "../calendar/use-setup";
import { act, config, inDesktop } from "../api";
import { copy } from "../ui/copy";
import type { EventType, Profile } from "../format";

type Calendar = { configured: boolean; connected: boolean; needs_reconnect?: boolean };
type State = { calendar: Calendar; places: boolean; reminders: boolean };

function Code({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-2 rounded-md bg-muted px-3 py-2 font-mono text-xs">
      <span className="min-w-0 flex-1 break-all">{text}</span>
      <Button size="icon" variant="ghost" className="size-7" aria-label="Copy" onClick={() => copy(text, "Copied")}><Copy /></Button>
    </div>
  );
}

/** What is left before the app works end to end: reachable links, the calendar, meeting places, reminders. */
export function useSetup(me: Profile | null) {
  const [state, setState] = useState<State | null>(null);
  const load = () => Promise.all([
    act<Calendars>("list_calendars").then(({ can_connect, calendars }): Calendar => {
      const google = calendars.filter((c) => c.provider === "google");
      return { configured: can_connect.google, connected: google.length > 0, needs_reconnect: google.some((c) => c.needs_reconnect) };
    }, () => ({ configured: false, connected: false })),
    act<EventType[]>("list_event_types").catch(() => null),
  ]).then(([calendar, types]) => setState({
    calendar,
    places: !!types?.length && types.every((t) => t.location && t.location.kind !== "none"),
    reminders: inDesktop || !!me?.notify_minutes && typeof Notification !== "undefined" && Notification.permission === "granted",
  }));
  useEffect(() => { if (me) load(); }, [me?.notify_minutes]);
  const left = state ? [!!config.local, !state.calendar.connected || !!state.calendar.needs_reconnect, !state.places, !state.reminders].filter(Boolean).length : 0;
  return { state, left, reload: load };
}

function Step({ done, title, children }: { done: boolean; title: string; children?: React.ReactNode }) {
  return (
    <li className="grid grid-cols-[1.25rem_1fr] gap-3">
      {done ? <Check className="mt-0.5 size-5 text-open-foreground" /> : <Circle className="mt-0.5 size-5 text-muted-foreground" />}
      <div className="grid gap-2">
        <p className={done ? "text-sm text-muted-foreground" : "text-sm font-medium"}>{title}</p>
        {!done && children}
      </div>
    </li>
  );
}

/** The checklist. Each step says what it does for the owner and gives the one action that finishes it. */
export function SetupSteps({ state, onGo }: { state: State; onGo: (section: string) => void }) {
  const origin = location.origin;
  const [guide, setGuide] = useState(false);
  return (
    <>
      <ol className="grid gap-5">
        <Step done={!config.local} title={config.local ? "Your links only work on this computer" : "Guests can open your links"}>
          <p className="text-sm text-muted-foreground">
            This server runs at {location.host}, so nobody else can book, and it stops when this computer sleeps. To put it on your own free Cloudflare account, run this from the project folder.
          </p>
          <Code text="npm run setup:cloud" />
          <p className="text-sm text-muted-foreground">It signs you in to Cloudflare in the browser, sets everything up and prints your new address and setup code. Then connect the app to that address.</p>
        </Step>
        <Step done={state.calendar.connected && !state.calendar.needs_reconnect} title={state.calendar.needs_reconnect ? "Reconnect Google Calendar" : "Connect Google Calendar"}>
          <p className="text-sm text-muted-foreground">Busy times get blocked, bookings land on your calendar and Google Meet links are made for you.</p>
          {state.calendar.configured
            ? <Button asChild variant="outline" className="justify-self-start"><a href="/oauth/google/start"><CalendarPlus />Connect Google Calendar</a></Button>
            : <Button variant="outline" className="justify-self-start" onClick={() => setGuide(true)}>Set up Google for this server</Button>}
        </Step>
        <Step done={state.places} title="Choose where each meeting happens">
          <p className="text-sm text-muted-foreground">Guests see it when they book, and Google Meet makes the link for you.</p>
          <Button variant="outline" className="justify-self-start" onClick={() => onGo("events")}>Open event types</Button>
        </Step>
        {!inDesktop && <Step done={state.reminders} title="Get a reminder before each meeting">
          <Button variant="outline" className="justify-self-start" onClick={() => onGo("settings")}>Turn on reminders</Button>
        </Step>}
      </ol>
      <Dialog open={guide} onOpenChange={setGuide}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Set up Google for this server</DialogTitle>
            <DialogDescription>Whoever runs this server does this once. It takes about five minutes, and then every account here can connect its calendar.</DialogDescription>
          </DialogHeader>
          <ol className="grid list-decimal gap-4 pl-5 text-sm">
            <li>Open <a className="underline" href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">Google Cloud</a> and make a project, or pick one.</li>
            <li>Turn on the <a className="underline" href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com" target="_blank" rel="noreferrer">Google Calendar API</a>.</li>
            <li>In <a className="underline" href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noreferrer">Google Auth Platform</a>, choose <b>Get started</b>, pick <b>External</b>, and add your own Gmail under <b>Audience</b>, <b>Test users</b>.</li>
            <li><div className="grid gap-2"><p>Under <b>Clients</b>, make a <b>Web application</b> client with these two redirect URIs:</p>
              <Code text={`${origin}/oauth/google/callback`} />
              <Code text={`${origin}/auth/google/callback`} />
            </div></li>
            <li><div className="grid gap-2"><p>Give the server the client ID and secret Google shows you. From the project folder, run:</p>
              <Code text={config.local ? "npm run setup:google -- --local" : "npm run setup:google"} />
              <p>{config.local ? "Restart the local server afterwards, then come back here." : "Reload this page afterwards."}</p>
            </div></li>
          </ol>
        </DialogContent>
      </Dialog>
    </>
  );
}

const SEEN = "setup-seen";

/** "N steps left" next to the page title. Opens by itself once per browser, on the first visit with steps left. */
export function SetupButton({ me }: { me: Profile }) {
  const { state, left, reload } = useSetup(me);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (state && left && !localStorage.getItem(SEEN)) { localStorage.setItem(SEEN, "1"); setOpen(true); }
  }, [state, left]);
  if (!state || !left) return null;
  return (
    <>
      <Button variant="outline" onClick={() => { reload(); setOpen(true); }}>Finish setup, {left} left</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Finish setting up</DialogTitle>
            <DialogDescription>A few things so bookings just work. You can come back here any time.</DialogDescription>
          </DialogHeader>
          <SetupSteps state={state} onGo={(section) => { location.hash = section; setOpen(false); }} />
        </DialogContent>
      </Dialog>
    </>
  );
}
