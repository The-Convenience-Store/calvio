// The hosted app's entry: the same Worker, plus what the store's Platform calls over service bindings.
// Neither class has a public route. A self-hosted server runs index.ts and has neither.
import { WorkerEntrypoint } from "cloudflare:workers";
import "./shared/quiet.ts";
import { guestSite, type Env } from "./bookings/booking.ts";
import app, { capBody } from "./index.ts";
import { handleMcp } from "./assistant/mcp.ts";
import * as P from "./platform/hooks.ts";

// Cloudflare logs an error nothing caught, message and all. So each way in logs it through quiet.ts and throws one of our own.
async function guarded<T>(what: string, run: () => T | Promise<T>): Promise<T> {
  try { return await run(); } catch (e) {
    // Something thrown that isn't an error is someone's words, so only its type is written.
    console.error(what + " failed", e instanceof Error ? e : typeof e);
    throw new Error(what + " failed");
  }
}
const watched = (ctx: ExecutionContext, what: string) => ({ waitUntil: (p: Promise<unknown>) => ctx.waitUntil(guarded(what, () => p)) }) as ExecutionContext;
const plain = () => new Response("Something went wrong", { status: 500 });

export default {
  fetch: (req: Request, env: Env, ctx: ExecutionContext) => guarded("request", () => app.fetch(req, env, watched(ctx, "request"))).catch(plain),
  scheduled: (event: ScheduledController, env: Env, ctx: ExecutionContext) => guarded("scheduled run", () => app.scheduled(event, env, watched(ctx, "scheduled run"))),
} satisfies ExportedHandler<Env>;

/** Links in mail and tool answers go to the public address, since these calls don't come in on it. */
const at = (env: Env) => ({ ...env, origin: env.APP_URL });

export class PlatformHooks extends WorkerEntrypoint<Env> {
  mayDelete(userId: string) { return guarded("mayDelete", () => P.mayDelete(at(this.env), userId)); }
  deleteUser(userId: string) { return guarded("deleteUser", () => P.deleteUser(at(this.env), userId)); }
  exportUser(userId: string) { return guarded("exportUser", () => P.exportUser(at(this.env), userId)); }
  revoke(userId: string, r: { signedOutAt: number | null; sids: string[] }) { return guarded("revoke", () => P.revoke(this.env, userId, r)); }
  planChanged(userId: string) { return guarded("planChanged", () => P.planChanged(this.env, userId)); }
}

/** AI assistants: the connector at mcp.theconveniencestore.ai signs them in and forwards here. */
export class McpHandler extends WorkerEntrypoint<Env> {
  async fetch(request: Request) {
    return guarded("assistant call", () => this.answer(request)).catch(plain);
  }
  private async answer(request: Request) {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
    const req = await capBody(request, 3_500_000);
    if (!req) return new Response("That request is too large", { status: 413 });
    const env = at(this.env), owner = await P.assistantOwner(env, req.headers.get("cs-user-id"));
    if (!owner) return new Response("Sign in required", { status: 401 });
    const scope = req.headers.get("cs-scope") ?? "", refused = P.refusedTool(env, scope, await req.clone().json().catch(() => null));
    if (refused) return refused;
    return handleMcp(req, { ...env, readOnly: !P.canWrite(env, scope), waitUntil: (p: Promise<unknown>) => this.ctx.waitUntil(guarded("assistant call", () => p)), site: await guestSite(env, owner.id, env.origin ?? "") }, owner);
  }
}
