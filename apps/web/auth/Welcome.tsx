import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Check, Copy } from "lucide-react";
import { Button } from "@/ui/button";
import { Skeleton } from "@/ui/skeleton";
import { Toaster } from "@/ui/sonner";
import { act, config } from "../api";
import type { Calendars } from "../calendar/use-setup";
import type { Profile } from "../format";
import { GoogleCalendarLogo } from "../ui/calendar-logos";
import { copy, linkShared } from "../ui/copy";
import { LoadFailed } from "../ui/ErrorBoundary";
import { PutOnline, SetUpGoogle } from "../ui/self-host";
import { cityOf } from "../ui/zones";

type Made = { event_type: string; hours: string; timezone: string };
const quiet = "cursor-pointer text-muted-foreground underline underline-offset-4 hover:text-foreground";

/** First run, the same as in the Mac app: the link is made right after they sign in, and one click copies it. The calendar is optional. */
export function Welcome({ me, onDone }: { me: Profile; onDone: (section: string) => void }) {
  const [step, setStep] = useState<"making" | "failed" | "ready">((me.setup_step ?? 2) >= 1 ? "ready" : "making");
  const [made, setMade] = useState<Made | null>(null); // only when this page just made the link
  const [calendar, setCalendar] = useState<"ready" | "connected" | "own" | null>(null);
  const [copied, setCopied] = useState(false);
  const asked = useRef(false);

  const make = async () => {
    setStep("making");
    try {
      // UTC is what a new account starts with, so only then is this device's own the better guess.
      const timezone = me.timezone && me.timezone !== "UTC" ? me.timezone : Intl.DateTimeFormat().resolvedOptions().timeZone;
      setMade(await act<Made>("quick_start", { timezone }));
      setStep("ready");
    } catch {
      // It may be there all the same: made in another tab, or the answer was lost.
      const now = await act<Profile>("get_profile").catch(() => null);
      setStep(now?.setup_step ? "ready" : "failed");
    }
  };
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    if (step === "making") make();
    act<Calendars>("list_calendars").then(({ calendars, can_connect }) => setCalendar(
      calendars.some((c) => c.provider === "google" && !c.needs_reconnect) ? "connected" : can_connect.google ? "ready" : config.hosted ? null : "own"), () => {});
  }, []);

  const link = `${location.origin}/${me.handle}`;
  const copyLink = async () => { if (await copy(link, "Link copied")) { setCopied(true); linkShared(); } };
  const finish = async (section: string) => { try { await act("finish_setup"); onDone(section); } catch (err: any) { toast.error(err.message); } };

  return (
    <>
      <main className="flex min-h-svh items-center justify-center p-6">
        {step === "making" ? <Skeleton className="h-96 w-full max-w-sm rounded-xl" aria-label="Making your link" />
        : step === "failed" ? <LoadFailed onRetry={make} label="Try again" />
        : (
          <div className="grid w-full max-w-sm grid-cols-1 gap-4 text-center">
            <h1 className="font-serif text-4xl tracking-tight">Your link is ready</h1>
            <p className="text-muted-foreground">
              {made ? <>Guests can book a {made.event_type.toLowerCase()}, {made.hours}, {cityOf(made.timezone)} time. <button type="button" className={quiet} onClick={() => finish("hours")}>Change</button></>
                : "Send it to anyone who wants to meet."}
            </p>
            <p className="rounded-md border bg-card p-3 font-medium wrap-anywhere">{link.replace(/^https?:\/\//, "")}</p>
            {config.local && <PutOnline className={quiet} />}
            <Button type="button" size="lg" className="h-11" onClick={copyLink}>{copied ? <Check /> : <Copy />}Copy link</Button>
            {calendar && (
              <div className="mt-2 grid gap-3 border-t pt-6">
                {calendar === "connected" ? <p className="flex items-center justify-center gap-2"><Check className="size-4 text-primary" />Google Calendar is connected</p> : <>
                  {calendar === "ready"
                    ? <Button asChild size="lg" variant="outline" className="h-11"><a href="/oauth/google/start"><GoogleCalendarLogo />Connect Google Calendar</a></Button>
                    : <SetUpGoogle><Button type="button" size="lg" variant="outline" className="h-11"><GoogleCalendarLogo />Connect Google Calendar</Button></SetUpGoogle>}
                  <p className="text-sm">Until you connect it, guests can book over your other meetings.</p>
                </>}
              </div>
            )}
            <button type="button" className={`mt-2 justify-self-center ${quiet}`} onClick={() => finish("home")}>Go to Today</button>
          </div>
        )}
      </main>
      <Toaster position="bottom-center" />
    </>
  );
}
