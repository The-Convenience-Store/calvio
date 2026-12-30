import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAnswers, checkQuestions, FORM_KINDS } from "./questions.ts";

test("a short answer fits up to 200 JavaScript characters", () => {
  const qs = checkQuestions([{ id: "q_topic", kind: "short", label: "Topic", required: true }]);
  assert.equal(checkAnswers(qs, { q_topic: "😀".repeat(100) })[0].answer, "😀".repeat(100));
  assert.throws(() => checkAnswers(qs, { q_topic: "😀".repeat(101) }), /too long/);
});

test("trimming follows JavaScript whitespace", () => {
  const qs = checkQuestions([{ id: "q_note", kind: "short", label: "Note", required: true }]);
  assert.equal(checkAnswers(qs, { q_note: "\u00a0\ufeff\u3000hi\u2028" })[0].answer, "hi");
  assert.equal(checkAnswers(qs, { q_note: "\u0085hi" })[0].answer, "\u0085hi");
});

test("a blank answer is refused when required and left out when optional", () => {
  const required = checkQuestions([{ id: "q_note", kind: "short", label: "Note", required: true }]);
  const optional = checkQuestions([{ id: "q_note", kind: "short", label: "Note", required: false }]);
  assert.throws(() => checkAnswers(required, { q_note: "  \r\n " }), /Please answer/);
  assert.deepEqual(checkAnswers(optional, { q_note: "  \r\n " }), []);
});

test("tabs and line breaks are kept, and other control characters are refused", () => {
  const qs = checkQuestions([{ id: "q_note", kind: "short", label: "Note", required: true }]);
  assert.equal(checkAnswers(qs, { q_note: "a\tb\nc" })[0].answer, "a\tb\nc");
  assert.throws(() => checkAnswers(qs, { q_note: "a\u007fb" }), /can't use/);
  assert.throws(() => checkAnswers(qs, { q_note: "a\u000bb" }), /can't use/);
});

test("phone answers need ASCII digits and at least five of them", () => {
  const qs = checkQuestions([{ id: "q_phone", kind: "phone", label: "Phone", required: true }]);
  assert.equal(checkAnswers(qs, { q_phone: "+1\u00a0415 555 0123" })[0].answer, "+1\u00a0415 555 0123");
  assert.throws(() => checkAnswers(qs, { q_phone: "٠١٢٣٤٥٦" }), /phone number/);
  assert.throws(() => checkAnswers(qs, { q_phone: "() - ." }), /phone number/);
});

test("number answers use plain decimal notation", () => {
  const qs = checkQuestions([{ id: "q_num", kind: "number", label: "Number", required: true }], FORM_KINDS);
  assert.equal(checkAnswers(qs, { q_num: "-0.5" })[0].answer, "-0.5");
  assert.equal(checkAnswers(qs, { q_num: "007" })[0].answer, "007");
  for (const bad of ["1e3", "1.", ".5", "+1", "١"]) assert.throws(() => checkAnswers(qs, { q_num: bad }), /Enter a number for/);
});

test("number limits keep the whole range sentence", () => {
  const both = checkQuestions([{ id: "q_both", kind: "number", label: "Score", required: true, min: 1.5, max: 2.5 }], FORM_KINDS);
  const min = checkQuestions([{ id: "q_min", kind: "number", label: "Low", required: true, min: 1.5 }], FORM_KINDS);
  const max = checkQuestions([{ id: "q_max", kind: "number", label: "High", required: true, max: 2.5 }], FORM_KINDS);
  assert.equal(checkAnswers(both, { q_both: "1.5" })[0].answer, "1.5");
  assert.equal(checkAnswers(both, { q_both: "2.5" })[0].answer, "2.5");
  assert.throws(() => checkAnswers(both, { q_both: "1.49" }), { message: 'Enter a number from 1.5 to 2.5 for "Score"' });
  assert.throws(() => checkAnswers(both, { q_both: "2.51" }), { message: 'Enter a number from 1.5 to 2.5 for "Score"' });
  assert.throws(() => checkAnswers(min, { q_min: "1.49" }), { message: 'Enter a number of at least 1.5 for "Low"' });
  assert.equal(checkAnswers(min, { q_min: "2.51" })[0].answer, "2.51");
  assert.throws(() => checkAnswers(max, { q_max: "2.51" }), { message: 'Enter a number up to 2.5 for "High"' });
  assert.equal(checkAnswers(max, { q_max: "1.49" })[0].answer, "1.49");
});

test("email answers still need a domain with a dot", () => {
  const qs = checkQuestions([{ id: "q_email", kind: "email", label: "Email", required: true }], FORM_KINDS);
  assert.equal(checkAnswers(qs, { q_email: "a@example.com" })[0].answer, "a@example.com");
  assert.throws(() => checkAnswers(qs, { q_email: "a@b" }), /email address/);
});

test("a too-long answer is refused before its refused characters", () => {
  const qs = checkQuestions([{ id: "q_topic", kind: "short", label: "Topic", required: true }]);
  assert.throws(() => checkAnswers(qs, { q_topic: "a\u0007".repeat(101) }), /too long/);
});

test("many answers refuse nested or non-text picks and treat empty text as none", () => {
  const optional = checkQuestions([{ id: "q_topics", kind: "many", label: "Topics", required: false, options: ["Design", "Code"] }]);
  const required = checkQuestions([{ id: "q_topics", kind: "many", label: "Topics", required: true, options: ["Design", "Code"] }]);
  assert.throws(() => checkAnswers(optional, { q_topics: ["Design", 3] }), /Pick from the choices/);
  assert.throws(() => checkAnswers(optional, { q_topics: [["Design"]] }), /Pick from the choices/);
  assert.deepEqual(checkAnswers(optional, { q_topics: "" }), []);
  assert.deepEqual(checkAnswers(optional, { q_topics: null }), []);
  assert.throws(() => checkAnswers(required, { q_topics: "" }), /Pick at least one/);
  assert.throws(() => checkAnswers(required, { q_topics: null }), /Pick at least one/);
});
