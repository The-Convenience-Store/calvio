import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { act } from "../api";
import type { Profile } from "../format";

type Meeting = { start: string; event_title: string; status: string; upcoming: boolean };
type Found = { email: string; waitlists: number; /** Bookings they were only added to as a colleague. */ added_to?: number; bookings: number; upcoming: number; meetings: Meeting[]; emails: number; notes: number; poll_answers: number; form_answers: number; past_in_calendars: string[]; elsewhere: string[] };
type ByHand = { start: string; event_title: string; where: string };
type Gone = { deleted: true; bookings: number; cancelled: number; poll_answers: number; form_answers: number; by_hand: ByHand[]; elsewhere: string[]; remaining: number };
type Changed = Found & { deleted: false; status: string };

const many = (n: number, one: string, more = one + "s") => `${n} ${n === 1 ? one : more}`;
const words = (list: string[]) => new Intl.ListFormat("en").format(list);

/** Find one guest by email, or start from the one given, see what's stored, then delete it for good. */
export function GuestData({ me, open, onClose }: { me: Profile; open: boolean; onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [keep, setKeep] = useState(false);
  const [gone, setGone] = useState<Gone | null>(null);
  const [busy, setBusy] = useState(false);
  const day = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", hour12: me.time_format !== "24h" });
  const on = (iso: string) => day.format(new Date(iso));

  const close = () => { if (busy) return; onClose(); setEmail(""); setFound(null); setKeep(false); setGone(null); };
  const find = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    try { setFound(await act<Found>("find_guest_data", { email })); }
    catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const erase = async () => {
    if (!found) return;
    setBusy(true);
    // A guest with many bookings is deleted a part at a time.
    let left = found.bookings, sum: Gone | null = null;
    try {
      do {
        const r: Gone | Changed = await act("delete_guest_data", { email: found.email, bookings: left, keep_past_events: keep });
        if (!r.deleted) { toast.error("This guest's bookings changed. Check the new details first."); setFound(r); setBusy(false); return; }
        sum = sum ? { ...r, bookings: sum.bookings + r.bookings, cancelled: sum.cancelled + r.cancelled, poll_answers: sum.poll_answers + r.poll_answers, form_answers: sum.form_answers + r.form_answers,
          by_hand: [...sum.by_hand, ...r.by_hand], elsewhere: [...new Set([...sum.elsewhere, ...r.elsewhere])] } : r;
        left = r.remaining;
      } while (left > 0);
      setGone(sum);
    } catch (e: any) {
      toast.error(e.message);
      // Some may be gone already, so show what's left.
      try { setFound(await act<Found>("find_guest_data", { email: found.email })); } catch { setFound(null); }
    }
    setBusy(false);
  };

  const nothing = found && !found.bookings && !found.poll_answers && !found.form_answers && !found.waitlists && !found.added_to;
  const coming = found?.meetings.filter((m) => m.upcoming).reverse() ?? [];
  const extras = found ? [found.emails && many(found.emails, "email"), found.notes && many(found.notes, "private note"), found.poll_answers && many(found.poll_answers, "poll answer"), found.form_answers && many(found.form_answers, "filled in form"), found.waitlists && (found.waitlists === 1 ? "their place on a waitlist" : "their places on waitlists")].filter(Boolean) as string[] : [];

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        {gone ? (
          <>
            <DialogHeader>
              <DialogTitle>Guest deleted</DialogTitle>
              <DialogDescription>{gone.bookings ? `${many(gone.bookings, "booking")} no longer ${gone.bookings === 1 ? "says" : "say"} who the guest was.` : gone.poll_answers ? "Their poll answers are gone." : gone.form_answers ? "Their form answers are gone." : found?.waitlists ? "They're off your waitlists." : ""}{gone.cancelled ? ` ${many(gone.cancelled, "upcoming meeting was", "upcoming meetings were")} cancelled.` : ""}</DialogDescription>
            </DialogHeader>
            <div className="space-y-5">
              {gone.by_hand.length > 0 && <section className="space-y-2">
                <h3 className="font-medium">Remove these yourself</h3>
                <p className="text-sm text-muted-foreground">We couldn't take them out without emailing the guest, or couldn't reach them.</p>
                <ul className="divide-y rounded-md border">
                  {gone.by_hand.map((m, i) => <li key={i} className="px-3 py-2 text-sm"><span className="block font-medium">{on(m.start)}</span><span className="text-muted-foreground">{m.event_title} in {m.where}</span></li>)}
                </ul>
              </section>}
              <section className="space-y-2">
                <h3 className="font-medium">Their details may also be in</h3>
                <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{gone.elsewhere.map((x) => <li key={x}>{x}</li>)}</ul>
              </section>
            </div>
            <DialogFooter><Button type="button" onClick={close}>Done</Button></DialogFooter>
          </>
        ) : found && !nothing ? (
          <>
            <DialogHeader>
              <DialogTitle>Delete this guest's data?</DialogTitle>
              <DialogDescription className="wrap-anywhere">{found.email}</DialogDescription>
            </DialogHeader>
            <div className="space-y-5 text-sm">
              {found.bookings > 0 && <p>{many(found.bookings, "booking")} will stay as "Deleted guest", so your past numbers still add up.</p>}
              {extras.length > 0 && <p>{words(extras).replace(/^[a-z]/, (c) => c.toUpperCase())} will be deleted.</p>}
              {coming.length > 0 && <section className="space-y-2">
                <h3 className="font-medium">{coming.length === 1 ? "This upcoming meeting" : "These upcoming meetings"} will be cancelled{me.emails === "off" ? "" : ", and the guest is told"}</h3>
                {me.emails === "off" && <p className="text-muted-foreground">Emails are off, so tell the guest yourself.</p>}
                <ul className="divide-y rounded-md border">
                  {coming.map((m, i) => <li key={i} className="px-3 py-2"><span className="block font-medium">{on(m.start)}</span><span className="text-muted-foreground">{m.event_title}</span></li>)}
                </ul>
              </section>}
              {found.past_in_calendars.length > 0 && <div className="space-y-2">
                <Label className="flex min-h-11 items-center gap-2 font-normal"><Checkbox checked={keep} onCheckedChange={(v) => setKeep(v === true)} disabled={busy} />Keep past meetings in my calendar</Label>
                {!keep && found.past_in_calendars.includes("Outlook") && <p className="text-muted-foreground">Outlook emails guests when a meeting is deleted, so you'll get a list of past ones to remove yourself.</p>}
              </div>}
              <p className="font-medium">This can't be undone.</p>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setFound(null)}>Back</Button>
              <Button type="button" variant="destructive" disabled={busy} onClick={erase}>{busy ? "Deleting" : "Delete for good"}</Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={find} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Delete a guest's data</DialogTitle>
              <DialogDescription>When a guest asks you to forget them, find them by email. You'll see what's stored before anything is deleted.</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="guest_email">Guest's email</Label>
              <Input id="guest_email" type="email" required autoComplete="off" value={email} onChange={(e) => { setEmail(e.target.value); setFound(null); }} aria-describedby={nothing ? "guest_none" : undefined} />
              {nothing && <p id="guest_none" role="status" className="text-sm text-muted-foreground">Nothing is stored for this email. Check the spelling, or ask which address they booked with.</p>}
            </div>
            <DialogFooter><Button type="submit" disabled={busy}>Find</Button></DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
