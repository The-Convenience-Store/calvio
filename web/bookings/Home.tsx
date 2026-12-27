import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Check, Copy, Video } from "lucide-react";
import { Button } from "@/ui/button";
import { Skeleton } from "@/ui/skeleton";
import { cn } from "@/ui/utils";
import { act } from "../api";
import { linkShared } from "../ui/copy";
import { guestSite, copyText, waitsForYou, type Profile } from "../format";
import { place } from "../ui/week";
import { untold, type Booking } from "./Bookings";

const who = (b: Booking) => (b.group && b.group.guests > 1 ? b.group.guests + " guests" : b.guest_name);
const waitingOn = (l: Booking[]) => l.filter(waitsForYou);

/** What the owner needs first: the next meeting, requests waiting for an answer, then what comes later. */
export function Home({ me, onWaiting, started }: { me: Profile; onWaiting: (n: number) => void; started?: ReactNode }) {
  const [list, setList] = useState<Booking[] | null>(null);
  const [now, setNow] = useState(Date.now);

  const load = () => act<Booking[]>("list_bookings").then((l) => { setList(l); setNow(Date.now()); onWaiting(waitingOn(l).length); }, (e) => toast.error(e.message, { id: "home" }));
  useEffect(() => {
    load();
    const every = setInterval(load, 60_000);
    return () => clearInterval(every);
  }, []);

  const approve = async (b: Booking) => {
    try { await act("approve_booking", { id: b.id }); toast.success("Booking approved"); load(); } catch (e: any) { toast.error(e.message); }
  };

  if (!list) return <Skeleton className="h-[32rem]" />;
  const tz = me.timezone || undefined;
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, { ...o, timeZone: tz });
  const time = f({ hour: "numeric", minute: "2-digit", hour12: me.time_format !== "24h" });
  const day = f({ weekday: "long", month: "long", day: "numeric" });
  const seen = new Set<string>(); // a group session is one row, however many guests share it
  const waiting = waitingOn(list), ahead = list.filter((x) => x.end_utc > now && (x.status === "confirmed" || x.status === "pending") && (!x.group || !seen.has(x.event_slug + x.start_utc) && !!seen.add(x.event_slug + x.start_utc)));
  const next = ahead.find((x) => x.status === "confirmed"), later = ahead.filter((x) => x !== next).slice(0, 6);
  if (!ahead.length && !waiting.length) // The same columns as with a meeting ahead, so the list keeps its width when the first booking arrives.
  return started ? <div className="grid gap-x-10 lg:grid-cols-[minmax(0,1fr)_17rem]">{started}</div> : <Quiet me={me} />;

  return (
    <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="grid content-start gap-8">
        {next && <Next b={next} now={now} time={time} day={day} tz={tz} />}
        {started}
        {waiting.length > 0 && (
          <section aria-labelledby="waiting" className="grid gap-3">
            <h2 id="waiting" className="font-semibold">Needs you<span className="sr-only">, {waiting.length}</span></h2>
            <ul className="divide-y rounded-lg border bg-card px-4">
              {waiting.slice(0, 3).map((b) => (
                <li key={b.id} className="flex flex-wrap items-center gap-3 py-3">
                  <p className="min-w-40 flex-1 basis-full text-sm wrap-anywhere sm:basis-0"><span className="font-medium">{b.guest_name}</span> wants {b.event_title}<span className="block text-muted-foreground">{day.format(b.start_utc)} at <span className="whitespace-nowrap">{time.format(b.start_utc)}</span></span></p>
                  <Button onClick={() => approve(b)} aria-label={"Approve " + b.guest_name}>Approve</Button>
                  <Button variant="ghost" asChild><a href="#bookings" aria-label={"See the request from " + b.guest_name}>See request</a></Button>
                </li>
              ))}
            </ul>
            {waiting.length > 3 && <a href="#bookings" className="text-sm font-medium underline underline-offset-4">See all {waiting.length} requests</a>}
          </section>
        )}
      </div>
      {later.length > 0 && (
        <section aria-labelledby="later" className="self-start">
          <h2 id="later" className="mb-2 font-semibold">Later</h2>
          <ul className="border-t">
            {later.map((b) => (
              <li key={b.id} className="border-b">
                <a href="#bookings" className="grid grid-cols-[4.25rem_1fr] gap-3 py-3 text-sm">
                  <span className="text-muted-foreground tabular-nums">{time.format(b.start_utc)}</span>
                  <span className={cn("min-w-0 wrap-anywhere", b.status === "pending" && "border-l-2 border-dashed pl-2")}><span className="block font-medium">{who(b)}</span><span className="text-muted-foreground">{day.format(b.start_utc)}, {b.event_title}{b.status === "pending" ? ", waiting for you" : ""}</span></span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Nothing coming up: the mark, and the one thing to do. */
function Quiet({ me }: { me: Profile }) {
  return (
    <section className="grid justify-items-center gap-3 py-16 text-center">
      <img src="/app/favicon.svg" alt="" className="size-12" />
      <h2 className="font-serif text-2xl">Your link is live.</h2>
      <p className="text-sm text-muted-foreground">Send it to one person. Their meeting shows up here.</p>
      <CopyPage me={me} />
    </section>
  );
}

function Next({ b, now, tz, time, day }: { b: Booking; now: number; tz?: string; time: Intl.DateTimeFormat; day: Intl.DateTimeFormat }) {
  const mins = Math.ceil((b.start_utc - now) / 6e4), zone = tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const when = mins <= 0 ? "Now" : mins < 60 ? `In ${mins} minute${mins === 1 ? "" : "s"}` : place(now, zone).key === place(b.start_utc, zone).key ? "Today" : day.format(b.start_utc);
  return (
    <section className="grid justify-items-start gap-4 rounded-lg border bg-card p-6" aria-labelledby="next">
      <div className="grid gap-1">
        <p className="text-sm text-muted-foreground">{when}</p>
        <h2 id="next" className="font-serif text-3xl leading-tight text-balance wrap-anywhere">{who(b)}, {time.format(b.start_utc)}</h2>
        <p className="text-sm text-muted-foreground wrap-anywhere">{b.event_title}{b.where ? `, ${b.where}` : ""}. Until {time.format(b.end_utc)}.</p>
        {!b.group && !untold(b) && b.attendance && <p className="mt-1 text-sm">{b.attendance === "coming" ? "They've said they're coming." : "They haven't confirmed yet."}</p>}
        {!b.group && untold(b) && <p className="mt-1 text-sm wrap-anywhere">Their booking email didn't arrive. <a href="#bookings" className="font-medium underline underline-offset-4">See the booking</a></p>}
      </div>
      {b.meet_url && <Button asChild><a href={b.meet_url} target="_blank" rel="noreferrer"><Video />Join meeting</a></Button>}
    </section>
  );
}

function useCopy(text: string) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!(await copyText(text))) return void toast.error("The link wasn't copied. Copy it from Event types.");
    linkShared(); setCopied(true); toast.success("Link copied"); setTimeout(() => setCopied(false), 1500);
  };
  return { copied, copy };
}

export function CopyPage({ me, className }: { me: Profile; className?: string }) {
  const { copied, copy } = useCopy(guestSite() + "/" + me.handle);
  return <Button variant="outline" className={className} onClick={copy}>{copied ? <Check /> : <Copy />}Copy my link</Button>;
}
