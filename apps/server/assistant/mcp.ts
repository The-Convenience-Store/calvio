// MCP over Streamable HTTP, stateless: every POST is one JSON-RPC message answered with JSON.
// Every action a person can take is a tool here, except making an agent token: an agent never mints its own access. Booking and cancelling need confirm: true.
import * as B from "../bookings/booking.ts";
import * as N from "./notes.ts";
import { aboutTeam, logTeam } from "../teams/team-log.ts";
import { type Tool } from "./shapes.ts";
import { EVENT_TOOLS } from "./tools-events.ts";
import { HOUR_TOOLS } from "./tools-hours.ts";
import { BOOKING_TOOLS } from "./tools-booking.ts";
import { TEAM_TOOLS } from "./tools-teams.ts";
import { SHARING_TOOLS } from "./tools-sharing.ts";
import { AUTOMATION_TOOLS } from "./tools-automations.ts";
import { CHANGE_TOOLS } from "./tools-changes.ts";
import { CONNECTION_TOOLS } from "./tools-connections.ts";
import { ACCOUNT_TOOLS } from "./tools-account.ts";

export { NEEDS_OK } from "./shapes.ts";

export const tools: Tool[] = [...EVENT_TOOLS, ...HOUR_TOOLS, ...BOOKING_TOOLS, ...TEAM_TOOLS, ...SHARING_TOOLS, ...AUTOMATION_TOOLS, ...CHANGE_TOOLS, ...CONNECTION_TOOLS, ...ACCOUNT_TOOLS];

/** Tools whose answers hold nothing a guest typed. Every other answer to an assistant says a guest wrote it, a new tool's too. */
export const NO_GUEST_TEXT = new Set(`list_event_types create_event_type update_event_type get_plan get_profile update_profile get_availability list_hours add_hours rename_hours remove_hours set_availability list_date_overrides set_date_override remove_date_override find_slots create_team rename_team
  set_team_address create_single_use_link list_single_use_links revoke_single_use_link create_form update_form get_embed_code test_form add_webhook update_webhook roll_webhook_secret remove_webhook list_workflows add_workflow update_workflow remove_workflow get_custom_domain set_custom_domain remove_custom_domain get_text_setup
  connect_twilio set_text_setup disconnect_twilio list_calendars set_default_calendar calendar_status set_calendars disconnect_calendar outlook_status set_outlook_calendars disconnect_outlook caldav_status connect_caldav set_caldav_calendars disconnect_caldav zoom_status disconnect_zoom zapier_status list_agent_tokens revoke_agent_token sign_out_all_devices quick_start finish_setup mark_link_shared`.split(/\s+/));

/** Tools that change nothing, and tools that only add. Anything else is taken to destroy, so a new tool is careful by default. */
const READS = /^(get|list|find|export)_|_status$|^prepare_meeting$/;
const ADDS = /^(create|add)_|^(book|invite_member|join_team)$/;
const hints = (name: string, byHand?: string) => byHand || READS.test(name) ? { readOnlyHint: true } : { readOnlyHint: false, destructiveHint: !ADDS.test(name) };

/** The dashboard's way in: a click is the person's own confirmation, so confirm is set. */
/** person: a signed-in person clicked this in the dashboard, which is their confirmation. An agent token must confirm like on /mcp. */
export async function runTool(env: B.Env, owner: B.User, name: string, args: Record<string, unknown>, person = true) {
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new B.UserError("Unknown action");
  if (tool.byHand && !person) return { status: "Not connected. The owner types the password or key in the dashboard, never in a chat.", connect_at: `${env.origin ?? ""}/dashboard#${tool.byHand}` };
  // Far more changes than a person or their agent makes, so a script can't fill the database.
  if (!READS.test(name) && (await B.overLimit(env.DB, "act:" + owner.id, 120))) throw new B.UserError("Too many changes at once. Wait a minute and try again.", 429);
  const about = await aboutTeam(env, owner, name, args), out = await tool.run(env, owner, person ? { ...args, confirm: true } : args, person);
  // The change is already made, so failing to write it down mustn't look like it didn't happen.
  if (about) await logTeam(env, owner, name, about, out).catch((e) => console.error("team log not written", name, e));
  return out;
}

const ok = (id: unknown, result: unknown) => Response.json({ jsonrpc: "2.0", id, result });
const fail = (id: unknown, code: number, message: string) => Response.json({ jsonrpc: "2.0", id, error: { code, message } });

export async function handleMcp(req: Request, env: B.Env, owner: B.User): Promise<Response> {
  let msg: any;
  try { msg = await req.json(); } catch { return fail(null, -32700, "Parse error"); }
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) return fail(null, -32600, "Invalid request");
  if (msg.id === undefined) return new Response(null, { status: 202 }); // notifications

  switch (msg.method) {
    case "initialize":
      return ok(msg.id, {
        protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: env.APP_NAME, version: "0.1.0" },
      });
    case "ping":
      return ok(msg.id, {});
    case "tools/list":
      return ok(msg.id, { tools: tools.map(({ run, byHand, ...t }) => ({ ...(byHand ? { name: t.name, description: "Gives the dashboard link where the owner connects this. It takes a password or key, so never ask for one in the chat.", inputSchema: { type: "object", properties: {} } } : t), annotations: hints(t.name, byHand) })) });
    case "tools/call": {
      const tool = tools.find((t) => t.name === msg.params?.name);
      if (!tool) return fail(msg.id, -32602, "Unknown tool");
      try {
        const out = await runTool(env, owner, tool.name, msg.params?.arguments ?? {}, false);
        return ok(msg.id, { content: [{ type: "text", text: JSON.stringify(out, null, 2) }, ...(NO_GUEST_TEXT.has(tool.name) ? [] : [{ type: "text", text: N.FROM_GUEST }])] });
      } catch (e) {
        if (e instanceof B.UserError) return ok(msg.id, { content: [{ type: "text", text: e.message }], isError: true });
        // Anything else still answers the request, so the agent can tell the user instead of seeing a broken connection.
        console.error("tool failed", tool.name, e);
        return ok(msg.id, { content: [{ type: "text", text: "Something went wrong" }], isError: true });
      }
    }
    default:
      return fail(msg.id, -32601, "Method not found");
  }
}
