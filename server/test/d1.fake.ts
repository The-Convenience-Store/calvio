// D1's meta.changes counts everything a statement changed, what its triggers wrote included. node:sqlite's own count leaves those out.
import type { DatabaseSync } from "node:sqlite";

export function changed(raw: DatabaseSync, sql: string, args: unknown[]) {
  const total = () => Number((raw.prepare("SELECT total_changes() AS n").get() as { n: number }).n), before = total();
  (raw.prepare(sql).run as Function)(...args);
  return total() - before;
}
