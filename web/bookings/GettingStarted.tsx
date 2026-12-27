// The getting started list on Today. The server says which rows are done; this only draws them.
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Check } from "lucide-react";
import { Button } from "@/ui/button";
import { cn } from "@/ui/utils";
import { act, config } from "../api";
import { copyText, guestSite, type Profile } from "../format";
import { linkShared } from "../ui/copy";
import { CloudSteps } from "../ui/self-host";

const CALENDARS = {
  google: { name: "Google Calendar", start: "/oauth/google/start" },
  outlook: { name: "Outlook", start: "/oauth/microsoft/start" },
  caldav: { name: "iCloud or other CalDAV", start: "#settings" },
};
type List = {
  calendar: { provider: keyof typeof CALENDARS; connected: boolean; reconnect: boolean } | null;
  copied: boolean;
  visits: { tomorrow: true } | { total: number; picked: number; seen: boolean } | null;
};

/** The list while on Today: undefined until the server has answered, null for none. Asked again on every visit, so a finished one is gone the next time. */
export function useStarted(on: boolean) {
  const [list, setList] = useState<List | null>();
  const load = (args: Record<string, unknown> = {}) => act<List | null>("getting_started", args)
    .then(setList, (e) => { toast.error(e.message, { id: "started" }); setList((l) => l ?? null); });
  useEffect(() => { if (on) load(); else setList(undefined); }, [on]);
  const v = list?.visits, unseen = !!v && "total" in v && v.total > 0 && !v.seen;
  useEffect(() => { if (unseen) load({ seen_visits: true }); }, [unseen]);
  return { list, load };
}

type Row = { id: string; done: boolean; title: string; line?: string; later?: boolean; button?: (primary: boolean) => ReactNode; below?: ReactNode };

export function GettingStarted({ me, list, load }: { me: Profile; list: List; load: (args?: Record<string, unknown>) => Promise<void> }) {
  const copy = async () => {
    if (!(await copyText(guestSite() + "/" + me.handle))) return void toast.error("The link wasn't copied. Copy it from Event types.");
    toast.success("Link copied");
    await linkShared();
    await load();
  };
  const copyButton = (primary: boolean) => <Button variant={primary ? "default" : "outline"} onClick={copy}>Copy link</Button>;
  const hide = async () => { await load({ hide: true }); document.querySelector("h1")?.focus(); };

  const { calendar, copied, visits } = list;
  const rows: Row[] = [{ id: "link", done: true, title: "Your link is ready" }];
  if (calendar) {
    const { name, start } = CALENDARS[calendar.provider], verb = calendar.reconnect ? "Reconnect" : "Connect";
    rows.push(calendar.connected ? { id: "calendar", done: true, title: name + " connected" } : {
      id: "calendar", done: false, title: `${verb} ${name}`, line: "So nobody books over your other meetings.",
      button: (primary) => <Button variant={primary ? "default" : "outline"} asChild><a href={start}>{verb}</a></Button>,
    });
  }
  rows.push(copied ? { id: "send", done: true, title: "Link copied" } : { id: "send", done: false, title: "Send your link to one person", button: copyButton });
  if (visits && "tomorrow" in visits) rows.push({ id: "visits", done: false, later: true, title: "Tomorrow", line: "See how many people opened your link." });
  else if (visits) {
    const { total, picked, seen } = visits;
    rows.push(total
      ? { id: "visits", done: seen, title: `${total} ${total === 1 ? "visit" : "visits"} to your page`, line: picked ? `${picked} picked a time` : undefined }
      // With the row above still open, its button is the one to copy with.
      : { id: "visits", done: false, title: "Nobody has looked at your times yet", button: copied ? copyButton : undefined });
  }
  if (config.local) rows.push({ id: "local", done: false, title: "Your links only work on this computer", below: <div className="grid gap-2 pl-9"><CloudSteps /></div> });
  const main = rows.find((r) => !r.done && r.button)?.id;

  return (
    <section className="rounded-lg border bg-card px-6 py-4" aria-labelledby="started">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 id="started" className="font-semibold">Getting started</h2>
        <p className="text-sm whitespace-nowrap text-muted-foreground">{rows.filter((r) => r.done).length} of {rows.length}</p>
        <Button variant="ghost" size="sm" className="-mr-3 ml-auto text-muted-foreground" onClick={hide}>Hide<span className="sr-only"> getting started</span></Button>
      </div>
      <ol className="mt-1 divide-y">
        {rows.map((r) => (
          <li key={r.id} className="grid gap-3 py-3">
            <div className="flex min-h-9 flex-wrap items-center gap-3">
              <div className="flex min-w-0 grow basis-48 items-center gap-3">
                <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-full", r.done ? "bg-primary text-primary-foreground" : "border-2 border-muted-foreground/70", r.later && "border-dashed")}>{r.done && <Check className="size-4" />}</span>
                <p className={cn("min-w-0 flex-1 text-sm wrap-anywhere", r.done ? "text-muted-foreground" : "font-medium")}>
                  <span className="sr-only">{r.done ? "Done: " : "Not done: "}</span>{r.title}
                  {r.line && <span className="block font-normal text-muted-foreground">{r.line}</span>}
                </p>
              </div>
              {r.button?.(r.id === main)}
            </div>
            {r.below}
          </li>
        ))}
      </ol>
    </section>
  );
}
