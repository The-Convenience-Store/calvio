import { Mail } from "lucide-react";
import { SOURCE_URL } from "../../server/shared/source";
import { PRICE } from "../account/price";
import { config } from "../api";

// Google's button, in its colours and its font where the visitor has it. Email wears the same one, so neither is the lesser way in.
const WAY = "flex min-h-[2.875rem] items-center justify-center gap-2.5 rounded-lg border border-[#747775] bg-white px-3.5 py-1 text-[0.9375rem]/5 font-medium text-[#1f1f1f] outline-ring [font-family:'Google_Sans',Roboto,Arial,sans-serif] focus-visible:outline-2 focus-visible:outline-offset-2 dark:border-[#8e918f] dark:bg-[#131314] dark:text-[#e3e3e3]";

function Way({ to, icon, children }: { to: "google" | "email"; icon: React.ReactNode; children: React.ReactNode }) {
  const desktop = config.desktop ? "&desktop=" + encodeURIComponent(config.desktop) : "";
  return <a className={WAY} href={`/login?provider=${to}${desktop}`}>{icon}{children}</a>;
}

/** The hosted copy's first page: what it is, what it costs, and the two ways in. A sign-in that didn't finish comes back here. */
export function FirstPage() {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center px-6 py-10 text-center wrap-anywhere">
      <p className="flex items-center gap-2 font-semibold"><img src="/app/favicon.svg" alt="" className="size-7" />{config.appName}</p>
      <h1 className="mt-6 max-w-md text-3xl/tight text-balance [font-family:var(--font-serif)]">Get booked without the back and forth.</h1>
      <p className="mt-2.5 max-w-md text-sm text-balance text-muted-foreground">Send one link. People pick a time that works for you both.</p>
      <p className="mt-6 text-sm"><b className="block">14 days free. No card.</b>Then {PRICE.month} a person a month, or {PRICE.year} a year.</p>
      {config.error && <p role="alert" className="mt-4 max-w-xs text-sm text-destructive">{config.error}</p>}
      <div className="mt-4 grid w-full max-w-xs grid-cols-1 gap-2">
        <Way to="google" icon={<img src="/app/google-g.svg" alt="" className="size-5 shrink-0" />}>Continue with Google</Way>
        <Way to="email" icon={<Mail aria-hidden="true" className="size-5 shrink-0" />}>Continue with email</Way>
      </div>
      <a href={`${SOURCE_URL}/blob/main/docs/self-hosting.md`} className="mt-7 text-[0.8125rem] text-muted-foreground underline underline-offset-2 hover:text-foreground">Run your own copy</a>
      <nav aria-label="Legal" className="mt-6 flex gap-4 text-xs text-muted-foreground underline underline-offset-2">
        <a href="/privacy" className="hover:text-foreground">Privacy</a>
        <a href="/terms" className="hover:text-foreground">Terms</a>
      </nav>
    </main>
  );
}
