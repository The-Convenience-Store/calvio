// The "pick several" booking question: many of the owner's choices, kept as one answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tools } from "../assistant/mcp.ts";
import { checkAnswers, checkQuestions, FORM_KINDS } from "./questions.ts";

const ask = (required: boolean) => checkQuestions([{ id: "q_topics", kind: "many", label: "Topics", required, options: ["Design", "Code", "Hiring"] }]);

test("a required one left empty is refused", () => {
  for (const empty of [{}, { q_topics: [] }]) assert.throws(() => checkAnswers(ask(true), empty), /at least one/);
});

test("picks are kept in the order of the choices, once each", () => {
  assert.deepEqual(checkAnswers(ask(true), { q_topics: ["Hiring", "Design", "Hiring"] }), [{ question: "Topics", answer: "Design, Hiring" }]);
  assert.deepEqual(checkAnswers(ask(false), { q_topics: [] }), []);
  assert.deepEqual(checkAnswers(ask(false), {}), []);
});

test("nothing picked, or something that isn't a choice, is refused", () => {
  assert.throws(() => checkAnswers(ask(true), { q_topics: [] }), /Pick at least one/);
  for (const bad of [["Design", "Sales"], "Design, Code", { a: 1 }]) assert.throws(() => checkAnswers(ask(false), { q_topics: bad }), /Pick from the choices/);
});

test("it needs choices, and routing forms don't take it", () => {
  assert.throws(() => checkQuestions([{ kind: "many", label: "T", options: ["One"] }]), /2 to 20 choices/);
  assert.throws(() => checkQuestions([{ kind: "many", label: "T", options: ["A", "B"] }], FORM_KINDS), /kind must be/);
});

test("an assistant can send a list, or one choice as text, and its instructions say so", () => {
  assert.deepEqual(checkAnswers(ask(true), { q_topics: "Code" }), [{ question: "Topics", answer: "Code" }]);
  const answers = (tools.find((t) => t.name === "book")!.inputSchema as any).properties.answers;
  assert.deepEqual(answers.additionalProperties.type, ["string", "array"]);
});
