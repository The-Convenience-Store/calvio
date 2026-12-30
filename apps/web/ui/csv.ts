/** Rows as a spreadsheet file. Visitors wrote these, so a cell that a spreadsheet would run as a formula is marked as text. Phone numbers and negative numbers are left alone. */
export const csv = (rows: string[][]) => "\ufeff" + rows.map((r) => r.map((v) => {
  const safe = /^[=+\-@\t\r]/.test(v) && !/^[+-][\d\s().-]+$/.test(v) ? "'" + v : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}).join(",") + "\r\n").join("");
