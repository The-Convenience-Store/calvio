import { Label } from "@/ui/label";
import { Switch } from "@/ui/switch";

/** Whether a group's guests are on one another's invite. Only Google and Outlook invites can show them, so other calendars get the line alone. */
export function SeeEachOther({ invites, hide, locked, onChange }: { invites: boolean; hide: boolean; locked?: boolean; onChange: (hide: boolean) => void }) {
  if (!invites) return <p className="text-sm text-muted-foreground">Guests can't see each other's names or emails.</p>;
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="grid gap-1">
        <Label htmlFor="see_guests">Guests can see each other</Label>
        <p id="see_guests_hint" className="text-sm text-muted-foreground">{hide ? "Each guest only sees themselves on the invite. In the meeting, they can still see who's there." : "The invite shows their names and emails."}</p>
      </div>
      <Switch id="see_guests" aria-describedby="see_guests_hint" checked={!hide} disabled={locked} onCheckedChange={(on) => onChange(!on)} />
    </div>
  );
}
