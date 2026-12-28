import { useState } from "react";
import { startAuthentication } from "@simplewebauthn/browser";
import { KeyRound } from "lucide-react";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { config, inDesktop } from "../api";
import { HeroArt } from "../ui/HeroArt";

export function SignIn() {
  return (
    <div className="grid min-h-svh grid-cols-1 lg:grid-cols-2">
      <div className="hidden lg:block"><HeroArt /></div>
      <main className="flex flex-col items-center justify-center gap-10 p-6 md:p-10">
        {config.hosted || inDesktop ? <Account /> : config.signin?.setup ? <SetUp /> : <SelfHosted />}
        <nav aria-label="Legal" className="flex gap-4 text-sm text-muted-foreground">
          <a href="/privacy" className="hover:text-foreground">Privacy</a>
          <a href="/terms" className="hover:text-foreground">Terms</a>
        </nav>
      </main>
    </div>
  );
}


/** Hosted, or the desktop app: signing in happens on the store's account page or in the browser. Shown after signing out, or when sign-in didn't finish. */
function Account() {
  return (
    <div className="grid w-full max-w-sm gap-6">
      <div className="grid gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Sign in to {config.appName}</h1>
        <p className="text-muted-foreground">{config.hosted ? "Use your email, Google or GitHub. New here? Signing in creates your account." : "Your browser opens to sign in, then brings you back here."}</p>
      </div>
      {config.error && <p role="alert" className="text-sm text-destructive">{config.error}</p>}
      <Button asChild size="lg" className="h-auto min-h-11 whitespace-normal"><a href="/login">Sign in or sign up</a></Button>
    </div>
  );
}

const desktop = config.signin?.desktop ?? null;

/**
 * A provider's sign-in. For the desktop app it's a POST from this page: the server answers a plain link carrying the
 * desktop request with one more click, so another site can't start one that hands the app's code over unseen.
 */
function Start({ path, link, children }: { path: string; link?: boolean; children: React.ReactNode }) {
  if (!desktop) return link ? <a href={path} className="hover:text-foreground">{children}</a>
    : <Button asChild variant="outline" size="lg" className="h-11"><a href={path}>{children}</a></Button>;
  return (
    <form method="post" action={path} className={link ? "contents" : "grid"}>
      <input type="hidden" name="desktop" value={desktop} />
      {link ? <button className="hover:text-foreground">{children}</button> : <Button variant="outline" size="lg" className="h-11">{children}</Button>}
    </form>
  );
}

/** Posts to this server's sign-in endpoints. On success the server says where to go next. */
async function post<T = { to?: string; sent?: boolean }>(path: string, body: Record<string, unknown>): Promise<T> {
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, desktop: desktop ?? undefined }) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.error || "That didn't work. Try again.");
  return out;
}

/** Runs a form action, shows its error, and follows `to` when it signs the person in. */
function useSubmit() {
  const [error, setError] = useState(config.error ?? "");
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<{ to?: string } | void>) => {
    setBusy(true); setError("");
    try {
      const res = await fn();
      if (res?.to) { location.href = res.to; return; }
    } catch (e: any) { setError(e.message); }
    setBusy(false);
  };
  return { error, busy, run };
}

function Field({ id, label, ...props }: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} name={id} className="h-11" {...props} />
    </div>
  );
}

/** The form's fields, with the product-updates box as a yes or no. */
const fields = (form: HTMLFormElement): Record<string, unknown> => { const f = Object.fromEntries(new FormData(form)); return { ...f, updates: f.updates === "on" }; };

/** Unticked by default, and only on a server that sends install reports. */
function Updates() {
  if (!config.signin?.updates) return null;
  return <Label className="font-normal"><Checkbox name="updates" />Send my email to the {config.appName} team for product updates</Label>;
}

/** First run: whoever holds the setup code makes the first account. A server on this computer needs no code. */
function SetUp() {
  const local = config.signin?.local;
  const { error, busy, run } = useSubmit();
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    run(() => post("/auth/setup", fields(e.currentTarget)));
  };
  return (
    <form onSubmit={submit} className="grid w-full max-w-sm gap-6">
      <div className="grid gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Set up this server</h1>
        <p className="text-muted-foreground">{local ? "Make the first account." : "Make the first account. You need the setup code, which is OWNER_TOKEN in the server's settings."}</p>
      </div>
      {!local && <Field id="code" label="Setup code" type="password" required autoComplete="off" autoFocus />}
      <Field id="name" label="Your name" autoComplete="name" maxLength={100} />
      <Field id="email" label="Email" type="email" required autoComplete="email" />
      <Field id="password" label="Password" type="password" required minLength={10} maxLength={200} autoComplete="new-password" aria-describedby="pw-hint" />
      <p id="pw-hint" className="-mt-4 text-xs text-muted-foreground">At least 10 characters.</p>
      <Updates />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" size="lg" className="h-11" disabled={busy}>Set up and sign in</Button>
    </form>
  );
}

type Mode = "signin" | "signup" | "magic";

/** Self-hosted: every way in this server offers. A company login is only a small link. */
function SelfHosted() {
  const m = config.signin!.methods;
  const [mode, setMode] = useState<Mode>("signin");
  const [sent, setSent] = useState("");
  const { error, busy, run } = useSubmit();

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = fields(e.currentTarget);
    run(async () => {
      if (mode === "signin") return post("/auth/password", f);
      const res = await post(mode === "signup" ? "/auth/signup" : "/auth/magic-link", f);
      if (res.sent) setSent(String(f.email));
      return res;
    });
  };
  const passkey = () => run(async () => {
    const optionsJSON = await post<any>("/auth/passkey-options", {});
    const response = await startAuthentication({ optionsJSON }).catch(() => { throw new Error("The passkey wasn't used. Try again or use another way."); });
    return post("/auth/passkey", { response });
  });

  if (sent) return (
    <div className="grid w-full max-w-sm gap-4">
      <h1 className="text-3xl font-semibold tracking-tight">Check your email</h1>
      <p className="text-muted-foreground">If {sent} can sign in here, a link is on its way. Open it in this browser within 15 minutes.</p>
      <Button variant="outline" onClick={() => setSent("")}>Back</Button>
    </div>
  );

  const titles = { signin: "Sign in to " + config.appName, signup: "Create your account", magic: "Get a sign-in link" };
  return (
    <div className="grid w-full max-w-sm gap-6">
      <div className="grid gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{titles[mode]}</h1>
        <p className="text-muted-foreground">Manage your event types, hours and bookings.</p>
      </div>
      <div className="grid gap-2">
        {m.google && <Start path="/auth/google/start">Continue with Google</Start>}
        {m.github && <Start path="/auth/github/start">Continue with GitHub</Start>}
        {m.cloudflare && <Start path="/auth/cloudflare">Continue with Cloudflare Access</Start>}
        {m.passkey && <Button type="button" variant="outline" size="lg" className="h-11" disabled={busy} onClick={passkey}><KeyRound />Sign in with a passkey</Button>}
      </div>
      <div className="flex items-center gap-3 text-xs text-muted-foreground"><span className="h-px flex-1 bg-border" />or with email<span className="h-px flex-1 bg-border" /></div>
      <form onSubmit={submit} className="grid gap-4">
        {mode === "signup" && <Field id="name" label="Your name" autoComplete="name" maxLength={100} />}
        <Field id="email" label="Email" type="email" required autoComplete={mode === "signin" ? "username" : "email"} />
        {mode !== "magic" && <Field id="password" label="Password" type="password" required maxLength={200}
          minLength={mode === "signup" ? 10 : undefined} autoComplete={mode === "signup" ? "new-password" : "current-password"} />}
        {mode === "signup" && <Updates />}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" size="lg" className="h-11" disabled={busy}>{mode === "signin" ? "Sign in" : mode === "signup" ? "Create account" : "Email me a link"}</Button>
      </form>
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-muted-foreground">
        {mode !== "signin" && <button type="button" className="hover:text-foreground" onClick={() => setMode("signin")}>Sign in with a password</button>}
        {mode !== "signup" && <button type="button" className="hover:text-foreground" onClick={() => setMode("signup")}>Create an account</button>}
        {m.magic && mode !== "magic" && <button type="button" className="hover:text-foreground" onClick={() => setMode("magic")}>Email me a sign-in link</button>}
        {m.company && <Start path="/auth/oidc/start" link>{m.company}</Start>}
      </div>
    </div>
  );
}
