// Questions an owner asks guests on the booking form, and the guests' answers.
import { EMAIL, need } from "../bookings/booking.ts";
import { checkAnswer } from "../slots/slots.ts";
import type { Kind, Question } from "./routing.ts";

export type { Kind, Question };
/** Saved with the booking as a copy, so editing a question later never changes past answers. */
export type Answer = { question: string; answer: string };

export const MAX_ANSWER: Record<Kind, number> = { short: 200, long: 2000, phone: 30, choice: 100, many: 100, email: 200, number: 30 };
const BOOKING_KINDS: Kind[] = ["short", "long", "phone", "choice", "many"];
export const FORM_KINDS: Kind[] = ["short", "long", "phone", "choice", "email", "number"];
const ID = /^q_[a-z0-9]{1,16}$/;
const ANSWER_KIND = { short: "text", long: "text", phone: "phone", choice: "choice", many: "many", email: "text", number: "number" } as const;


/** Cleans the owner's question list. Keeps ids so answers stay matched when questions are reordered. */
export function checkQuestions(input: unknown, kinds = BOOKING_KINDS): Question[] {
  need(Array.isArray(input) && input.length <= 10, "Questions must be a list of up to 10");
  return input.map((q: any) => {
    need(q && kinds.includes(q.kind), `Each question's kind must be ${kinds.slice(0, -1).join(", ")} or ${kinds.at(-1)}`);
    const label = String(q.label ?? "").trim();
    need(label && label.length <= 200, "Each question needs a label, up to 200 characters");
    const out: Question = { id: ID.test(q.id) ? q.id : "q_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12), kind: q.kind, label, required: q.required === true };
    if (q.kind === "choice" || q.kind === "many") {
      const options = [...new Set((Array.isArray(q.options) ? q.options : []).map((o: unknown) => String(o).trim()).filter(Boolean))] as string[];
      need(options.length >= 2 && options.length <= 20 && options.every((o) => o.length <= 100), `"${label}" needs 2 to 20 choices, each up to 100 characters`);
      out.options = options;
    }
    if (q.kind === "number") {
      for (const k of ["min", "max"] as const) if (q[k] !== undefined && q[k] !== null) {
        need(Number.isFinite(q[k]), `The smallest and largest answers to "${label}" must be numbers`);
        out[k] = q[k];
      }
      need(out.min === undefined || out.max === undefined || out.min <= out.max, `The smallest answer to "${label}" is above the largest`);
    }
    return out;
  });
}

/** Checks a guest's answers, keyed by question id, and returns them in question order. */
export function checkAnswers(questions: Question[], input: unknown): Answer[] {
  const given = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const out: Answer[] = [];
  for (const q of questions) {
    const why = {
      missing: q.kind === "many" ? "Pick at least one." : `Please answer "${q.label}"`,
      long: `The answer to "${q.label}" is too long. Keep it to ${MAX_ANSWER[q.kind]} characters or fewer.`,
      characters: `The answer to "${q.label}" has characters we can't use. Type it again.`,
      phone: `Enter a valid phone number for "${q.label}"`,
      choice: q.kind === "many" ? `Pick from the choices for "${q.label}"` : `Pick one of the choices for "${q.label}"`,
      number: `Enter a number for "${q.label}"`,
      range: q.min === undefined ? `Enter a number up to ${q.max} for "${q.label}"` : q.max === undefined ? `Enter a number of at least ${q.min} for "${q.label}"` : `Enter a number from ${q.min} to ${q.max} for "${q.label}"`,
    };
    let picked: string[];
    if (q.kind === "many") {
      // An assistant may send one choice as text.
      picked = [given[q.id] || []].flat() as string[];
      need(picked.every((p) => typeof p === "string"), why.choice);
    } else {
      picked = [String(given[q.id] ?? "")];
    }
    // A stored question whose kind isn't known still asks for an answer, and takes none.
    const checked = checkAnswer({
      kind: ANSWER_KIND[q.kind] ?? "text", required: q.required, longest: MAX_ANSWER[q.kind] ?? 0, min: q.min ?? NaN, max: q.max ?? NaN,
      given: picked, options: q.options ?? [],
    });
    if ("bad" in checked) {
      need(false, why[checked.bad]);
    } else if (checked.answer) {
      if (q.kind === "email") need(EMAIL.test(checked.answer), `Enter a valid email address for "${q.label}"`);
      out.push({ question: q.label, answer: checked.answer });
    }
  }
  return out;
}
