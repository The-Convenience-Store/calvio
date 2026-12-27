import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Code, Upload } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { Checkbox } from "@/ui/checkbox";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { RadioGroup, RadioGroupItem } from "@/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Switch } from "@/ui/switch";
import { Textarea } from "@/ui/textarea";
import { act, config, inDesktop } from "../api";
import type { Profile } from "../format";
import { Access } from "./Access";
import { SignInMethods } from "./SignInMethods";
import { YourData } from "./YourData";
import { PlanCard } from "./PlanCard";
import { ZoomCard } from "../calendar/ZoomCard";
import { ZapierCard } from "../hooks/ZapierCard";
import { OwnAddressCard } from "./OwnAddressCard";
import { BlockedGuests } from "./BlockedGuests";
import { EmbedDialog } from "../events/EmbedDialog";
import { Branding } from "./Branding";
import { WebhooksCard } from "../hooks/WebhooksCard";
import { WorkflowsCard } from "../messages/WorkflowsCard";
import { TextsCard } from "../messages/TextsCard";

const TYPES = ["image/jpeg", "image/png", "image/webp"];

export function Settings({ me, onChange }: { me: Profile; onChange: (p: Profile) => void }) {
  const [p, setP] = useState(me);
  const [saving, setSaving] = useState(false);
  const [embedding, setEmbedding] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const zones = useMemo(() => Intl.supportedValuesOf?.("timeZone") ?? [], []);
  const set = (k: keyof Profile) => (v: unknown) => setP((x) => ({ ...x, [k]: v }));
  // The minutes picked last, so turning reminders off and on again keeps them.
  const [lead, setLead] = useState(me.notify_minutes || 10);
  const canNotify = typeof Notification !== "undefined";
  const notify = async (on: boolean) => {
    // Asked from the click itself, since browsers ignore a permission prompt that comes later.
    if (on && (await Notification.requestPermission()) !== "granted") return toast.error("Notifications are blocked. Allow them for this site in your browser or system settings, then try again.");
    set("notify_minutes")(on ? lead : 0);
  };
  const field = (k: keyof Profile) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(k)(e.target.value);

  const photo = async (f?: File) => {
    if (file.current) file.current.value = "";
    if (!f) return;
    if (!TYPES.includes(f.type)) return toast.error("Choose a JPEG, PNG or WebP image");
    if (f.size > 2 * 1024 * 1024) return toast.error("Photo must be up to 2 MB");
    try {
      const res = await act<Profile>("update_profile", { photo_base64: await shrink(f) });
      setP((x) => ({ ...x, photo_url: res.photo_url })); onChange({ ...me, photo_url: res.photo_url }); toast.success("Photo updated");
    } catch (e: any) { toast.error(e.message); }
  };
  const removePhoto = async () => {
    try { await act("update_profile", { remove_photo: true }); setP((x) => ({ ...x, photo_url: null })); onChange({ ...me, photo_url: null }); toast.success("Photo removed"); }
    catch (e: any) { toast.error(e.message); }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await act<Profile>("update_profile", {
        name: p.name, handle: p.handle, email: p.email ?? "", welcome: p.welcome ?? "", timezone: p.timezone,
        time_format: p.time_format, remind_24h: !!p.remind_24h, remind_1h: !!p.remind_1h, notify_minutes: p.notify_minutes ?? 0,
        brand_color: p.brand_color ?? null, open_color: p.open_color ?? null, hide_app_name: !!p.hide_app_name,
        ...((p.guest_lang ?? null) !== (me.guest_lang ?? null) ? { guest_lang: p.guest_lang } : {}),
      });
      const moved = res.handle !== me.handle;
      onChange({ ...me, ...res });
      setP((x) => ({ ...x, guest_sender: res.guest_sender }));
      toast.success(moved ? "Saved. Your links now start with " + location.host + "/" + res.handle : "Settings saved");
    } catch (e: any) { toast.error(e.message); }
    setSaving(false);
  };

  return (
    <div className="settings">
    <form onSubmit={save} className="pb-8">
      <Card>
        <CardHeader><CardTitle>Profile</CardTitle><CardDescription>Guests see your name and photo on your booking pages.</CardDescription></CardHeader>
        <CardContent className="grid gap-6">
          <div className="flex flex-wrap items-center gap-4">
            <Avatar className="size-16">
              {p.photo_url && <AvatarImage src={p.photo_url} alt="Your photo" />}
              <AvatarFallback className="bg-accent text-xl text-accent-foreground">{p.name.trim().charAt(0).toUpperCase() || "?"}</AvatarFallback>
            </Avatar>
            <div className="grid gap-2">
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => file.current?.click()}><Upload />Upload photo</Button>
                {p.photo_url && (
                  <AlertDialog>
                    <AlertDialogTrigger asChild><Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive">Remove</Button></AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Remove your photo?</AlertDialogTitle>
                        <AlertDialogDescription>Guests see the first letter of your name instead. To bring the photo back, upload it again.</AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Keep photo</AlertDialogCancel>
                        <AlertDialogAction variant="destructive" onClick={removePhoto}>Remove photo</AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}
              </div>
              <p className="text-xs text-muted-foreground">JPEG, PNG or WebP, up to 2 MB.</p>
            </div>
            <input ref={file} type="file" accept={TYPES.join(",")} className="sr-only" aria-label="Photo" tabIndex={-1} onChange={(e) => photo(e.target.files?.[0])} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid content-start gap-2">
              <Label htmlFor="name">Name</Label>
              <Input id="name" required maxLength={100} autoComplete="name" value={p.name} onChange={field("name")} />
            </div>
            <div className="grid content-start gap-2">
              <Label htmlFor="email">Email</Label>
              <Input id="email" type="email" maxLength={200} autoComplete="email" value={p.email ?? ""} onChange={field("email")} aria-describedby="email-hint" />
              <p id="email-hint" className="text-xs text-muted-foreground">Booking emails to you go here.</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Booking page</CardTitle><CardDescription>Your link, and what guests read first.</CardDescription></CardHeader>
        <CardContent className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="handle">Handle</Label>
            <div className="flex rounded-md shadow-xs">
              <span className="inline-flex items-center rounded-l-md border border-r-0 bg-muted px-3 text-sm text-muted-foreground">{location.host}/</span>
              <Input id="handle" className="rounded-l-none" required minLength={3} maxLength={30} pattern="[a-z0-9][a-z0-9\-]{1,28}[a-z0-9]"
                title="3 to 30 lowercase letters, digits or dashes" value={p.handle} onChange={(e) => set("handle")(e.target.value.toLowerCase())} aria-describedby="handle-hint" />
            </div>
            <p id="handle-hint" className="text-xs text-muted-foreground">Your booking links start with this. Old links keep working if you change it.</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="outline" onClick={() => setEmbedding(true)}><Code />Add to your site</Button>
            <p className="text-sm text-muted-foreground">Put your booking page on your own website.</p>
          </div>
          <EmbedDialog path={"/" + me.handle} what="your booking page" color={me.brand_color} open={embedding} onOpenChange={setEmbedding} />
          <div className="grid gap-2">
            <Label htmlFor="welcome">Welcome message</Label>
            <Textarea id="welcome" rows={3} maxLength={500} placeholder="Optional" value={p.welcome ?? ""} onChange={field("welcome")} />
          </div>
          {(p.guest_langs?.length ?? 0) > 1 && <div className="grid gap-2">
            <Label htmlFor="guest-lang">Language for guests</Label>
            <Select value={p.guest_lang ?? "own"} onValueChange={(v) => set("guest_lang")(v === "own" ? null : v)}>
              <SelectTrigger id="guest-lang" className="w-full sm:w-72" aria-describedby="guest-lang-hint"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="own">Each guest's own</SelectItem>
                {p.guest_langs!.map((l) => <SelectItem key={l.code} value={l.code}>{l.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <p id="guest-lang-hint" className="text-xs text-muted-foreground">For your booking pages and the emails guests get. What you write yourself stays as you wrote it.</p>
          </div>}
        </CardContent>
      </Card>

      <Branding p={p} saved={me} set={set} onLogo={({ logo_url }) => { setP((x) => ({ ...x, logo_url })); onChange({ ...me, logo_url }); }} />

      <Card>
        <CardHeader><CardTitle>Time</CardTitle><CardDescription>How times show for you.</CardDescription></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="grid content-start gap-2">
            <Label htmlFor="timezone">Timezone</Label>
            <Input id="timezone" list="settings-zones" required value={p.timezone ?? ""} onChange={field("timezone")} />
            <datalist id="settings-zones">{zones.map((z) => <option key={z} value={z} />)}</datalist>
          </div>
          <div className="grid content-start gap-2">
            <Label>Time format</Label>
            <RadioGroup value={p.time_format ?? "12h"} onValueChange={set("time_format")} aria-label="Time format">
              <Label className="font-normal"><RadioGroupItem value="12h" />12 hour, like 2:30 PM</Label>
              <Label className="font-normal"><RadioGroupItem value="24h" />24 hour, like 14:30</Label>
            </RadioGroup>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Guest reminders</CardTitle>
          <CardDescription>{p.emails === "on" ? "Emails go to guests before they meet you." : "Emails are off on this server, so nothing is sent. See the self-hosting guide to turn them on."}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          <Label className="font-normal"><Checkbox checked={!!p.remind_24h} onCheckedChange={(v) => set("remind_24h")(v === true)} />Email guests 24 hours before</Label>
          <Label className="font-normal"><Checkbox checked={!!p.remind_1h} onCheckedChange={(v) => set("remind_1h")(v === true)} />Email guests 1 hour before</Label>
        </CardContent>
      </Card>

      {!inDesktop && <Card>
        <CardHeader>
          <CardTitle>Meeting reminders</CardTitle>
          <CardDescription>
            {canNotify ? `A notification before each confirmed meeting, on every device where you allow them. It only arrives while ${config.appName} is open.`
              : "This browser can't show notifications. Use another browser."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Label className="font-normal"><Switch checked={!!p.notify_minutes} disabled={!canNotify} onCheckedChange={notify} />Notify me before meetings</Label>
          <Select value={String(p.notify_minutes || lead)} disabled={!p.notify_minutes} onValueChange={(v) => { setLead(Number(v)); set("notify_minutes")(Number(v)); }}>
            <SelectTrigger className="w-44" aria-label="How long before"><SelectValue /></SelectTrigger>
            <SelectContent>{[5, 10, 15, 30].map((m) => <SelectItem key={m} value={String(m)}>{m} minutes before</SelectItem>)}</SelectContent>
          </Select>
          {/* The setting follows the account, but each device has to allow notifications on its own. */}
          {canNotify && !!p.notify_minutes && Notification.permission !== "granted" && (
            <Button type="button" variant="outline" size="sm" onClick={() => notify(true)}>Allow notifications on this device</Button>
          )}
        </CardContent>
      </Card>}

      <div className="flex justify-end"><Button type="submit" disabled={saving}>Save settings</Button></div>
    </form>
    <WorkflowsCard />
    <TextsCard />
    <PlanCard />
    <OwnAddressCard />
    <BlockedGuests />
    <ZoomCard />
    <ZapierCard />
    <WebhooksCard />
    <SignInMethods />
    <Access />
    <YourData me={me} />
    </div>
  );
}

/** Crops to a centred square of at most 512 pixels, as JPEG, before upload. */
function shrink(f: File): Promise<string> {
  return createImageBitmap(f).then((img) => {
    const side = Math.min(img.width, img.height), c = document.createElement("canvas");
    c.width = c.height = Math.min(512, side);
    c.getContext("2d")!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, c.width, c.height);
    return new Promise((done) => c.toBlob((b) => { const r = new FileReader(); r.onload = () => done(r.result as string); r.readAsDataURL(b!); }, "image/jpeg", 0.88));
  });
}
