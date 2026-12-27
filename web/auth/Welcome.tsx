import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, Copy } from "lucide-react";
import { Button } from "@/ui/button";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { Toaster } from "@/ui/sonner";
import { act, config } from "../api";
import type { Profile } from "../format";
import { HeroArt } from "../ui/HeroArt";
import { copy } from "../ui/copy";
import { SetupSteps, useSetup } from "./Setup";

type Made = { link: string; event_type: string; hours: string };

/** First run. One click makes a working link, one more copies it. The calendar step is optional. */
export function Welcome({ me, onDone }: { me: Profile; onDone: () => void }) {
  const detected = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
  const zones = useMemo(() => Intl.supportedValuesOf?.("timeZone") ?? [], []);
  const [handle, setHandle] = useState(me.handle);
  const [tz, setTz] = useState(me.timezone && me.timezone !== "UTC" ? me.timezone : detected);
  const [made, setMade] = useState<Made | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  // Came back here after the link was made, such as from connecting the calendar.
  const linkStep = made !== null || (me.setup_step ?? 2) >= 1;

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      setMade(await act<Made>("quick_start", { handle, timezone: tz }));
    } catch (err: any) { toast.error(err.message); }
    setBusy(false);
  };
  const link = made?.link ?? `${location.origin}/${me.handle}`;
  const copyLink = async () => { if (await copy(link, "Link copied")) setCopied(true); };
  const finish = async () => { try { await act("finish_setup"); localStorage.setItem("setup-seen", "1"); onDone(); } catch (err: any) { toast.error(err.message); } };
  const { state } = useSetup(linkStep ? me : null);

  return (
    <>
    <div className="grid min-h-svh lg:grid-cols-2">
      <div className="hidden lg:block"><HeroArt /></div>
      <main className="flex items-center justify-center p-6 md:p-10">
        {!linkStep ? (
          <form onSubmit={start} className="grid w-full max-w-sm gap-6">
            <div className="grid gap-2">
              <h1 className="text-3xl font-semibold tracking-tight">Welcome to {config.appName}</h1>
              <p className="text-muted-foreground">Check your link and timezone. You can change both later.</p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="handle">Your link</Label>
              <div className="flex items-center rounded-md border border-input shadow-xs dark:bg-input/30 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring">
                <span className="pl-3 text-sm text-muted-foreground">{location.host}/</span>
                <Input id="handle" required value={handle} onChange={(e) => setHandle(e.target.value.toLowerCase())} className="border-0 pl-0.5 shadow-none focus-visible:ring-0 dark:bg-transparent" />
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="welcome-tz">Timezone</Label>
              <Input id="welcome-tz" list="welcome-zones" required value={tz} onChange={(e) => setTz(e.target.value)} />
              <datalist id="welcome-zones">{zones.map((z) => <option key={z} value={z} />)}</datalist>
            </div>
            <Button type="submit" size="lg" className="h-11" disabled={busy}>Make my link</Button>
          </form>
        ) : (
          <div className="grid w-full max-w-sm gap-6">
            <div className="grid gap-2">
              <h1 className="text-3xl font-semibold tracking-tight">Your link is ready</h1>
              <p className="text-muted-foreground">{made ? `Guests can book a ${made.event_type.toLowerCase()}, ${made.hours}.` : "Send it to anyone who wants to meet."}</p>
            </div>
            <div className="flex gap-2">
              <Input readOnly value={link} aria-label="Your booking link" onFocus={(e) => e.target.select()} />
              <Button type="button" onClick={copyLink}>{copied ? <Check /> : <Copy />}Copy</Button>
            </div>
            {state && <SetupSteps state={state} onGo={async (section) => { await finish(); location.hash = section; }} />}
            <Button type="button" variant="outline" onClick={finish}>Go to my dashboard</Button>
          </div>
        )}
      </main>
    </div>
    <Toaster position="bottom-center" />
    </>
  );
}
