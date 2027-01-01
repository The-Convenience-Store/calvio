// Slot maths. The work happens in Rust (crates/slots/, built to apps/server/slots/slots.wasm by tools/build-slots.sh);
// this file passes numbers across and gives it timezone offsets from the platform's own timezone data.
import engine from "./slots.wasm";

export type Window = { weekday: number; startMin: number; endMin: number }; // weekday 0 = Sunday
export type Busy = { start: number; end: number }; // UTC ms, end exclusive

const formats = new Map<string, Intl.DateTimeFormat>();

function readOffset(ms: number, tz: string): number {
  let f = formats.get(tz);
  // More than there are zones: a guest can spell one in any mix of capitals, and each spelling keeps about 21 KB.
  if (!f && formats.size >= 500) formats.clear();
  if (!f) formats.set(tz, f = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23",
    year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }));
  const parts = f.formatToParts(new Date(ms));
  const p = (t: string) => Number(parts.find((x) => x.type === t)!.value);
  const asUtc = Date.UTC(p("year"), p("month") - 1, p("day"), p("hour"), p("minute"), p("second"));
  return asUtc - Math.floor(ms / 1000) * 1000;
}
// The first formatter for a named zone loads the zone data, several ms. Paid here, while the program loads, so no
// first request pays it: Workers Free allows a request 10 ms. Any named zone does.
readOffset(0, "America/New_York");

const DAY = 86_400_000;
const days = new Map<string, number | null>();
// The engine asks for the same zone and day many times running; the last one is answered without building its key.
let lastZone = "", lastDay = NaN, last: number | null = null;
/** Offset of `tz` from UTC at instant `ms`, in ms (Asia/Kolkata -> +19_800_000).
 * Reading it is slow, so it's kept for each UTC day. On days the clocks change (null) each instant is read. */
export function tzOffset(ms: number, tz: string): number {
  const d = Math.floor(ms / DAY);
  if (d !== lastDay || tz !== lastZone) {
    const key = `${tz} ${d}`;
    let kept = days.get(key);
    if (kept === undefined) {
      const start = readOffset(d * DAY, tz);
      kept = start === readOffset((d + 1) * DAY, tz) ? start : null;
      if (days.size >= 5000) days.clear();
      days.set(key, kept);
    }
    lastZone = tz; lastDay = d; last = kept;
  }
  return last ?? readOffset(ms, tz);
}

// Calls are synchronous, so the zone the engine asks about is whichever call is running.
let zone = "UTC";
const known = new Map<string, boolean>();
const names = new TextDecoder();
/** A named zone's offset for the calendar reader, or NaN when the platform doesn't know it. */
function namedOffset(at: number, len: number, ms: number) {
  const name = names.decode(new Uint8Array(wasm.memory.buffer, at, len));
  if (!known.has(name)) {
    if (known.size >= 500) known.clear();
    try { new Intl.DateTimeFormat("en", { timeZone: name }); known.set(name, true); } catch { known.set(name, false); }
  }
  return known.get(name) ? total(ms, name, NaN) : NaN;
}
/** A throw would unwind through the engine with its buffer still borrowed and break every later call, so imports never throw. */
function total(ms: number, tz: string, fallback: number) {
  try { return tzOffset(ms, tz); } catch { return fallback; }
}
// Only instants past the platform's date range throw, and those are never inside an asked range, so 0 is safe for the owner.
const wasm = new WebAssembly.Instance(engine, { host: { tz_offset: (ms: number) => total(ms, zone, 0), tz_offset_in: namedOffset } }).exports as {
  memory: WebAssembly.Memory;
  buffer(len: number): number;
  text_buffer(len: number): number;
  open_slots(): number;
  busy_in(): number;
  held_events(): number;
  local_day_of(ms: number): number;
  utc_of_wall(wall: number): number;
  periods_of(ms: number): number;
  in_room(): number;
  guest_closed(start: number, now: number, changeHours: number, movesLeft: number): number;
  broken_limit(start: number, now: number, minNotice: number, maxDaysAhead: number): number;
  run_starts(start: number, everyWeeks: number, count: number): number;
  plan_run(): number;
  run_length(): number;
  shared_piece(): number;
  shared_starts(): number;
  check_hours(): number;
  check_lengths(): number;
  pick_length(): number;
  check_answer(): number;
};
const inZone = <T>(tz: string, run: () => T): T => { zone = tz; return run(); };

/** The layout version of crates/slots/src/wasm.rs; the engine refuses any other. */
const VERSION = 4;
const REFUSED = ["", "the layout version differs", "the request's length is wrong", "a value isn't a whole number", "a value is out of range"];
const UNREAD = ["", "it isn't text", "a time can't be read", "a repeat rule can't be read", "a repeat runs too long"];

function send(numbers: number[], run: () => number): number {
  const ask = [VERSION, numbers.length + 2, ...numbers];
  // Take the place first: making room can grow the engine's memory, which replaces any older view of it.
  const at = wasm.buffer(ask.length);
  new Float64Array(wasm.memory.buffer, at, ask.length).set(ask);
  return run();
}

/** Sends numbers to the engine, runs it, and reads back pairs. A negative answer is a refusal. */
function call(numbers: number[], run: () => number, what: string): [number, number][] {
  const n = send(numbers, run);
  if (n < 0) {
    const why = n <= -10 ? UNREAD[-n - 10] : REFUSED[-n];
    throw new Error(`${what}: ${why ?? "code " + n}`);
  }
  return pairs(n);
}

/** The n pairs the engine left in its buffer. */
function pairs(n: number): [number, number][] {
  const out = new Float64Array(wasm.memory.buffer, wasm.buffer(n * 2), n * 2);
  return Array.from({ length: n }, (_, i) => [out[2 * i], out[2 * i + 1]]);
}

/** UTC ms for a wall-clock time (dayUtcMs = Date.UTC of the calendar date, plus minutes) in `tz`. */
export const zonedToUtc = (wallAsUtc: number, tz: string): number => inZone(tz, () => wasm.utc_of_wall(wallAsUtc));

/** The calendar date (as Date.UTC midnight) that instant `ms` falls on in `tz`. */
export const localDay = (ms: number, tz: string): number => inZone(tz, () => wasm.local_day_of(ms));

/** The day, the week from Monday and the month `ms` falls in, in `tz`, each as [from, to). */
export const periodsOf = (ms: number, tz: string): [number, number][] => inZone(tz, () => pairs(wasm.periods_of(ms)));

type RoomAsk = { weekCap: number; monthCap: number; seats: number; fromMs: number; toMs: number; nowMs: number; open: number[]; taken: number[] };
/** What the week and month caps leave of the open times, and the first date of each full week and month (crates/slots/src/lib.rs). */
export function roomLeft(o: RoomAsk, tz: string): { open: number[]; weeks: number[]; months: number[] } {
  const ask = [o.weekCap, o.monthCap, o.seats, o.fromMs, o.toMs, o.nowMs, o.open.length, ...o.open, o.taken.length, ...o.taken];
  const out = inZone(tz, () => call(ask, wasm.in_room, "the slot engine refused the request"));
  const of = (kind: number) => out.filter(([k]) => k === kind).map(([, v]) => v);
  return { open: of(0), weeks: of(1), months: of(2) };
}

/** The starts of a run, every `everyWeeks` weeks at the same time of day in `tz`. */
export const runStarts = (start: number, everyWeeks: number, count: number, tz: string): number[] =>
  inZone(tz, () => pairs(wasm.run_starts(start, everyWeeks, count))).map(([s]) => s);

const WHY = [undefined, "taken", "soon", "ahead"] as const;
export type Planned = { start: number; open: boolean; /** Why it can't be booked. */ why?: "taken" | "soon" | "ahead"; /** Other open times within three days, for one that's taken. */ others?: number[] };

/** Whether each date of a run can be booked, and if not, why and what's open near it (crates/slots/src/series.rs). */
export function planDates(starts: number[], open: number[], nowMs: number, tz: string, l: Limits): Planned[] {
  const ask = [nowMs, l.minNotice, l.maxDaysAhead, starts.length, ...starts, open.length, ...open];
  const dates: Planned[] = [];
  for (const [kind, v] of inZone(tz, () => call(ask, wasm.plan_run, "the slot engine refused the request"))) {
    if (kind === 4) (dates.at(-1)!.others ??= []).push(v);
    else dates.push(kind ? { start: v, open: false, why: WHY[kind] } : { start: v, open: true });
  }
  return dates;
}

/** How many dates of the run the picked starts reach over, or why they make no run. */
export function runLength(o: { start: number; starts: number[]; everyWeeks: number; max: number; apartMs: number }, tz: string): number | "not a run" | "too close" {
  // Whole milliseconds cross: a fraction of one is never an open time, so it's still turned down later.
  const ask = [Math.floor(o.start), o.everyWeeks, o.max, o.apartMs, o.starts.length, ...o.starts.map(Math.floor)];
  const n = inZone(tz, () => send(ask, wasm.run_length));
  if (n === -101) return "not a run";
  if (n === -102) return "too close";
  if (n < 0) throw new Error(`the slot engine refused the request: ${REFUSED[-n] ?? "code " + n}`);
  return n;
}

/** The minutes the other hosts' time is read in for a team meeting (crates/slots/src/lib.rs). */
export function sharedPiece(minutes: number, marks: number[]): number {
  const n = send([minutes, marks.length, ...marks], wasm.shared_piece);
  if (n < 0) throw new Error(`the slot engine refused the request: ${REFUSED[-n] ?? "code " + n}`);
  return n;
}

// Anything that isn't a safe whole number is sent as -1 so the engine turns it down as before.
const whole = (x: number) => Number.isSafeInteger(x) ? x : -1;

/** Why these hours can't be saved, or null when they can (crates/slots/src/lib.rs). */
export function checkHours(windows: Window[]): "weekday" | "window" | "overlap" | null {
  const ask = [windows.length, ...windows.flatMap((w) => [whole(w.weekday), whole(w.startMin), whole(w.endMin)])];
  const n = send(ask, wasm.check_hours);
  if (n === -101) return "weekday";
  if (n === -102) return "window";
  if (n === -103) return "overlap";
  if (n < 0) throw new Error(`the slot engine refused the request: ${REFUSED[-n] ?? "code " + n}`);
  return null;
}

/** Why these lengths can't be saved, or null when they can (crates/slots/src/lib.rs). */
export function checkLengths(minutes: number[]): "many" | "minutes" | "twice" | null {
  const n = send([minutes.length, ...minutes.map(whole)], wasm.check_lengths);
  if (n === -101) return "many";
  if (n === -102) return "minutes";
  if (n === -103) return "twice";
  if (n < 0) throw new Error(`the slot engine refused the request: ${REFUSED[-n] ?? "code " + n}`);
  return null;
}

/** The first offered length, or the one asked for if offered (crates/slots/src/lib.rs). */
export function pickLength(offered: number[], asked: number | null): number | null {
  const ask = [asked === null ? 0 : 1, whole(asked ?? -1), offered.length, ...offered.map(whole)];
  const n = send(ask, wasm.pick_length);
  if (n === -101) return null;
  if (n < 0) throw new Error(`the slot engine refused the request: ${REFUSED[-n] ?? "code " + n}`);
  return n;
}

export type AnswerAsk = { kind: "text" | "phone" | "choice" | "many" | "number"; required: boolean; longest: number; min?: number; max?: number; given: string[]; options?: string[] };
const ANSWER_KINDS = { text: 0, phone: 1, choice: 2, many: 3, number: 4 } as const;
const ANSWER_BAD = [undefined, "missing", "long", "characters", "phone", "choice", "number", "range"] as const;

/** Cleans one guest answer, or names why it can't be saved (crates/slots/src/answers.rs). */
export function checkAnswer(ask: AnswerAsk): { answer: string } | { bad: "missing" | "long" | "characters" | "phone" | "choice" | "number" | "range" } {
  const options = ask.options ?? [];
  const lengths = putTexts([...ask.given, ...options]);
  const givenLens = lengths.slice(0, ask.given.length);
  const optionLens = lengths.slice(ask.given.length);
  const numbers = [ANSWER_KINDS[ask.kind], ask.required ? 1 : 0, ask.longest, ask.min ?? NaN, ask.max ?? NaN,
    givenLens.length, ...givenLens, optionLens.length, ...optionLens];
  const n = send(numbers, wasm.check_answer);
  if (n >= 0) {
    if (!n) return { answer: "" };
    const at = wasm.text_buffer(n);
    return { answer: names.decode(new Uint8Array(wasm.memory.buffer, at, n)) };
  }
  if (n <= -101 && n >= -107) return { bad: ANSWER_BAD[-n - 100]! };
  throw new Error(`the slot engine refused the request: ${REFUSED[-n] ?? "code " + n}`);
}

/** The first host's starts at which all the others are free for the whole meeting, given each one's open pieces. */
export const sharedStarts = (mine: number[], others: number[][], minutes: number, piece: number): number[] =>
  call([minutes, piece, mine.length, ...mine, others.length, ...others.flatMap((o) => [o.length, ...o])], wasm.shared_starts, "the slot engine refused the request").map(([s]) => s);

/** What a guest may no longer do: 1 cancel or move, as it's too late, plus 2 move, as their moves are used up. */
export const guestClosed = (start: number, nowMs: number, changeHours: number | null | undefined, movesLeft: number | null | undefined): number =>
  wasm.guest_closed(start, nowMs, changeHours ?? NaN, movesLeft ?? NaN);

/** Per event type limits. Minutes, except maxDaysAhead (days, 0 = no limit). */
export type Limits = { bufferBefore: number; bufferAfter: number; minNotice: number; maxDaysAhead: number };
export const NO_LIMITS: Limits = { bufferBefore: 0, bufferAfter: 0, minNotice: 0, maxDaysAhead: 0 };

const BROKEN = [null, "notice", "ahead"] as const;

/** Why `start` breaks a limit, or null. Shared by slot listing and the booking check so both agree. */
export function limitBroken(start: number, nowMs: number, tz: string, l: Limits): string | null {
  return BROKEN[inZone(tz, () => wasm.broken_limit(start, nowMs, l.minNotice, l.maxDaysAhead))];
}

export type OpenAsk = {
  windows: Window[]; tz: string; minutes: number;
  /** Minutes from one start to the next. Without it, the meeting's own length. */
  step?: number | null;
  fromMs: number; toMs: number; nowMs: number; busy: Busy[];
  limits?: Limits;
  overrides?: Map<string, { startMin: number; endMin: number }[]>; // "YYYY-MM-DD" -> that date's hours; [] = day off
  /** Sessions per day for this event type, 0 = no limit, and guests per time. */
  dailyCap?: number; seats?: number;
  /** A booking being moved, whose own time counts as open. */
  hole?: Busy | null;
  /** Bookings already made with the owner; sameType ones are this event type's sessions. */
  booked?: { sameType: boolean; start: number; end: number }[];
};

/** Open start times with the places left at each. Every rule lives in the engine (crates/slots/src/lib.rs). */
export function openTimes(o: OpenAsk): { start: number; places: number }[] {
  const l = o.limits ?? NO_LIMITS;
  const booked = o.booked ?? [];
  // The layout read_ask in crates/slots/src/wasm.rs reads, after the version and length.
  const ask = [o.minutes, o.step ?? 0, o.fromMs, o.toMs, o.nowMs, l.bufferBefore, l.bufferAfter, l.minNotice, l.maxDaysAhead, o.dailyCap ?? 0, o.seats ?? 1,
    ...(o.hole ? [1, o.hole.start, o.hole.end] : [0]),
    o.windows.length, ...o.windows.flatMap((w) => [w.weekday, w.startMin, w.endMin]),
    o.overrides?.size ?? 0, ...[...(o.overrides ?? [])].flatMap(([day, rs]) => [Date.parse(day + "T00:00:00Z"), rs.length, ...rs.flatMap((r) => [r.startMin, r.endMin])]),
    o.busy.length, ...o.busy.flatMap((b) => [b.start, b.end]),
    booked.length, ...booked.flatMap((b) => [b.sameType ? 1 : 0, b.start, b.end])];
  return inZone(o.tz, () => call(ask, wasm.open_slots, "the slot engine refused the request")).map(([start, places]) => ({ start, places }));
}

/** Open start times for one-to-one bookings with nothing else booked, as the base slot tests use. */
export const slots = (o: OpenAsk): number[] => openTimes(o).map((x) => x.start);

const utf8 = new TextEncoder();

/** Puts texts one after another in the text buffer and returns each one's byte length. */
function putTexts(texts: string[]): number[] {
  const parts = texts.map((t) => utf8.encode(t));
  const total = parts.reduce((n, b) => n + b.length, 0);
  const at = wasm.text_buffer(total);
  if (total) {
    const out = new Uint8Array(wasm.memory.buffer, at, total);
    let pos = 0;
    for (const b of parts) {
      out.set(b, pos);
      pos += b.length;
    }
  }
  return parts.map((b) => b.length);
}

/** Busy ranges in calendar text that overlap fromMs to toMs. Repeats are expanded in the engine (crates/slots/src/ics.rs).
 * An event that can't be read exactly holds all the time it may cover; `held` says how many there were. */
export function calendarBusy(icsData: string, ownerTz: string, fromMs: number, toMs: number): { busy: Busy[]; held: number } {
  putTexts([icsData]);
  return inZone(ownerTz, () => {
    const busy = call([fromMs, toMs], wasm.busy_in, "the calendar couldn't be read").map(([start, end]) => ({ start, end }));
    return { busy, held: wasm.held_events() };
  });
}
