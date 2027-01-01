// The timer's two jobs.
import * as B from "./bookings/booking.ts";
import * as D from "./domains/domains.ts";
import * as X from "./texts/texts.ts";
import * as E from "./teams/team-events.ts";
import * as T from "./telemetry/telemetry.ts";
import { pruneVisits } from "./insights/visits.ts";
import { tidyTeamLog } from "./teams/team-log.ts";
import { tidyTeamGuests } from "./teams/team-rules.ts";
import { linkZoomMeetings } from "./bookings/zoom-links.ts";
import { finishRuns } from "./bookings/series.ts";
import { tidyInvites } from "./teams/teams.ts";
import { tidyForms } from "./forms/forms.ts";
import { flush, notify, queueReminders, queueMissed } from "./mail/email.ts";
import { releaseUnconfirmed } from "./bookings/release.ts";
import { queueWorkflows } from "./workflows/workflows.ts";
import { flushHooks, pruneHooks } from "./hooks/webhooks.ts";
import { ownerCalendar } from "./calendar/calendar.ts";
import { tidyPolls } from "./polls/polls.ts";
import { offerStands, offerTimes } from "./bookings/waitlist.ts";

export const timers = {
  async scheduled(event: ScheduledController, env: B.Env, ctx: ExecutionContext) {
    // The every-minute run has its own share of database queries. It only queues and sends.
    // shortcut: about 500 reminders in 5 minutes, 50 a minute with the EMAIL binding; past that, move to Cloudflare Queues.
    if (event.cron === "* * * * *") return ctx.waitUntil((async () => {
      await queueReminders(env);
      const until = Date.now() + 50_000;
      // With the EMAIL binding a send is one of the run's 1,000 calls to Cloudflare, and a mail that can't be marked sent goes
      // twice. So it sends one batch a run. Resend is stopped earlier, by the limit on calls out.
      while (await flush(env, undefined, 50, offerStands) === 50 && !env.EMAIL && Date.now() < until);
    })().catch((e) => console.error("reminder job failed", e)));
    ctx.waitUntil((async () => {
      // Each step stands alone: one that fails is logged, the rest still run, and the next run tries it again.
      const each = async (steps: [string, () => unknown][]) => {
        for (const [name, step] of steps) try { await step(); } catch (e) { console.error("background step failed", name, e); }
      };
      // Keep sending while full batches go out, for a few minutes, so a busy hour doesn't wait for later runs.
      const drain = (batch: () => Promise<number>) => async () => { while (await batch() === 50 && Date.now() < until); };
      const email = () => flush(env, undefined, 50, offerStands), webhooks = () => flushHooks(env, 50);
      // Calendar retries go before any sending: a run only gets so many calls out, and waiting mail would use them all.
      await each([["visitor addresses", () => B.forgetAddresses(env.DB)], ["old visits", () => pruneVisits(env.DB)],
        ["calendar retries", () => B.retryCalendar(env.DB, ownerCalendar(env), Date.now(), (...a) => notify(env, ...a))],
        ["zoom links", () => linkZoomMeetings(env.DB, ownerCalendar(env))]]);
      // Counted from here, so slow calendars don't take the time the rest of the run has.
      const until = Date.now() + 4 * 60_000;
      // One batch first, so a run that stops early in the work below has already sent what was waiting longest.
      await each([["email", email], ["webhooks", webhooks]]);
      await each([
        ["expired requests", async () => { for (const id of await B.expireRequests(env.DB)) await notify(env, "declined", id, { by: "owner", reason: B.EXPIRED }); }],
        ["domains", () => D.checkDue(env)],
        ["repeating bookings", () => finishRuns(env)],
        ["missed emails", () => queueMissed(env)],
        ["reminders", () => queueReminders(env)],
        ["workflows", () => queueWorkflows(env, until)],
        ["texts", () => X.sendDue(env)],
        ["unconfirmed", () => releaseUnconfirmed(env)],
        ["waitlist", () => offerTimes(env, until)],
      ]);
      // The rest of what's waiting, now that the work above has had its share. No second batch with the EMAIL binding, as above.
      await each([["email", env.EMAIL ? () => {} : drain(email)], ["webhooks", drain(webhooks)]]);
      await each([
        ["old webhooks", () => pruneHooks(env.DB)],
        ["polls", () => tidyPolls(env.DB)],
        ["forms", () => tidyForms(env)],
        ["invites", () => tidyInvites(env)],
        ["teams", () => E.checkTeams(env)],
        ["team log", () => tidyTeamLog(env)],
        ["team guests", () => tidyTeamGuests(env)],
        // Last, so a backlog never keeps anything else waiting. Running out of calls ends it.
        ["more calendar retries", async () => { while (Date.now() < until && await B.retryCalendar(env.DB, ownerCalendar(env), Date.now(), (...a) => notify(env, ...a))); }],
      ]);
    })().catch((e) => console.error("email job failed", e)));
    ctx.waitUntil(T.report(env).catch((e) => console.error("install report failed", e)));
  },
};
