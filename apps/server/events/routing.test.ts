import { test } from "node:test";
import assert from "node:assert/strict";
import { OPS, pickOutcome, type Action, type Condition, type Rule } from "./routing.ts";
import type { Question } from "./questions.ts";

const q = (id: string, kind: Question["kind"]): Question => ({ id, kind, label: id, required: false });
const fields = [q("team", "choice"), q("mail", "email"), q("size", "number"), q("why", "long"), q("city", "short")];
const go = (id: string): Action => ({ kind: "event", event_type_id: id }), last: Action = { kind: "message", text: "Thanks" };
const run = (rules: Rule[], answers: Record<string, string>, gone: string[] = [], fallback = last) => pickOutcome(fields, rules, fallback, answers, (id) => !gone.includes(id));
const fits = (c: Condition, answers: Record<string, string>) => run([{ match: "all", when: [c], then: go("a") }], answers).rule === 0;

test("every check fits what it should and nothing else", () => {
  const cases: [Condition, string, string[], string[]][] = [
    [{ field: "team", op: "is", value: "Sales" }, "team", ["Sales", " sales "], ["Sale", "Sales team", ""]],
    [{ field: "city", op: "in", value: ["Pune", "Delhi"] }, "city", ["pune", "DELHI"], ["Mumbai", "Pune, Delhi"]],
    [{ field: "why", op: "contains", value: "price" }, "why", ["What's the PRICE?"], ["Cost", ""]],
    [{ field: "size", op: "is", value: "10" }, "size", ["10", "10.0"], ["100", "1"]],
    [{ field: "size", op: "between", min: 10, max: 50 }, "size", ["10", "50", "10.5"], ["9.99", "51", "-20", ""]],
    [{ field: "size", op: "between", min: null, max: 0 }, "size", ["0", "-1"], ["1"]],
    [{ field: "size", op: "between", min: 5, max: null }, "size", ["5", "900"], ["4"]],
    [{ field: "mail", op: "email_domain", value: ["acme.example"] }, "mail", ["a@acme.example", "A@EU.ACME.EXAMPLE"], ["a@notacme.example", "acme.example@evil.example", "a@acme.example.test"]],
    [{ field: "mail", op: "free_email" }, "mail", ["sample-guest-q7x@gmail.com", "sample-guest-q7x@Yahoo.co.in", "sample-guest-q7x@hotmail.fr"], ["a@acme.example", "a@gmail.acme.example", "gmail.com@acme.example"]],
  ];
  for (const [c, field, yes, no] of cases) {
    for (const v of yes) assert.ok(fits(c, { [field]: v }), `${c.op} ${v}`);
    for (const v of no) assert.ok(!fits(c, { [field]: v }), `${c.op} not ${v}`);
  }
  assert.deepEqual([...new Set(Object.values(OPS).flat())].sort(), [...new Set(cases.map(([c]) => c.op))].sort(), "each check is tried above");
});

test("the first rule that fits decides, all or any, and the last step takes the rest", () => {
  const when: Condition[] = [{ field: "team", op: "is", value: "Sales" }, { field: "size", op: "between", min: 10, max: null }];
  const all: Rule = { match: "all", when, then: go("big") }, any: Rule = { match: "any", when, then: go("some") };
  assert.deepEqual(run([all, any], { team: "Sales", size: "20" }), { action: go("big"), rule: 0 });
  assert.deepEqual(run([all, any], { team: "Sales", size: "2" }), { action: go("some"), rule: 1 });
  assert.deepEqual(run([any, all], { team: "Sales", size: "20" }), { action: go("some"), rule: 0 });
  assert.deepEqual(run([all, any], { team: "Support" }), { action: last, rule: null });
  assert.equal(run([{ match: "all", when: [], then: go("a") }], {}).rule, null, "a rule with no checks fits nobody");
  assert.equal(run([{ match: "all", when: [{ field: "old", op: "is", value: "x" }], then: go("a") }], { old: "x" }).rule, null, "nor does one about a question that's gone");
});

test("an event type that can't be booked leads to the last step, and to nothing when that's gone too", () => {
  const rules: Rule[] = [{ match: "all", when: [{ field: "team", op: "is", value: "Sales" }], then: go("a") }];
  assert.deepEqual(run(rules, { team: "Sales" }, ["a"]), { action: last, rule: null });
  assert.deepEqual(run(rules, { team: "Sales" }, ["a", "b"], go("b")), { action: null, rule: null });
});
