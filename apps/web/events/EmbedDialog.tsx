import { useState } from "react";
import { copy, linkShared } from "../ui/copy";
import { brandTokens } from "../../server/pages/brand";
import { Copy } from "lucide-react";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/ui/tabs";

const STYLES = [
  { id: "inline", label: "On the page", hint: "The booking page sits inside yours and grows to fit." },
  { id: "popup", label: "Popup", hint: "Any button or link with this attribute opens booking over your page." },
  { id: "button", label: "Floating button", hint: "A button stays in the corner of every page that has this script." },
] as const;

/** The code an owner pastes into their own site, for one event type or their whole page. Kept in step with embedCode in apps/server/pages/embed.ts. */
export function snippet(style: (typeof STYLES)[number]["id"], path: string, color?: string | null, origin = location.origin) {
  const { light } = brandTokens(color), colors = color ? ` data-color="${light["--primary"]}" data-text-color="${light["--primary-foreground"]}"` : "";
  const script = `<script src="${origin}/embed.js" async></script>`;
  if (style === "inline") return `<div data-booking-inline="${path}"></div>\n${script}`;
  if (style === "popup") return `<button data-booking-popup="${path}">Book a time</button>\n${script}`;
  return `<script src="${origin}/embed.js" data-button="${path}" data-label="Book a time"${colors} async></script>`;
}

export function EmbedDialog({ path, what, color, open, onOpenChange }: { path: string; what: string; color?: string | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [style, setStyle] = useState<string>("inline");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add {what} to your site</DialogTitle>
          <DialogDescription>Paste this code into your website. Guests book without leaving it.</DialogDescription>
        </DialogHeader>
        <Tabs value={style} onValueChange={setStyle}>
          <TabsList className="w-full @max-[15.625rem]:h-auto! @max-[15.625rem]:flex-wrap">
            {STYLES.map((s) => <TabsTrigger key={s.id} value={s.id} className="@max-[15.625rem]:h-auto @max-[15.625rem]:whitespace-normal">{s.label}</TabsTrigger>)}
          </TabsList>
          {STYLES.map((s) => {
            const code = snippet(s.id, path, color);
            return (
              <TabsContent key={s.id} value={s.id} className="grid min-w-0 grid-cols-1 gap-3">
                <p className="text-sm text-muted-foreground">{s.hint}</p>
                <pre className="overflow-x-auto rounded-md border bg-muted p-3 text-xs"><code>{code}</code></pre>
                <Button variant="outline" className="max-w-full justify-self-start @max-[15.625rem]:h-auto @max-[15.625rem]:min-h-9 @max-[15.625rem]:whitespace-normal" onClick={() => copy(code, "Code copied").then((ok) => { if (ok) linkShared(); })}>
                  <Copy />Copy code
                </Button>
              </TabsContent>
            );
          })}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
