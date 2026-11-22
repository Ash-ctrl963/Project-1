/**
 * Date-range resolution for analytics, done in the RESTAURANT'S timezone:
 * "today" for a cafe in Kolkata starts at 00:00 IST, not 00:00 UTC, which is
 * the difference between a 6am order landing on the right day or yesterday.
 * Ranges are half-open [start, end) so adjacent days never double-count.
 */

export type RangePreset = "today" | "yesterday" | "last7" | "last30" | "custom";

export interface ResolvedRange {
  preset: RangePreset;
  start: Date; // inclusive
  end: Date; // exclusive
  /** Local calendar days covered, e.g. ["2026-10-01", ...]. */
  days: string[];
  timezone: string;
}

export class InvalidRangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidRangeError";
  }
}

const MAX_CUSTOM_DAYS = 366;

interface Ymd {
  y: number;
  m: number;
  d: number;
}

function tzOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** The UTC instant at which the given local calendar day starts in `timeZone`. */
export function startOfLocalDay({ y, m, d }: Ymd, timeZone: string): Date {
  const guess = Date.UTC(y, m - 1, d);
  let result = guess - tzOffsetMs(guess, timeZone);
  // Re-evaluate once: the offset at the corrected instant can differ across a DST edge.
  result = guess - tzOffsetMs(result, timeZone);
  return new Date(result);
}

function localYmd(date: Date, timeZone: string): Ymd {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get("year"), m: get("month"), d: get("day") };
}

function addDays({ y, m, d }: Ymd, n: number): Ymd {
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

function fmt({ y, m, d }: Ymd): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function parseYmd(value: string | undefined, label: string): Ymd {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  if (!match) throw new InvalidRangeError(`${label} must be a date like 2026-10-31`);
  const ymd = { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
  // Reject rollovers like 2026-02-31.
  const check = addDays(ymd, 0);
  if (check.y !== ymd.y || check.m !== ymd.m || check.d !== ymd.d) {
    throw new InvalidRangeError(`${label} is not a real calendar date`);
  }
  return ymd;
}

export function resolveRange(
  preset: RangePreset,
  timeZone: string,
  options: { from?: string; to?: string; now?: Date } = {}
): ResolvedRange {
  const now = options.now ?? new Date();
  const today = localYmd(now, timeZone);

  let first: Ymd;
  let last: Ymd; // inclusive local day
  switch (preset) {
    case "today":
      first = last = today;
      break;
    case "yesterday":
      first = last = addDays(today, -1);
      break;
    case "last7":
      first = addDays(today, -6);
      last = today;
      break;
    case "last30":
      first = addDays(today, -29);
      last = today;
      break;
    case "custom": {
      first = parseYmd(options.from, "from");
      last = parseYmd(options.to, "to");
      if (fmt(first) > fmt(last)) throw new InvalidRangeError("from must be on or before to");
      break;
    }
  }

  const days: string[] = [];
  for (let cursor = first; fmt(cursor) <= fmt(last); cursor = addDays(cursor, 1)) {
    days.push(fmt(cursor));
    if (days.length > MAX_CUSTOM_DAYS) {
      throw new InvalidRangeError(`Date range can't exceed ${MAX_CUSTOM_DAYS} days`);
    }
  }

  return {
    preset,
    start: startOfLocalDay(first, timeZone),
    end: startOfLocalDay(addDays(last, 1), timeZone),
    days,
    timezone: timeZone,
  };
}

/**
 * The last `n` local days INCLUDING today, as a half-open range. Used by the
 * AI layer for its look-back windows (it needs 28/56 days, which the named
 * presets don't offer).
 */
export function resolveLastNDays(
  n: number,
  timeZone: string,
  now: Date = new Date()
): ResolvedRange {
  if (!Number.isInteger(n) || n < 1 || n > MAX_CUSTOM_DAYS) {
    throw new InvalidRangeError(`n must be between 1 and ${MAX_CUSTOM_DAYS}`);
  }
  const today = localYmd(now, timeZone);
  const first = addDays(today, -(n - 1));
  const days: string[] = [];
  for (let i = 0; i < n; i++) days.push(fmt(addDays(first, i)));
  return {
    preset: "custom",
    start: startOfLocalDay(first, timeZone),
    end: startOfLocalDay(addDays(today, 1), timeZone),
    days,
    timezone: timeZone,
  };
}
