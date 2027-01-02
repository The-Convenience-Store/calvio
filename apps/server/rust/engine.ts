// Runs the areas written in Rust (crates/server, built by tools/build-server.sh).
import * as rust from "./server.js";
import module from "./server.wasm";

let state: "new" | "running" | "stopped" = "new", waiting: ((e: Error) => void)[] = [];

/** Rust calls this as it panics. Nothing in its memory can be trusted after that, so what waits on it fails, and the next call starts it again. */
export function crashed(why: string) {
  console.error("The Rust part stopped:", why);
  state = "stopped";
  const all = waiting;
  waiting = [];
  for (const fail of all) fail(new Error("The Rust part stopped"));
}

/** Rust asks for rows of two numbers this way: each row's first, then its second, in the query's order. */
export function pairs(rows: Record<string, number>[]) {
  const all = new Float64Array(rows.length * 2);
  let i = 0;
  for (const r of rows) for (const column in r) all[i++] = r[column]!;
  return all;
}

/** Calls into Rust, which answers in JSON. */
export async function ask<T>(call: (r: typeof rust) => Promise<string>): Promise<T> {
  if (state === "new") rust.initSync({ module });
  if (state === "stopped") rust.__wbg_reset_state();
  state = "running";
  let fail!: (e: Error) => void;
  const stopped = new Promise<never>((_, reject) => waiting.push(fail = reject));
  try { return JSON.parse(await Promise.race([call(rust), stopped])) as T; }
  finally { waiting = waiting.filter((f) => f !== fail); }
}
