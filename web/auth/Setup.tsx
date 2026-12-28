import { useEffect, useState } from "react";
import { Check, Circle } from "lucide-react";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import type { Calendars } from "../calendar/use-setup";
import { act, config, inDesktop } from "../api";
import { CloudSteps, GoogleGuide } from "../ui/self-host";
import { GoogleCalendarLogo } from "../ui/calendar-logos";
import type { EventType, Profile } from "../format";

type Calendar = { configured: boolean; connected: boolean; needs_reconnect?: boolean };
type State = { calendar: Calendar; places: boolean; reminders: boolean };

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
    <li className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-3">
      {done ? <Check className="mt-0.5 size-5 text-open-foreground" /> : <Circle className="mt-0.5 size-5 text-muted-foreground" />}
      <div className="grid grid-cols-1 gap-2 *:data-[slot=button]:h-auto! *:data-[slot=button]:min-h-9 *:data-[slot=button]:max-w-full *:data-[slot=button]:whitespace-normal!">
        <p className={done ? "text-sm text-muted-foreground" : "text-sm font-medium"}>{title}</p>
        {!done && children}
      </div>
    </li>
  );
}

/** The checklist. Each step says what it does for the owner and gives the one action that finishes it. */
export function SetupSteps({ state, onGo }: { state: State; onGo: (section: string) => void }) {
  const [guide, setGuide] = useState(false);
  return (
    <>
      <ol className="grid grid-cols-1 gap-5">
        <Step done={!config.local} title={config.local ? "Your links only work on this computer" : "Guests can open your links"}>
          <CloudSteps />
        </Step>
        <Step done={state.calendar.connected && !state.calendar.needs_reconnect} title={state.calendar.needs_reconnect ? "Reconnect Google Calendar" : "Connect Google Calendar"}>
          <p className="text-sm text-muted-foreground">Busy times get blocked, bookings land on your calendar and Google Meet links are made for you.</p>
          {state.calendar.configured
            ? <Button asChild variant="outline" className="justify-self-start"><a href="/oauth/google/start"><GoogleCalendarLogo />Connect Google Calendar</a></Button>
            : config.hosted ? <p className="text-sm">Google Calendar isn't ready yet.</p>
            : <Button variant="outline" className="justify-self-start" onClick={() => setGuide(true)}>Set up Google Calendar</Button>}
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
          <GoogleGuide />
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
