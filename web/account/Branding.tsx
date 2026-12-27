import { useRef } from "react";
import { toast } from "sonner";
import { Upload } from "lucide-react";
import { Button } from "@/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/ui/alert-dialog";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { Switch } from "@/ui/switch";
import { brandTokens, isColor } from "../../server/pages/brand";
import { act } from "../api";
import type { Profile } from "../format";

// The app's own blue as #rrggbb, for the preview and the colour picker's starting point.
const USUAL = "#2f6b52";
const TYPES = ["image/png", "image/jpeg"];

/** The owner's logo and colours on guest pages and emails. The logo saves at once, like the photo; the rest saves with the form. */
export function Branding({ p, saved, set, onLogo }: { p: Profile; saved: Profile; set: (k: keyof Profile) => (v: unknown) => void; onLogo: (res: Profile) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const send = async (args: Record<string, unknown>, done: string) => {
    try { onLogo(await act<Profile>("update_profile", args)); toast.success(done); }
    catch (e: any) { toast.error(e.message); }
  };
  const upload = async (f?: File) => {
    if (file.current) file.current.value = "";
    if (!f) return;
    if (!TYPES.includes(f.type)) return toast.error("Choose a PNG or JPEG image");
    if (f.size > 2 * 1024 * 1024) return toast.error("Logo must be up to 2 MB");
    const logo_base64 = await fit(f).catch(() => null);
    if (!logo_base64) return toast.error("That image didn't open. Try another file.");
    await send({ logo_base64 }, "Logo updated");
  };
  const button = isColor(p.brand_color) ? p.brand_color : null, open = isColor(p.open_color) ? p.open_color : null;
  const { light, night } = brandTokens(button ?? USUAL, open);
  const moved = button ? [light["--primary"] !== button && "darker by day", night["--primary"] !== button && "lighter at night"].filter(Boolean).join(" and ") : "";
  const unsaved = !!p.hide_app_name !== !!saved.hide_app_name || p.name !== saved.name;

  return (
    <Card>
      <CardHeader><CardTitle>Branding</CardTitle><CardDescription>Guests see these on your booking page and in their emails.</CardDescription></CardHeader>
      <CardContent className="grid gap-6">
        <div className="flex flex-wrap items-center gap-4">
          {p.logo_url && <img src={p.logo_url} alt="Your logo" className="max-h-16 max-w-50 rounded-sm dark:bg-white dark:p-2" />}
          <div className="grid gap-2">
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => file.current?.click()}><Upload />Upload logo</Button>
              {p.logo_url && (
                <AlertDialog>
                  <AlertDialogTrigger asChild><Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive">Remove</Button></AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Remove your logo?</AlertDialogTitle>
                      <AlertDialogDescription>It also disappears from emails guests already have. To bring it back, upload it again.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Keep logo</AlertDialogCancel>
                      <AlertDialogAction variant="destructive" onClick={() => send({ remove_logo: true }, "Logo removed")}>Remove logo</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}
            </div>
            <p className="text-xs text-muted-foreground">PNG or JPEG, up to 2 MB.</p>
          </div>
          <input ref={file} type="file" accept={TYPES.join(",")} className="sr-only" aria-label="Logo" tabIndex={-1} onChange={(e) => upload(e.target.files?.[0])} />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Color id="brand_color" label="Button colour" value={p.brand_color} shown={button ?? USUAL} onChange={set("brand_color")} />
          <Color id="open_color" label="Open times colour" value={p.open_color} shown={open ?? light["--open"]} onChange={set("open_color")} />
        </div>

        <div className="grid gap-2">
          <div className="grid gap-3 sm:grid-cols-2">
            <Preview name="Day" colors={light} page="#f4eee3" ink="#17130f" logo={p.logo_url} owner={p.name} />
            <Preview name="Night" colors={night} page="#1c1c1e" ink="#ededed" logo={p.logo_url} owner={p.name} />
          </div>
          <p className="text-xs text-muted-foreground" aria-live="polite">{moved ? `Your button colour shows ${moved}, so it stays easy to read.` : ""}</p>
        </div>

        <div className="grid gap-2">
          <Label className="font-normal"><Switch checked={!!p.hide_app_name} onCheckedChange={set("hide_app_name")} />Hide the app's name from guests</Label>
          <p className="text-xs text-muted-foreground">Emails to guests come under your name, and the app's icon leaves your page's tab.</p>
          {p.guest_sender && !unsaved && <p className="text-xs break-words text-muted-foreground">Guests now see emails from {p.guest_sender}{p.hide_app_name && !p.guest_sender.startsWith('"') ? ". Your name shows once your sign-in email is verified." : ""}</p>}
        </div>
      </CardContent>
    </Card>
  );
}

function Color({ id, label, value, shown, onChange }: { id: string; label: string; value?: string | null; shown: string; onChange: (v: string | null) => void }) {
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <input type="color" aria-label={`Pick the ${label.toLowerCase()}`} value={shown} onChange={(e) => onChange(e.target.value)} className="h-9 w-11 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-1" />
        <Input id={id} value={value ?? ""} placeholder="Usual colour" maxLength={7} pattern="#[0-9a-fA-F]{6}" title="A colour like #2f6b52" spellCheck={false} autoComplete="off" onChange={(e) => onChange(e.target.value.trim().toLowerCase() || null)} />
        {value && <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>Reset</Button>}
      </div>
    </div>
  );
}

/** A small booking page in the colours guests get, whichever mode the dashboard is in. */
function Preview({ name, colors, page, ink, logo, owner }: { name: string; colors: Record<string, string>; page: string; ink: string; logo?: string | null; owner: string }) {
  const day = (n: number, kind: "open" | "picked" | "") => (
    <span key={n} className="grid h-8 place-items-center rounded-sm" style={kind === "picked" ? { background: colors["--primary"], color: colors["--primary-foreground"] } : kind ? { background: colors["--open"], color: colors["--open-foreground"] } : { opacity: 0.6 }}>{n}</span>
  );
  return (
    <figure className="grid gap-2">
      <div aria-hidden="true" className="overflow-hidden rounded-md border text-xs" style={{ background: page, color: ink }}>
        <div className="grid min-h-16 content-center gap-2 px-4 py-3 font-medium" style={{ background: colors["--brand"] }}>
          {logo && <img src={logo} alt="" className="max-h-8 max-w-32 justify-self-start rounded-sm" style={name === "Night" ? { background: "#ffffff", padding: 4 } : undefined} />}
          <span className="truncate">{owner}</span>
        </div>
        <div className="grid gap-3 p-4">
          <div className="grid grid-cols-5 gap-1">{day(11, "")}{day(12, "open")}{day(13, "picked")}{day(14, "open")}{day(15, "open")}</div>
          <div className="flex items-center gap-3">
            <span className="rounded-md px-3 py-1.5 font-medium" style={{ background: colors["--primary"], color: colors["--primary-foreground"] }}>Book it</span>
            <span className="underline" style={{ color: colors["--primary"] }}>Move</span>
          </div>
        </div>
      </div>
      <figcaption className="text-xs text-muted-foreground">{name}</figcaption>
    </figure>
  );
}

/** Shrinks a logo to what the pages need at double size, so emails load quickly. Keeps a PNG's see-through parts. */
async function fit(f: File): Promise<string> {
  const img = await createImageBitmap(f), scale = Math.min(1, 800 / img.width, 256 / img.height), c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * scale)); c.height = Math.max(1, Math.round(img.height * scale));
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL(f.type, 0.92);
}
