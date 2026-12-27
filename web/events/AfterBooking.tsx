import { Plus, X } from "lucide-react";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { RadioGroup, RadioGroupItem } from "@/ui/radio-group";
import { Textarea } from "@/ui/textarea";
import { nextUrl, type AfterBooking } from "../../server/bookings/after";

export type AfterDraft = { kind: "usual" | "message" | "redirect"; text: string; links: { key: string; label: string; url: string }[]; url: string; pass: string[] };

/** Everything typed so far, so switching between the choices loses nothing. */
export const toAfterDraft = (a?: AfterBooking | null): AfterDraft => ({
  kind: a?.kind ?? "usual", text: a?.kind === "message" ? a.text : "",
  links: a?.kind === "message" ? a.links.map((l) => ({ ...l, key: crypto.randomUUID() })) : [],
  url: a?.kind === "redirect" ? a.url : "", pass: a?.kind === "redirect" ? a.pass : [],
});
export const fromAfterDraft = (d: AfterDraft) =>
  d.kind === "message" ? { kind: "message", text: d.text, links: d.links.map(({ label, url }) => ({ label, url })) } : d.kind === "redirect" ? { kind: "redirect", url: d.url, pass: d.pass } : null;

export const AFTER_SUMMARY = { usual: "Usual confirmation", message: "Your own message", redirect: "Your own page" };
const EXTRAS = [["event", "Which event type"], ["start", "Start time"], ["minutes", "Length"]] as const;

/** What guests see once they've booked. */
export function AfterBookingFields({ d, set, approval, et }: { d: AfterDraft; set: (d: AfterDraft) => void; approval: boolean; et: { slug: string; minutes: number } }) {
  const link = (i: number, patch: object) => set({ ...d, links: d.links.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const sample = /^https:/i.test(d.url.trim()) && URL.canParse(d.url.trim()) ? nextUrl({ url: d.url.trim(), pass: d.pass }, et, Date.UTC(2027, 0, 15, 10)) : "";
  return (
    <>
      <RadioGroup value={d.kind} onValueChange={(k) => set({ ...d, kind: k as AfterDraft["kind"] })} aria-label="After booking">
        <Label className="font-normal"><RadioGroupItem value="usual" />Show the usual confirmation</Label>
        <Label className="font-normal"><RadioGroupItem value="message" />Show my own message</Label>
        <Label className="font-normal"><RadioGroupItem value="redirect" />Send guests to my page</Label>
      </RadioGroup>
      {d.kind === "message" && (
        <>
          <div className="grid gap-2">
            <Label htmlFor="after_text">Message</Label>
            <Textarea id="after_text" rows={4} required maxLength={1000} placeholder="Please fill in the short form before we meet." value={d.text} onChange={(e) => set({ ...d, text: e.target.value })} />
            <p className="text-sm text-muted-foreground">It shows on the confirmation and on the guest's booking page.{approval && " Guests who need approval see this once you approve."}</p>
          </div>
          {d.links.map((l, i) => (
            <div key={l.key} className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[1fr_1.5fr_auto]">
              <Input aria-label={`Name of link ${i + 1}`} required maxLength={60} placeholder="Intake form" value={l.label} onChange={(e) => link(i, { label: e.target.value })} />
              <Input className="col-start-1 sm:col-start-2" type="url" aria-label={`Address of link ${i + 1}`} required maxLength={500} placeholder="https://" value={l.url} onChange={(e) => link(i, { url: e.target.value })} />
              <Button type="button" variant="ghost" size="icon" className="col-start-2 row-start-1 text-destructive hover:text-destructive sm:col-start-3" aria-label={`Remove link ${i + 1}`} onClick={() => set({ ...d, links: d.links.filter((_, j) => j !== i) })}><X /></Button>
            </div>
          ))}
          {d.links.length < 3 && <Button type="button" variant="outline" className="justify-self-start" onClick={() => set({ ...d, links: [...d.links, { key: crypto.randomUUID(), label: "", url: "" }] })}><Plus />Add a link</Button>}
        </>
      )}
      {d.kind === "redirect" && (
        <>
          <div className="grid gap-2">
            <Label htmlFor="after_url">Page address</Label>
            <Input id="after_url" type="url" required maxLength={500} placeholder="https://" value={d.url} onChange={(e) => set({ ...d, url: e.target.value })} />
            <p className="text-sm text-muted-foreground">Guests go there once they've booked.{approval && " Guests who need approval stay on your booking page."}</p>
          </div>
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">Add to the address</legend>
            {EXTRAS.map(([k, label]) => (
              <Label key={k} className="font-normal"><Checkbox checked={d.pass.includes(k)} onCheckedChange={(on) => set({ ...d, pass: on === true ? [...d.pass, k] : d.pass.filter((p) => p !== k) })} />{label}</Label>
            ))}
            <p className="text-sm text-muted-foreground">Nothing about the guest is ever added.</p>
          </fieldset>
          {sample && <div className="grid gap-2 text-sm"><p className="font-medium">Example of where a guest goes</p><p className="rounded-md border bg-muted p-3 text-xs break-all">{sample}</p></div>}
        </>
      )}
    </>
  );
}
