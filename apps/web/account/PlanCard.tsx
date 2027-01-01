import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { act } from "../api";
import { PRICE } from "./price";
import { trialEnds } from "./trial";

type Report = { plan: string | null; status?: string; period_end?: string; warning?: { title: string; text: string } | null; upgrade_url?: string | null; meters?: { meter: string; label: string; used: number; limit: number | null; paused?: number }[] };

/** The owner's plan. Once they've gone to see plans, it's asked for again each time they come back to this window, then `onBack` runs. */
export function usePlan(onBack?: () => void) {
  const [r, setR] = useState<Report | null>(null);
  const went = useRef(false), then = useRef(onBack);
  then.current = onBack;
  useEffect(() => {
    act<Report>("get_plan").then(setR, () => {});
    const back = () => { if (went.current) act<Report>("get_plan", { refresh: true }).then((x) => { setR(x); then.current?.(); }, () => {}); };
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, []);
  return { r, leave: () => { went.current = true; } };
}

export function SeePlans({ url, onLeave, size }: { url?: string | null; onLeave: () => void; size?: "sm" }) {
  return url ? <Button variant="outline" size={size} asChild><a href={url} target="_blank" rel="noreferrer" onClick={onLeave}>See plans<ExternalLink /></a></Button> : null;
}

/** What the owner should know about their plan, from one asking: this month's bookings nearly or all used and, on Today, the last days of a free trial. */
export function PlanNotices({ today, timeZone }: { today: boolean; timeZone?: string }) {
  const { r, leave } = usePlan();
  const end = today && r?.upgrade_url ? trialEnds(r, timeZone) : null;
  // The account service's plan page takes the plan and the period from the link.
  const buy = (period: string) => ({ href: `${r?.upgrade_url}&plan=pro${period}`, target: "_blank", rel: "noreferrer", onClick: leave });
  return (
    <>
      {r?.warning && (
        <div role="status" className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-xl bg-accent px-5 py-4 text-accent-foreground">
          <div className="grid gap-0.5">
            <p className="font-medium">{r.warning.title}</p>
            <p className="text-sm">{r.warning.text}</p>
          </div>
          <SeePlans url={r.upgrade_url} onLeave={leave} size="sm" />
        </div>
      )}
      {/* Today's own columns, so the card is as wide as the next meeting's below it. The status box is there before there's
          anything to say, so screen readers announce the words when they come, without the buttons. */}
      <div className={end ? "mb-6 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_17rem] lg:gap-x-10" : undefined}>
        <div className={end ? "grid gap-4 rounded-xl bg-accent p-5 text-accent-foreground" : undefined}>
          <div role="status" className={end ? "grid gap-1" : undefined}>
            {end && <>
              <p className="font-semibold">Your free trial ends {end}</p>
              <p className="text-sm">After that your page stays up but takes no new bookings. Meetings already booked stay.</p>
            </>}
          </div>
          {end && (
            <div className="grid gap-2">
              <Button className="h-auto min-h-11 whitespace-normal" asChild><a {...buy("")}>Keep it for {PRICE.month} a month</a></Button>
              <Button className="h-auto min-h-11 whitespace-normal border-input bg-transparent dark:bg-transparent" variant="outline" asChild><a {...buy("&period=year")}>{PRICE.year} a year</a></Button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

/** The owner's plan and what it allows. Shows nothing on a server without plans, such as a self-hosted copy. */
export function PlanCard() {
  const { r, leave } = usePlan();
  if (!r?.meters) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Plan</CardTitle>
        <CardDescription>{r.plan ? `You're on ${r.plan}.` : "You have no plan limits."}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <ul className="grid gap-3">
          {r.meters.map((m) => {
            const full = m.limit !== null && m.used >= m.limit;
            return (
              <li key={m.meter} className="grid gap-1.5">
                <div className="flex justify-between gap-4 text-sm">
                  <span className="first-letter:uppercase">{m.label}</span>
                  <span className={`tabular-nums ${full ? "font-medium text-destructive" : "text-muted-foreground"}`}>
                    {m.limit === null ? `${m.used}, no limit` : `${m.used} of ${m.limit}`}
                  </span>
                </div>
                {m.limit !== null && (
                  <div className="h-1.5 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-label={m.label} aria-valuemin={0} aria-valuemax={m.limit} aria-valuenow={m.used}>
                    <div className={`h-full rounded-full ${full ? "bg-destructive" : "bg-primary"}`} style={{ width: `${m.limit ? Math.min(100, (m.used / m.limit) * 100) : 100}%` }} />
                  </div>
                )}
                {!!m.paused && <p className="text-sm text-muted-foreground">{m.paused} paused. <a href="#events" className="text-foreground underline underline-offset-4">Choose which stay live</a></p>}
              </li>
            );
          })}
        </ul>
        <div className="empty:hidden"><SeePlans url={r.upgrade_url} onLeave={leave} /></div>
      </CardContent>
    </Card>
  );
}
