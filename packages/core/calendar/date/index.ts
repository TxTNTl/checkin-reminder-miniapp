import type { DateKey, Instant, TimeKey } from "../../contracts/index.js";

const DAY = 86_400_000;
const OFFSET = 8 * 3_600_000;
const invalidDate = { code: "INVALID_DATE" } as const;
const invalidTime = { code: "INVALID_TIME" } as const;
type InvalidDate = typeof invalidDate;

// Only parse fully qualified ISO instants. Round-trip rejects normalized overflows.
export function isDateKey(value: unknown): value is DateKey {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isTimeKey(value: unknown): value is TimeKey {
  return typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function beijingDay(now: Instant): DateKey | InvalidDate {
  if (!Number.isSafeInteger(now)) return invalidDate;
  const local = new Date(now + OFFSET);
  if (!Number.isFinite(local.getTime())) return invalidDate;
  const key = local.toISOString().slice(0, 10);
  return isDateKey(key) ? key : invalidDate;
}

export function toInstant(date: string, time: string): Instant | InvalidDate | typeof invalidTime {
  if (!isDateKey(date)) return invalidDate;
  if (!isTimeKey(time)) return invalidTime;
  return Date.parse(date + "T" + time + ":00+08:00");
}

export function addDays(date: string, delta: number): DateKey | InvalidDate {
  if (!isDateKey(date) || !Number.isSafeInteger(delta)) return invalidDate;
  return beijingDay(Date.parse(date + "T00:00:00+08:00") + delta * DAY);
}

export function nextFiveDays(today: string): readonly DateKey[] | InvalidDate {
  const days: DateKey[] = [];
  for (let n = 1; n <= 5; n++) {
    const day = addDays(today, n);
    if (typeof day !== "string") return day;
    days.push(day);
  }
  return days;
}

// Navigation always lands on day one, including when leaving a 31-day month.
export function monthStart(year: number, month: number, delta = 0): DateKey | InvalidDate {
  if (!Number.isInteger(year) || year < 1 || year > 9999 || !Number.isInteger(month)
    || month < 1 || month > 12 || !Number.isSafeInteger(delta)) return invalidDate;
  const first = new Date(0);
  first.setUTCFullYear(year, month - 1 + delta, 1);
  return beijingDay(first.getTime() - OFFSET);
}

export interface MonthGrid {
  readonly cells: readonly (DateKey | null)[];
  readonly todayIndex: number | null;
}

export function monthGrid(year: number, month: number, today: string): MonthGrid | InvalidDate {
  const first = monthStart(year, month);
  if (typeof first !== "string" || !isDateKey(today)) return invalidDate;
  const cursor = new Date(first + "T00:00:00Z");
  const leading = (cursor.getUTCDay() + 6) % 7;
  cursor.setUTCMonth(month, 0);
  const days = cursor.getUTCDate();
  const cells = Array<DateKey | null>(Math.ceil((leading + days) / 7) * 7).fill(null);
  for (let i = 0; i < days; i++) {
    const date = addDays(first, i);
    if (typeof date !== "string") return date;
    cells[leading + i] = date;
  }
  const index = cells.indexOf(today);
  return { cells, todayIndex: index < 0 ? null : index };
}
