import { useEffect, useState } from "react";
import { toast } from "sonner";
import { startRegistration } from "@simplewebauthn/browser";
import { KeyRound } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { config, inDesktop, type SignInMethods as Available } from "../api";
import { account } from "./Access";

type Method = { id: string; kind: string; email?: string; verified?: boolean; name?: string; created_at: number; last_used_at?: number | null };
type List = { methods: Method[]; available: Available; updates: boolean; telemetry: boolean };

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const KINDS: Record<string, string> = { google: "Google", github: "GitHub", cloudflare: "Cloudflare Access", email: "Email link", password: "Password" };

/** The ways this person signs in on a self-hosted server. The hosted version keeps these on its account page, so nothing shows there. */
export function SignInMethods() {
  const [list, setList] = useState<List | null>(null);
  const [removing, setRemoving] = useState<Method | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => account<List>("sign_in_methods").then(setList).catch(() => setList(null));
  useEffect(() => { load(); }, []);
  if (!list) return null;

  const label = (m: Method) => m.kind === "passkey" ? m.name || "Passkey" : m.kind === "oidc" ? list.available.company || "Company sign-in" : KINDS[m.kind] ?? m.kind;
  const password = list.methods.find((m) => m.kind === "password");
  // Adding one also confirms the password's email when it's the same address.
  const providers = Object.entries({
    "/auth/google/start?link": list.available.google && "Google", "/auth/github/start?link": list.available.github && "GitHub",
    "/auth/oidc/start?link": list.available.company, "/auth/cloudflare?link": list.available.cloudflare && "Cloudflare Access",
  }).filter((p): p is [string, string] => Boolean(p[1]));

  const addPasskey = async () => {
    setBusy(true);
    try {
      const optionsJSON = await account<any>("passkey_options");
      const response = await startRegistration({ optionsJSON }).catch(() => { throw new Error("The passkey wasn't added."); });
      await account("add_passkey", { response });
      toast.success("Passkey added"); await load();
    } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const remove = async (m: Method) => {
    try { await account("remove_method", { id: m.id }); toast.success(label(m) + " removed"); await load(); }
    catch (e: any) { toast.error(e.message); }
  };
  const confirm = async () => {
    try { await account("confirm_email"); toast.success("Check your email for the link. Open it in this browser."); }
    catch (e: any) { toast.error(e.message); }
  };
  const setUpdates = async (on: boolean) => {
    try { await account("set_updates", { on }); toast.success(on ? "You'll get product updates" : "Your email will be removed from product updates"); await load(); }
    catch (e: any) { toast.error(e.message); }
  };
  const savePassword = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, f = Object.fromEntries(new FormData(form));
    try {
      const res = await account<{ set?: boolean; email?: string; changed?: boolean }>("set_password", f);
      toast.success(res.changed ? "Password changed" : "Password set. Sign in with " + res.email);
      form.reset(); await load();
    } catch (e: any) { toast.error(e.message); }
  };

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Sign-in methods</CardTitle>
          <CardDescription>
            The ways you sign in. Keep at least one. Adding or removing one asks you to have signed in in the last few minutes.{inDesktop && " Add a passkey, Google or GitHub, or confirm your email, from this server in your browser."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6">
          <ul className="divide-y rounded-md border">
            {list.methods.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-4 p-3">
                <div className="grid">
                  <span className="font-medium">{label(m)}</span>
                  <span className="text-xs text-muted-foreground">
                    {m.email && <>{m.email}{m.verified ? ". " : " (not confirmed). "}</>}
                    Added {day(m.created_at)}.{m.last_used_at ? " Last used " + day(m.last_used_at) + "." : ""}
                  </span>
                </div>
                {list.methods.length > 1 && (
                  <Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setRemoving(m)}>Remove</Button>
                )}
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap gap-2">
            {!inDesktop && <Button type="button" variant="outline" disabled={busy} onClick={addPasskey}><KeyRound />Add a passkey</Button>}
            {!inDesktop && providers.map(([href, name]) => (
              <Button key={href} asChild variant="outline"><a href={href}>Add {name}</a></Button>
            ))}
            {/* The emailed link opens in the system browser, which can't finish a confirm asked for from this window. */}
            {!inDesktop && password && !password.verified && list.available.magic && <Button type="button" variant="outline" onClick={confirm}>Confirm your email</Button>}
          </div>
          {password && !password.verified && !list.available.magic && (
            <p className="text-sm text-muted-foreground">
              This server doesn't send email, so {password.email} is confirmed by adding a sign-in with the same address{providers.length ? `, such as ${providers.map(([, n]) => n).join(" or ")}` : ""}.{inDesktop && " Do it from this server in your browser."}
            </p>
          )}

          <form onSubmit={savePassword} className="grid gap-4 sm:grid-cols-2">
            {password && (
              <div className="grid content-start gap-2">
                <Label htmlFor="pw-current">Current password</Label>
                <Input id="pw-current" name="current" type="password" required maxLength={200} autoComplete="current-password" />
              </div>
            )}
            <div className="grid content-start gap-2">
              <Label htmlFor="pw-new">{password ? "New password" : "Password"}</Label>
              <Input id="pw-new" name="password" type="password" required minLength={10} maxLength={200} autoComplete="new-password" aria-describedby="pw-new-hint" />
              <p id="pw-new-hint" className="text-xs text-muted-foreground">
                {password ? "At least 10 characters." : "At least 10 characters. You'll sign in with an email you've already confirmed."}
              </p>
            </div>
            <div className="sm:col-span-2"><Button type="submit" variant="outline">{password ? "Change password" : "Set a password"}</Button></div>
          </form>

          {/* Shown while it's on even if reports stopped, so a yes can still be taken back. */}
          {(list.telemetry || list.updates) && (
            <Label className="font-normal"><Checkbox checked={list.updates} onCheckedChange={(v) => setUpdates(v === true)} />Send my email to the {config.appName} team for product updates</Label>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={removing !== null} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing && label(removing)}?</AlertDialogTitle>
            <AlertDialogDescription>You won't be able to sign in this way until you add it again.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => removing && remove(removing)}>Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
