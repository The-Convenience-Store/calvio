// Cloudflare keeps what the hosted app logs. An error's text can quote a guest's name, email or key (a provider's reply does),
// so only its kind, status and place in our code are written. Plain strings lose anything shaped like an email or a key.
// shortcut: it drops every error message, ours too, but for a database constraint's; keep a list of safe ones if a failure can't be found from the place.
// The built-in kinds that tell a timeout from a cancel from a bad value. Any other name could be someone's text.
const KINDS = /^(?:Type|Range|Syntax|Reference|Timeout|Abort|Network|Data|Operation|InvalidState)Error$/;
// Table and column names are ours. Only from the start, so a provider's reply that says the same isn't taken for it.
const CONSTRAINT = /^(?:D1_ERROR: )?((?:UNIQUE|NOT NULL) constraint failed: \w+\.\w+(?:, \w+\.\w+)*|FOREIGN KEY constraint failed)/;
const ID = /^(?:[a-z]+_)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const scrub = (s: string) => s.replace(/[^\s"'<>(),:]+@[^\s"'<>(),]+/g, "[email]")
  .replace(/[\w-]{20,}/g, (w) => (/\d/.test(w) && !ID.test(w) ? "[key]" : w));

function safe(a: unknown, depth = 0): unknown {
  if (typeof a === "string") return scrub(a);
  if (a === null || a === undefined || typeof a === "number" || typeof a === "boolean") return a;
  if (!(a instanceof Error)) return typeof a;
  // The stack repeats the message first, and a message can hold lines that look like frames.
  const stack = a.stack ?? "", said = a.message ? stack.indexOf(a.message) : 0;
  const frames = said < 0 ? [] : stack.slice(said + a.message.length).split("\n").filter((l) => /^\s+at /.test(l));
  const status = (a as { status?: unknown }).status;
  const kind = [a.constructor.name, a.name !== a.constructor.name && KINDS.test(a.name) ? a.name : "", typeof status === "number" ? status : "", CONSTRAINT.exec(a.message)?.[1]].filter(Boolean).join(" ");
  // What it was thrown for. Only an error is looked into: a thrown string could be anyone's words.
  const behind = depth < 3 ? [a.cause, ...(a instanceof AggregateError ? a.errors.slice(0, 5) : [])].filter((x) => x !== undefined) : [];
  return [kind, ...frames, ...behind.map((x) => "from " + (x instanceof Error ? safe(x, depth + 1) : typeof x))].join("\n");
}

for (const level of ["log", "info", "warn", "error", "debug"] as const) {
  const write = console[level].bind(console);
  console[level] = (...args: unknown[]) => write(...args.map((a) => safe(a)));
}
