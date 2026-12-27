// Where a form sends each visitor. No database here, so the live form and the owner's Try it always agree.
// Imports nothing, since the dashboard uses it too.

/** email and number are only for routing forms (forms.ts); a booking always asks for an email of its own. */
export type Kind = "short" | "long" | "phone" | "choice" | "many" | "email" | "number";
export type Question = { id: string; kind: Kind; label: string; required: boolean; options?: string[]; /** For kind number. */ min?: number; max?: number };

export type Action =
  | { kind: "event"; event_type_id: string }
  | { kind: "url"; url: string; pass_answers: boolean }
  | { kind: "message" | "disqualify"; text: string };
export type Condition =
  | { field: string; op: "is" | "contains"; value: string }
  | { field: string; op: "in" | "email_domain"; value: string[] }
  | { field: string; op: "between"; min: number | null; max: number | null }
  | { field: string; op: "free_email" };
export type Op = Condition["op"];
export type Rule = { match: "all" | "any"; when: Condition[]; then: Action };

/** The checks each kind of question can have. */
export const OPS: Record<Question["kind"], Op[]> = {
  short: ["is", "in", "contains"], long: ["contains"], phone: ["is", "contains"], choice: ["is", "in"], many: [], email: ["is", "email_domain", "free_email"], number: ["is", "between"],
};

// Kept short on purpose: the services most people's own addresses are on.
const FREE = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com", "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "gmx.de", "gmx.net", "web.de", "mail.com", "yandex.com", "yandex.ru", "mail.ru", "qq.com", "163.com", "126.com", "zoho.com", "fastmail.com", "tutanota.com", "rediffmail.com"]);
// Yahoo, Outlook and Hotmail have an address for many countries, such as yahoo.co.in.
const FREE_ANYWHERE = /^(yahoo|outlook|hotmail|live)\.(co\.|com\.)?[a-z]{2}$/;

const low = (s: string) => s.trim().toLowerCase();

function holds(c: Condition, field: Question | undefined, raw: string | undefined): boolean {
  // An unanswered question, or one that's gone, matches nothing.
  if (!field || !raw?.trim()) return false;
  const v = low(raw), domain = v.slice(v.lastIndexOf("@") + 1);
  switch (c.op) {
    case "is": return field.kind === "number" ? Number(v) === Number(c.value) : v === low(c.value);
    case "in": return c.value.some((x) => v === low(x));
    case "contains": return v.includes(low(c.value));
    case "between": return (c.min === null || Number(v) >= c.min) && (c.max === null || Number(v) <= c.max);
    case "email_domain": return c.value.some((d) => domain === d || domain.endsWith("." + d));
    case "free_email": return FREE.has(domain) || FREE_ANYWHERE.test(domain);
  }
}

/** The first rule that fits decides; with none, the fallback does. answers are by question id. live: whether an event type can still be booked.
 * rule is its place in the list, or null for the fallback. */
export function pickOutcome(fields: Question[], rules: Rule[], fallback: Action, answers: Record<string, string>, live: (id: string) => boolean): { action: Action | null; rule: number | null } {
  const ok = (a: Action) => a.kind !== "event" || live(a.event_type_id);
  const i = rules.findIndex((r) => {
    const fits = (c: Condition) => holds(c, fields.find((f) => f.id === c.field), answers[c.field]);
    return r.when.length > 0 && (r.match === "any" ? r.when.some(fits) : r.when.every(fits));
  });
  if (i >= 0 && ok(rules[i].then)) return { action: rules[i].then, rule: i };
  return { action: ok(fallback) ? fallback : null, rule: null };
}
