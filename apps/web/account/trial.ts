/** When a free trial ends, in the words of Today's card. Null unless it's a trial with 3 days or less to run, in the host's timezone. */
export function trialEnds(report: { status?: string; period_end?: string } | null, timeZone: string | undefined, now = Date.now()) {
  const end = Date.parse(report?.period_end ?? "");
  if (report?.status !== "trialing" || !(end > now)) return null;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const days = (Date.parse(day.format(end)) - Date.parse(day.format(now))) / 86_400_000;
  return days > 3 ? null : days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
}
