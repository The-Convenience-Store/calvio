import { useEffect, useState } from "react";
import { toast } from "sonner";
import { TriangleAlert } from "lucide-react";
import { Button } from "@/ui/button";
import { Card } from "@/ui/card";
import { Skeleton } from "@/ui/skeleton";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { act } from "../api";

type ZoomStatus = { configured: boolean; connected: boolean; account?: string | null; needs_reconnect?: boolean; };

/** Connects the owner's Zoom account, so event types can use Zoom. */
export function ZoomCard() {
  const [s, setS] = useState<ZoomStatus | null>(null);
  const [asking, setAsking] = useState(false);
  const load = () => act<ZoomStatus>("zoom_status").then(setS, (e) => toast.error(e.message));
  useEffect(() => { load(); }, []);
  if (!s) return <Skeleton className="h-24 rounded-xl" />;

  const disconnect = async () => {
    try { await act("disconnect_zoom"); toast.success("Zoom disconnected"); load(); } catch (e: any) { toast.error(e.message); }
  };
  return (
    <Card className="flex-row flex-wrap items-center gap-4 p-5">
      <div className="grid min-w-0 flex-1 gap-0.5">
        {!s.configured ? (
          <>
            <h2 className="font-medium">Zoom</h2>
            <p className="text-sm text-muted-foreground">Add ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET and TOKEN_KEY to the server's settings to connect Zoom. See the self-hosting guide.</p>
          </>
        ) : s.needs_reconnect ? (
          <>
            <h2 className="flex items-center gap-2 font-medium"><TriangleAlert className="size-4 text-amber-600 dark:text-amber-400" aria-hidden />Reconnect Zoom</h2>
            <p className="text-sm text-muted-foreground">Zoom stopped letting us make meetings for {s.account ?? "your account"}. Reconnect to fix it.</p>
          </>
        ) : s.connected ? (
          <>
            <h2 className="flex items-center gap-2 font-medium"><span className="size-2 rounded-full bg-open-foreground" aria-hidden />Zoom connected</h2>
            <p className="text-sm text-muted-foreground">{s.account ? s.account + ". " : ""}Event types set to Zoom get a new meeting for each booking.</p>
          </>
        ) : (
          <>
            <h2 className="font-medium">Connect Zoom</h2>
            <p className="text-sm text-muted-foreground">Then choose Zoom as an event type's location, and each booking gets its own meeting.</p>
          </>
        )}
      </div>
      {s.configured && (s.connected ? (
        <div className="flex flex-wrap gap-2">
          {s.needs_reconnect && <Button asChild><a href="/oauth/zoom/start">Reconnect</a></Button>}
          <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setAsking(true)}>Disconnect</Button>
        </div>
      ) : <Button asChild><a href="/oauth/zoom/start">Connect Zoom</a></Button>)}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect Zoom?</AlertDialogTitle>
            <AlertDialogDescription>Meetings already booked stay in Zoom. New Zoom bookings won't get a link until you connect it again.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay connected</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={disconnect}>Disconnect</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
