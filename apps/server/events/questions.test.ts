import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAnswers, checkQuestions } from "./questions.ts";

const qs = checkQuestions([
  { id: "q_topic", kind: "short", label: "What should we cover?", required: true },
  { kind: "long", label: "Anything else" },
  { id: "q_phone", kind: "phone", label: "Phone", required: false },
  { id: "q_size", kind: "choice", label: "Team size", required: true, options: ["1", "2 to 10", " 2 to 10 ", "11+"] },
]);

test("questions keep their ids, get new ones when missing, and drop duplicate choices", () => {
  assert.equal(qs[0].id, "q_topic");
  assert.match(qs[1].id, /^q_[a-z0-9]{12}$/);
  assert.equal(qs[1].required, false);
  assert.deepEqual(qs[3].options, ["1", "2 to 10", "11+"]);
});

test("bad questions are refused", () => {
  assert.throws(() => checkQuestions([{ kind: "file", label: "Upload" }]), /kind/);
  assert.throws(() => checkQuestions([{ kind: "short", label: " " }]), /label/);
  assert.throws(() => checkQuestions([{ kind: "choice", label: "Pick", options: ["only one"] }]), /2 to 20/);
  assert.throws(() => checkQuestions(Array(11).fill({ kind: "short", label: "x" })), /up to 10/);
});

test("answers come back in question order with the label copied in, empty optional ones left out", () => {
  const got = checkAnswers(qs, { q_size: "11+", q_topic: "  Pricing  ", q_phone: "" });
  assert.deepEqual(got, [{ question: "What should we cover?", answer: "Pricing" }, { question: "Team size", answer: "11+" }]);
});

test("required, length, phone and choice rules are enforced", () => {
  const ok = { q_topic: "Pricing", q_size: "1" };
  assert.throws(() => checkAnswers(qs, { q_size: "1" }), /Please answer "What should we cover\?"/);
  assert.throws(() => checkAnswers(qs, { ...ok, q_topic: "x".repeat(201) }), /too long/);
  assert.throws(() => checkAnswers(qs, { ...ok, q_phone: "call me" }), /phone number/);
  assert.throws(() => checkAnswers(qs, { ...ok, q_phone: "+1 (2" }), /phone number/);
  assert.equal(checkAnswers(qs, { ...ok, q_phone: "+1 415 555 0123" })[1].answer, "+1 415 555 0123");
  assert.throws(() => checkAnswers(qs, { ...ok, q_size: "50" }), /Pick one of the choices/);
  assert.throws(() => checkAnswers(qs, null), /Please answer/);
});

test("control characters in an answer are refused, and line breaks are kept as plain ones", () => {
  assert.throws(() => checkAnswers(qs, { q_topic: "a\u0007b", q_size: "1" }), /can't use/);
  assert.equal(checkAnswers(qs, { q_topic: "a\r\nb\rc", q_size: "1" })[0].answer, "a\nb\nc");
});
