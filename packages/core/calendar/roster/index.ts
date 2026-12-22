import type {
  DateKey, EditIntent, Instant, LocalSnapshot, Plan, ReminderTime, RosterChange, RosterResult,
  Schedule, Shift, TimeKey,
} from "../../contracts/index.js";
import { beijingDay, isDateKey, isTimeKey } from "../date/index.js";

type Roster = Pick<LocalSnapshot, "shifts" | "schedules">;
type DefinitionEdit = Extract<EditIntent, { id: string; name: string }>;
export type RosterError =
  | { readonly code: "IN_USE"; readonly referenceCount: number; readonly nearestDate: DateKey }
  | { readonly code: "INVALID_DATE" | "INVALID_SHIFT" | "PROTECTED" | "INVALID_REFERENCE"
      | "READ_ONLY_DATE" | "CLOCK_ERROR" };

const invalidShift = { code: "INVALID_SHIFT" } as const;
const invalidReference = { code: "INVALID_REFERENCE" } as const;

// Called once by the owner of a verified new dataset. Never merge defaults on read.
export function initialRoster(commitAt: Instant): RosterResult | RosterError {
  if (typeof beijingDay(commitAt) !== "string") return { code: "CLOCK_ERROR" };
  const base = { version: 1, effectiveAt: commitAt, archived: false } as const;
  return {
    shifts: [
      { ...base, id: "day", kind: "day", order: 1, name: "白班", label: "白", color: "blue",
        times: [{ at: "09:30" }, { at: "18:30" }] },
      { ...base, id: "late", kind: "late", order: 2, name: "晚班", label: "晚", color: "orange",
        times: [{ at: "08:00" }, { at: "17:00" }, { at: "19:00" }, { at: "23:00" }] },
      { ...base, id: "rest", kind: "rest", order: 3, name: "休息", label: "休", color: "slate", times: [] },
    ],
    schedules: [], changes: [],
  };
}

// Input is a verified snapshot ordered by (order, version). Same-ms ties
// resolve to the last version. A historical day ends at Beijing midnight.
function versionsAt(shifts: readonly Shift[], day?: DateKey): Map<string, Shift> {
  const latest = new Map<string, Shift>();
  for (const shift of shifts) {
    if (day !== undefined) {
      const start = beijingDay(shift.effectiveAt);
      if (typeof start !== "string" || start > day) continue;
    }
    latest.set(shift.id, shift);
  }
  return latest;
}

function matches(row: Schedule, shift: Shift | undefined): shift is Shift {
  return !!shift && shift.archived === false && Array.isArray(shift.times)
    && Array.isArray(row.minutes) && row.minutes.length === shift.times.length
    && shift.times.every(({ at }, i) => row.minutes[i]?.at === at);
}

export function resolveShift(roster: Roster, date: DateKey, now: Instant): Shift | null | RosterError {
  const today = beijingDay(now);
  if (typeof today !== "string" || !isDateKey(date)) return { code: "INVALID_DATE" };
  const row = roster.schedules.find(item => item.date === date);
  if (!row) return null;
  const shift = versionsAt(roster.shifts, date < today ? date : undefined).get(row.shiftId);
  return matches(row, shift) ? shift : invalidReference;
}

function normalize(input: DefinitionEdit, active: readonly Shift[]) {
  if (Object.keys(input).length !== 6 || typeof input.name !== "string" || typeof input.label !== "string"
    || !["slate", "blue", "orange", "green", "purple"].includes(input.color)
    || !Array.isArray(input.times)) return null;
  const name = input.name.trim().normalize("NFC");
  const label = input.label.trim().normalize("NFC");
  const visible = /[^\p{White_Space}\p{C}]/u;
  const segments = new Intl.Segmenter("zh", { granularity: "grapheme" });
  const glyphs = Array.from(segments.segment(label), s => s.segment);
  if (!visible.test(name) || [...name].length > 12 || !glyphs.length || glyphs.length > 2
    || !glyphs.every(g => visible.test(g))
    || active.some(s => s.id !== input.id && (s.name === name || s.label === label))) return null;

  const minutes = new Set<TimeKey>();
  for (const time of input.times) {
    if (!isTimeKey(time?.at) || Object.keys(time).length !== 1 || minutes.has(time.at)) return null;
    minutes.add(time.at);
  }
  return { name, label, color: input.color, times: [...minutes].sort().map(at => ({ at })) };
}

function sameTimes(a: readonly ReminderTime[], b: readonly ReminderTime[]): boolean {
  return a.length === b.length && a.every(({ at }, i) => b[i]?.at === at);
}

function ordered(shifts: readonly Shift[], next: Shift): Shift[] {
  return [...shifts, next].sort((a, b) => a.order - b.order || a.version - b.version);
}

// One comparison per affected date, even for a direct switch between two IDs.
function applyDates(roster: Roster, dates: readonly DateKey[], next: Shift | undefined,
  commitAt: Instant): RosterResult {
  const rows = new Map(roster.schedules.map(row => [row.date, row]));
  const changes: RosterChange[] = [];
  for (const date of dates) {
    const old = rows.get(date);
    const origins = new Map(old?.minutes.map(m => [m.at, m.eligibleFrom]));
    const added: TimeKey[] = [];
    const retained: TimeKey[] = [];
    if (next) {
      const minutes = next.times.map(({ at }) => {
        const origin = origins.get(at);
        (origin === undefined ? added : retained).push(at);
        origins.delete(at);
        return { at, eligibleFrom: origin ?? commitAt };
      });
      const updatedAt = old?.shiftId === next.id ? old.updatedAt : commitAt;
      rows.set(date, { date, shiftId: next.id, updatedAt, minutes });
    } else {
      rows.delete(date);
    }
    changes.push({ date, added, retained, removed: [...origins.keys()] });
  }
  const schedules = [...rows.values()].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  return { shifts: roster.shifts, schedules, changes };
}

export function editRoster(roster: Roster, intent: EditIntent, commitAt: Instant): RosterResult | RosterError {
  const { shifts, schedules } = roster;
  const today = beijingDay(commitAt);
  if (typeof today !== "string" || shifts.some(s => s.effectiveAt > commitAt)
    || schedules.some(s => s.updatedAt > commitAt)) return { code: "CLOCK_ERROR" };
  const latest = versionsAt(shifts);
  const active = [...latest.values()].filter(s => !s.archived);
  const unchanged = { shifts, schedules, changes: [] };
  if (!intent || typeof intent !== "object") return invalidShift;
  if ("date" in intent) {
    if (Object.keys(intent).length !== (intent.type === "assignDate" ? 3 : 2)) return invalidReference;
    const { date } = intent;
    if (!isDateKey(date)) return { code: "INVALID_DATE" };
    if (date < today) return { code: "READ_ONLY_DATE" };
    const row = schedules.find(s => s.date === date);
    const index = active.findIndex(s => s.id === row?.shiftId);
    if (row && !matches(row, active[index])) return invalidReference;
    let next: Shift | undefined;
    switch (intent.type) {
      case "assignDate":
        next = active.find(s => s.id === intent.shiftId);
        if (!next) return invalidReference;
        break;
      case "cycleDate": next = active[index + 1]; break;
      case "clearDate": break;
      default: return invalidReference;
    }
    return next?.id === row?.shiftId ? unchanged : applyDates(roster, [date], next, commitAt);
  }

  const { id } = intent;
  if (typeof id !== "string" || !id || id !== id.trim() || id !== id.normalize("NFC")) return invalidShift;
  const current = latest.get(id);
  if (intent.type === "createShift") {
    if (current || ["day", "late", "rest"].includes(id)) return invalidShift;
    const fields = normalize(intent, active);
    const order = (shifts.at(-1)?.order ?? 0) + 1;
    if (!fields || !Number.isSafeInteger(order)) return invalidShift;
    const next: Shift = { ...fields, id, kind: "custom", order, archived: false, version: 1, effectiveAt: commitAt };
    return { shifts: [...shifts, next], schedules, changes: [] };
  }

  if (!current || current.archived) return invalidReference;
  const references = schedules.filter(s => s.shiftId === id);
  const affected = references.filter(s => s.date >= today);
  const version = current.version + 1;
  if (intent.type === "deleteShift") {
    if (Object.keys(intent).length !== 2) return invalidShift;
    if (current.kind !== "custom") return { code: "PROTECTED" };
    const first = affected[0];
    if (first) return { code: "IN_USE", referenceCount: affected.length, nearestDate: first.date };
    if (!references.length) return { shifts: shifts.filter(s => s.id !== id), schedules, changes: [] };
    if (!Number.isSafeInteger(version)) return invalidShift;
    const archive: Shift = { ...current, version, effectiveAt: commitAt, archived: true };
    return { shifts: ordered(shifts, archive), schedules, changes: [] };
  }

  if (intent.type !== "replaceShift") return invalidShift;
  const fields = normalize(intent, active);
  if (!fields || (current.kind === "rest" && fields.times.length)) return invalidShift;
  if (current.name === fields.name && current.label === fields.label && current.color === fields.color
    && sameTimes(current.times, fields.times)) return unchanged;
  if (!Number.isSafeInteger(version)) return invalidShift;
  const base = { ...fields, version, effectiveAt: commitAt };
  const next: Shift = current.kind === "rest"
    ? { ...current, ...base, times: [] }
    : { ...current, ...base };
  if (affected.some(row => !matches(row, current))) return invalidReference;
  return applyDates({ shifts: ordered(shifts, next), schedules }, affected.map(s => s.date), next, commitAt);
}

// The caller validates the whole committed snapshot, including its ledger.
// Reject inconsistent roster references before projecting away their identity.
export function projectPlan(snapshot: LocalSnapshot, now: Instant): Plan | { readonly code: "INVALID_PLAN" } {
  const today = beijingDay(now);
  const invalid = { code: "INVALID_PLAN" } as const;
  if (typeof today !== "string" || snapshot?.schemaVersion !== 1 || !Array.isArray(snapshot.schedules)
    || !Array.isArray(snapshot.shifts) || snapshot.shifts.some(s => !Number.isSafeInteger(s?.effectiveAt)
      || s.effectiveAt > now)) return invalid;
  const latest = versionsAt(snapshot.shifts);
  for (const kind of ["day", "late", "rest"]) {
    const builtin = latest.get(kind);
    if (!builtin || builtin.kind !== kind || builtin.archived) return invalid;
  }
  const days: Pick<Schedule, "date" | "minutes">[] = [];
  let previous = "";
  for (const row of snapshot.schedules) {
    if (!isDateKey(row?.date) || row.date <= previous || !Number.isSafeInteger(row.updatedAt)
      || row.updatedAt > now || !latest.has(row.shiftId)) return invalid;
    previous = row.date;
    if (row.date < today) continue;
    if (!matches(row, latest.get(row.shiftId))) return invalid;
    days.push({ date: row.date, minutes: row.minutes });
  }
  return { datasetId: snapshot.datasetId, revision: snapshot.revision, settings: snapshot.settings, today, days };
}
