import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test(".dev.vars.example lists every setting self-hosting.md names", () => {
  const example = read("../../../.dev.vars.example");
  const rows = read("../../../docs/self-hosting.md").split("\n").filter((l) => l.startsWith("| `"));
  // wrangler.toml [vars] and bindings aren't set in .dev.vars.
  const names = rows
    .filter((row) => !/binding|\[vars\]/.test(row.split("|")[2]))
    .flatMap((row) => [...row.split("|")[1].matchAll(/`([A-Z_]+)`/g)].map((m) => m[1]));
  assert.ok(names.includes("MICROSOFT_CLIENT_ID"));
  for (const name of names) assert.match(example, new RegExp(`^#? ?${name}=`, "m"), name);
});
