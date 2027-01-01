import { useState } from "react";
import { toast } from "sonner";
import { Download } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { act } from "../api";
import type { Profile } from "../format";
import { GuestData } from "./GuestData";

/** Export everything as JSON, delete one guest's details, or close the account. */
export function YourData({ me }: { me: Profile }) {
  const [guest, setGuest] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);

  const download = async () => {
    try {
      const data = await act("export_data");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      a.download = `${me.handle}-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e: any) { toast.error(e.message); }
  };
  const remove = async () => {
    setBusy(true);
    let started = false;
    try { while (!(await act<{ deleted: boolean }>("delete_account")).deleted) started = true; location.href = "/login?out"; }
    catch (e: any) { toast.error(started ? "Your account is only partly deleted. Press Delete account again to finish." : e.message); setBusy(false); }
  };

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Your data</CardTitle>
          <CardDescription>Download everything as a JSON file, delete a guest's details when they ask, or close your account for good.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={download}><Download />Download your data</Button>
          <Button type="button" variant="outline" onClick={() => setGuest(true)}>Delete a guest's data</Button>
          <Button type="button" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setDeleting(true)}>Delete account</Button>
        </CardContent>
      </Card>

      <GuestData me={me} open={guest} onClose={() => setGuest(false)} />

      <AlertDialog open={deleting} onOpenChange={(o) => !busy && setDeleting(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete your account?</AlertDialogTitle>
            <AlertDialogDescription>
              Upcoming bookings are cancelled and guests get an email. Your calendar is disconnected, agent tokens stop working, and everything else is removed. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep my account</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); remove(); }} variant="destructive">Delete account</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
