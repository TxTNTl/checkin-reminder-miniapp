import type {
  DateKey, ImportPreview, LocalSnapshot, ReminderTime, Shift, ShiftDefinition, TransferFile,
} from "../contracts/index.js";
import { isDateKey, isTimeKey } from "../calendar/date/index.js";
import { fitsUtf8, parseTransferText } from "./json.js";

export { MAX_TRANSFER_BYTES } from "./json.js";

const invalid = { code: "INVALID_FILE" } as const;
type FileError = typeof invalid | { readonly code: "UNSUPPORTED_VERSION" };
const graphemes = new Intl.Segmenter("zh", { granularity: "grapheme" });
const visible = /[^\p{White_Space}\p{C}]/u;

function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function validLabel(label: string): boolean {
  let count = 0;
  for (const { segment } of graphemes.segment(label)) {
    if (++count > 2 || !visible.test(segment)) return false;
  }
  return count > 0;
}

// Rebuild every level. No snapshot object, array or user-supplied toJSON
// method is ever passed to the serializer.
function definition(value: unknown): ShiftDefinition | null {
  if (!exact(value, ["id", "kind", "name", "label", "color", "times"])) return null;
  const { id, kind, color } = value;
  if (typeof id !== "string" || !id || id !== id.trim() || id !== id.normalize("NFC") || !fitsUtf8(id)
    || typeof value.name !== "string" || typeof value.label !== "string" || !Array.isArray(value.times)
    || (color !== "slate" && color !== "blue" && color !== "orange" && color !== "green" && color !== "purple")) {
    return null;
  }
  const name = value.name.trim().normalize("NFC");
  const label = value.label.trim().normalize("NFC");
  if (!fitsUtf8(name) || !fitsUtf8(label) || !visible.test(name) || [...name].length > 12 || !validLabel(label)) {
    return null;
  }
  const times: ReminderTime[] = [];
  let last = "";
  for (const item of value.times) {
    if (!exact(item, ["at"]) || !isTimeKey(item.at) || item.at <= last) return null;
    last = item.at;
    times.push({ at: item.at });
  }
  if (kind === "custom" && !["day", "late", "rest"].includes(id)) return { id, kind, name, label, color, times };
  if (kind === "rest" && id === "rest" && !times.length) return { id, kind, name, label, color, times: [] };
  if (kind === "day" && id === "day") return { id, kind, name, label, color, times };
  if (kind === "late" && id === "late") return { id, kind, name, label, color, times };
  return null;
}

function checkedFile(value: unknown): TransferFile | FileError {
  if (!exact(value, ["format", "formatVersion", "zone", "shifts", "schedules"])
    || value.format !== "checkin-reminder" || !Number.isSafeInteger(value.formatVersion)) return invalid;
  if (value.formatVersion !== 1) return { code: "UNSUPPORTED_VERSION" };
  if (value.zone !== "Asia/Shanghai" || !Array.isArray(value.shifts) || !Array.isArray(value.schedules)) return invalid;

  const shifts: ShiftDefinition[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  const labels = new Set<string>();
  for (const raw of value.shifts) {
    const shift = definition(raw);
    if (!shift || ids.has(shift.id) || names.has(shift.name) || labels.has(shift.label)) return invalid;
    ids.add(shift.id);
    names.add(shift.name);
    labels.add(shift.label);
    shifts.push(shift);
  }

  const schedules: TransferFile["schedules"][number][] = [];
  const dates = new Set<DateKey>();
  const referenced = new Set<string>();
  for (const row of value.schedules) {
    if (!exact(row, ["date", "shiftId"]) || !isDateKey(row.date) || dates.has(row.date)
      || typeof row.shiftId !== "string" || !ids.has(row.shiftId)) return invalid;
    dates.add(row.date);
    referenced.add(row.shiftId);
    schedules.push({ date: row.date, shiftId: row.shiftId });
  }
  if (referenced.size !== ids.size) return invalid;
  schedules.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  return { format: "checkin-reminder", formatVersion: 1, zone: "Asia/Shanghai", shifts, schedules };
}

export function decodeTransfer(text: string): TransferFile | FileError {
  return checkedFile(parseTransferText(text));
}

// The caller supplies a verified snapshot. Select latest before excluding
// archived IDs, or an archived definition could reappear through its history.
function activeShifts(snapshot: LocalSnapshot): Shift[] {
  const latest = new Map<string, Shift>();
  for (const shift of snapshot.shifts) {
    if ((latest.get(shift.id)?.version ?? 0) < shift.version) latest.set(shift.id, shift);
  }
  return [...latest.values()].filter(s => !s.archived).sort((a, b) => a.order - b.order);
}

export function encodeTransfer(snapshot: LocalSnapshot, today: DateKey): string | FileError {
  if (!isDateKey(today)) return invalid;
  const used = new Set<string>();
  for (const row of snapshot.schedules) {
    if (!isDateKey(row.date)) return invalid;
    if (row.date >= today) used.add(row.shiftId);
  }
  const ids = new Map<string, string>();
  const shifts = [];
  let custom = 0;
  for (const shift of activeShifts(snapshot)) {
    if (!used.has(shift.id)) continue;
    const id = shift.kind === "custom" ? "c" + ++custom : shift.id;
    ids.set(shift.id, id);
    const times = [];
    for (const point of shift.times) times.push({ at: point.at });
    shifts.push({ id, kind: shift.kind, name: shift.name, label: shift.label, color: shift.color, times });
  }
  const schedules = [];
  for (const row of snapshot.schedules) {
    if (row.date < today) continue;
    const shiftId = ids.get(row.shiftId);
    if (!shiftId) return invalid;
    schedules.push({ date: row.date, shiftId });
  }
  const file = checkedFile({ format: "checkin-reminder", formatVersion: 1, zone: "Asia/Shanghai", shifts, schedules });
  if ("code" in file) return file;
  const text = JSON.stringify(file);
  return fitsUtf8(text) ? text : invalid;
}

function sameDefinition(a: ShiftDefinition, b: ShiftDefinition): boolean {
  return a.kind === b.kind && a.name === b.name && a.label === b.label && a.color === b.color
    && a.times.length === b.times.length && a.times.every(({ at }, i) => at === b.times[i]?.at);
}

// File IDs are only foreign keys within this file. An identical custom
// definition can reuse its local ID, regardless of the file ID.
function conflicts(file: TransferFile, active: readonly Shift[]): Set<string> {
  const byId = new Map(active.map(s => [s.id, s]));
  const byName = new Map(active.map(s => [s.name, s]));
  const byLabel = new Map(active.map(s => [s.label, s]));
  const blocked = new Set<string>();
  for (const shift of file.shifts) {
    const local = shift.kind === "custom"
      ? byName.get(shift.name) ?? byLabel.get(shift.label)
      : byId.get(shift.kind);
    if (local ? !sameDefinition(shift, local) : shift.kind !== "custom") blocked.add(shift.id);
  }
  return blocked;
}

export function previewImport(text: string, snapshot: LocalSnapshot, today: DateKey): ImportPreview | FileError {
  if (!isDateKey(today)) return invalid;
  const file = decodeTransfer(text);
  if ("code" in file) return file;
  const blocked = conflicts(file, activeShifts(snapshot));
  const existing = new Map(snapshot.schedules.map(s => [s.date, s.shiftId]));
  const writeDates: DateKey[] = [];
  const skipped: ImportPreview["skipped"][number][] = [];
  for (const { date, shiftId } of file.schedules) {
    const local = existing.get(date);
    const reason = date < today ? "PAST" : local === "rest" ? "REST"
      : local !== undefined ? "OCCUPIED" : blocked.has(shiftId) ? "SHIFT_CONFLICT" : null;
    if (reason) skipped.push({ date, reason });
    else writeDates.push(date);
  }
  return { datasetId: snapshot.datasetId, revision: snapshot.revision, today, writeDates, skipped };
}

// Necessary but not sufficient for confirmation. T-31 owns the binding to
// the original file and page, and must recompute under the serialized writer.
export function matchesPreviewBase(preview: ImportPreview, snapshot: LocalSnapshot, today: DateKey): boolean {
  return isDateKey(today) && preview.today === today && preview.datasetId === snapshot.datasetId
    && preview.revision === snapshot.revision;
}
