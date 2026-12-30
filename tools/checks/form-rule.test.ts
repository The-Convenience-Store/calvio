import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("new form: a rule's header row wraps, so its remove button stays in the card at very large text", () => {
  assert.match(readFileSync(new URL("../../apps/web/forms/FormEditor.tsx", import.meta.url), "utf8"), /<div className="flex flex-wrap items-center gap-1">\s*<span className="mr-auto font-medium">Rule /);
});
