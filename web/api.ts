// Set by the Worker when it serves the page, so the app name is never hard-coded.
export type SignInMethods = { google: boolean; github: boolean; password: boolean; passkey: boolean; magic: boolean; company: string | null; cloudflare: boolean };
export type Config = { page: "signin" | "dashboard"; appName: string; build?: string; error?: string; hosted?: boolean; local?: boolean; desktop?: string | null; signin?: { setup: boolean; desktop: string | null; methods: SignInMethods; local: boolean; updates: boolean } };
export const config: Config = JSON.parse(document.getElementById("config")!.textContent!);
/** The desktop app's window. It can't finish a sign-in or make a passkey: its /login opens the system browser, where every method works. */
export const inDesktop = Boolean((window as { inDesktopApp?: boolean }).inDesktopApp);

// Every dashboard action runs the same MCP tool the owner's AI would.
export async function act<T = any>(tool: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch("/api/action", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tool, args }) });
  if (r.status === 401) { location.href = "/login"; throw new Error("Signed out"); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || "That didn't work. Try again.");
  return body.result;
}
