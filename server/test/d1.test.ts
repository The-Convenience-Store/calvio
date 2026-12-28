// The stand-ins count changes as D1 does (d1.fake.ts), and a trigger's writes are counted with the statement that set it off, so only the two below are allowed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Allowed because nothing that reads meta.changes writes to booking_hosts or moves start_utc (the next test).
const ALLOWED = ["booking_hosts_joined", "booking_hosts_moved"];

test("no migration adds a trigger but the two that keep a joined booking's start", () => {
  const dir = join(import.meta.dirname, "../../migrations");
  for (const f of readdirSync(dir)) for (const [, name] of readFileSync(join(dir, f), "utf8").matchAll(/CREATE\s+(?:TEMP\w*\s+)?TRIGGER\s+(?:IF\s+NOT\s+EXISTS\s+)?(\S+)/gi)) assert.ok(ALLOWED.includes(name!), `${f}: ${name}`);
});

// A new one of these sets a trigger off. Add it here only if its meta.changes is never read: today the booking's batch leaves
// that line's count alone, and the move reads its row back with RETURNING.
test("only two statements set those triggers off", () => {
  const dir = join(import.meta.dirname, "..");
  const found = (readdirSync(dir, { recursive: true }) as string[]).map((f) => f.replaceAll("\\", "/")).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.startsWith("test/"))
    .flatMap((f) => [...readFileSync(join(dir, f), "utf8").matchAll(/INSERT[A-Z ]* INTO booking_hosts|UPDATE booking_hosts|UPDATE bookings SET (?:(?!WHERE)[^`"])*?\bstart_utc = /g)].map((m) => `${f}: ${m[0]}`));
  assert.deepEqual(found.sort(), ["bookings/booking.ts: INSERT INTO booking_hosts", "bookings/booking.ts: UPDATE bookings SET start_utc = "]);
});
