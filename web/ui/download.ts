import { csv } from "./csv";

/** Saves rows as a CSV named with today's date. */
export function downloadCsv(name: string, rows: string[][]) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv(rows)], { type: "text/csv" }));
  a.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}
