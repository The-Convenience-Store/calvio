import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { copy } from "../ui/copy";
import { Copy, KeyRound } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";

type Token = { id: string; name: string; scope?: string; created_at: number; last_used_at: number | null };

// Sessions and tokens take a signed-in person, never an MCP token, so they have their own endpoint.
export async function account<T>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch("/api/account", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, ...args }) });
  if (r.status === 401) { location.href = "/login"; throw new Error("Signed out"); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || "That didn't work. Try again.");
  return body.result;
}

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/** MCP tokens for the owner's AI agents, and signing out everywhere. */
export function Access() {
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<{ name: string; token: string } | null>(null);
  const [revoking, setRevoking] = useState<Token | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const logoutAll = useRef<HTMLFormElement>(null);

  useEffect(() => { account<Token[]>("list_tokens").then((all) => setTokens(all.filter((t) => t.scope !== "zapier"))).catch((e) => toast.error(e.message)); }, []);

  const make = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const t = await account<Token & { token: string }>("create_token", { name });
      setFresh({ name: t.name, token: t.token }); setName("");
      setTokens((xs) => [{ id: t.id, name: t.name, created_at: Date.now(), last_used_at: null }, ...(xs ?? [])]);
    } catch (e: any) { toast.error(e.message); }
  };
  const revoke = async (t: Token) => {
    try { await account("revoke_token", { id: t.id }); setTokens((xs) => xs?.filter((x) => x.id !== t.id) ?? null); toast.success(t.name + " revoked"); }
    catch (e: any) { toast.error(e.message); }
  };

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>AI agents</CardTitle>
          <CardDescription>Give each agent its own token so it can use your booking tools over MCP. Revoke one any time.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <form onSubmit={make} className="flex flex-wrap items-end gap-2">
            <div className="grid flex-1 gap-2">
              <Label htmlFor="token-name">Token name</Label>
              <Input id="token-name" required maxLength={60} placeholder="Claude on my laptop" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <Button type="submit"><KeyRound />Make token</Button>
          </form>
          {fresh && (
            <div role="status" className="grid gap-2 rounded-md border bg-muted/50 p-3">
              <p className="text-sm font-medium">Copy the token for {fresh.name} now. You won't see it again.</p>
              <div className="flex gap-2">
                <Input readOnly value={fresh.token} className="font-mono text-xs" aria-label={"Token for " + fresh.name} onFocus={(e) => e.target.select()} />
                <Button type="button" variant="outline" onClick={() => copy(fresh.token, "Token copied")}><Copy />Copy</Button>
              </div>
            </div>
          )}
          {tokens && tokens.length > 0 && (
            <ul className="divide-y rounded-md border">
              {tokens.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-4 p-3">
                  <div className="grid">
                    <span className="font-medium">{t.name}</span>
                    <span className="text-xs text-muted-foreground">Made {day(t.created_at)}. {t.last_used_at ? "Last used " + day(t.last_used_at) + "." : "Not used yet."}</span>
                  </div>
                  <Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setRevoking(t)}>Revoke</Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Devices</CardTitle><CardDescription>Sign out on every browser and desktop app where you're signed in. Agent tokens keep working.</CardDescription></CardHeader>
        <CardContent>
          <form ref={logoutAll} method="post" action="/logout?all"><Button type="button" variant="outline" onClick={() => setSigningOut(true)}>Sign out of all devices</Button></form>
        </CardContent>
      </Card>

      <AlertDialog open={revoking !== null} onOpenChange={(o) => !o && setRevoking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke {revoking?.name}?</AlertDialogTitle>
            <AlertDialogDescription>Any agent using it loses access right away. This can't be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => revoking && revoke(revoking)}>Revoke</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={signingOut} onOpenChange={setSigningOut}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out of all devices?</AlertDialogTitle>
            <AlertDialogDescription>You'll be signed out here too and need to sign in again. Agent tokens keep working.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay signed in</AlertDialogCancel>
            <AlertDialogAction onClick={() => logoutAll.current?.requestSubmit()}>Sign out everywhere</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
