import { beijingDay, isDateKey, isTimeKey } from "../../../packages/core/calendar/date/index.js";
import { initialRoster } from "../../../packages/core/calendar/roster/index.js";
import type { LocalSnapshot, Shift } from "../../../packages/core/contracts/index.js";
import { count, fields, identifier, list, object } from "./fields.js";
import { validRecord } from "./ledger.js";

export function initialSnapshot(datasetId: string, now: number): LocalSnapshot | null {
  const roster = initialRoster(now);
  if ("code" in roster || !identifier(datasetId)) return null;
  return {
    schemaVersion: 1, datasetId, revision: 0, shifts: roster.shifts, schedules: [], records: [],
    settings: {
      zone: "Asia/Shanghai", checkinEnabled: true, checkinFrom: now, checkinMode: "system",
      popupSound: true, missingEnabled: true, missingAt: "20:00", missingFrom: now,
    },
  };
}

const visible = /[^\p{White_Space}\p{C}]/u;
const segments = new Intl.Segmenter("zh", { granularity: "grapheme" });
const builtins = ["day", "late", "rest"];

function instant(v: unknown): v is number {
  return typeof v === "number" && typeof beijingDay(v) === "string";
}

function validShift(v: unknown): v is Shift {
  if (!fields(v, ["id", "kind", "name", "label", "color", "times", "order", "version", "effectiveAt", "archived"])
    || !identifier(v.id) || !identifier(v.name) || !identifier(v.label) || !visible.test(v.name)
    || [...v.name].length > 12 || !count(v.order) || v.order < 1 || !count(v.version) || v.version < 1
    || !instant(v.effectiveAt) || typeof v.archived !== "boolean" || !list(v.times)
    || typeof v.color !== "string" || !["slate", "blue", "orange", "green", "purple"].includes(v.color)) return false;
  const glyphs = Array.from(segments.segment(v.label));
  if (glyphs.length > 2 || !glyphs.every(g => visible.test(g.segment))) return false;
  const builtin = builtins[v.order - 1];
  if (builtin ? v.kind !== builtin || v.id !== builtin || v.archived
    : v.kind !== "custom" || builtins.includes(v.id)) return false;
  if (v.kind === "rest" && v.times.length) return false;
  let last = "";
  for (const t of v.times) {
    if (!fields(t, ["at"]) || !isTimeKey(t.at) || t.at <= last) return false;
    last = t.at;
  }
  return true;
}

function validRoster(shifts: unknown[], schedules: unknown, initializedAt: number): boolean {
  if (!list(schedules)) return false;
  const history = new Map<string, Shift[]>();
  let order = 0;
  for (const shift of shifts) {
    if (!validShift(shift)) return false;
    const versions = history.get(shift.id) ?? [];
    const prev = versions.at(-1);
    if (shift.version !== versions.length + 1 || shift.order < order) return false;
    if (prev ? prev.archived || shift.order !== prev.order || shift.effectiveAt < prev.effectiveAt
      : shift.archived || shift.order === order) return false;
    order = shift.order;
    versions.push(shift);
    history.set(shift.id, versions);
  }
  if (builtins.some(id => history.get(id)?.[0]?.effectiveAt !== initializedAt)) return false;
  const names = new Set<string>(), labels = new Set<string>();
  for (const versions of history.values()) {
    const last = versions.at(-1);
    if (!last || last.archived) continue;
    if (names.has(last.name) || labels.has(last.label)) return false;
    names.add(last.name);
    labels.add(last.label);
  }
  // For a present/future date all committed versions already precede its end.
  let lastDate = "";
  for (const row of schedules) {
    if (!fields(row, ["date", "shiftId", "minutes", "updatedAt"]) || !isDateKey(row.date)
      || row.date <= lastDate || !identifier(row.shiftId) || !instant(row.updatedAt) || !list(row.minutes)) return false;
    lastDate = row.date;
    const versions = history.get(row.shiftId);
    if (!versions?.[0] || row.updatedAt < versions[0].effectiveAt) return false;
    const end = Date.parse(row.date + "T00:00:00+08:00") + 86_400_000;
    let i = versions.length - 1;
    while (i >= 0 && versions[i]!.effectiveAt >= end) i--;
    const shift = versions[i];
    if (!shift || shift.archived || row.updatedAt >= end || row.minutes.length !== shift.times.length) return false;
    for (const [j, m] of row.minutes.entries()) {
      if (!fields(m, ["at", "eligibleFrom"]) || m.at !== shift.times[j]?.at
        || !instant(m.eligibleFrom) || m.eligibleFrom < initializedAt || m.eligibleFrom >= end) return false;
    }
  }
  return true;
}

function validStart(enabled: unknown, from: unknown, initializedAt: number): boolean {
  return enabled === true ? instant(from) && from >= initializedAt : enabled === false && from === null;
}

export function validSnapshot(value: unknown): value is LocalSnapshot {
  if (!object(value)) return false;
  const names = ["schemaVersion", "datasetId", "revision", "shifts", "schedules", "settings", "records"];
  if (Object.hasOwn(value, "recoveryAt")) {
    if (!instant(value.recoveryAt)) return false;
    names.push("recoveryAt");
  }
  if (!fields(value, names) || value.schemaVersion !== 1 || !identifier(value.datasetId)
    || !count(value.revision) || !list(value.shifts) || !list(value.records)) return false;
  // Ordered history starts with day v1. A retained minute can predate its current shift.
  const first = value.shifts[0];
  if (!object(first) || !instant(first.effectiveAt)) return false;
  const initializedAt = first.effectiveAt;
  if (!validRoster(value.shifts, value.schedules, initializedAt)) return false;
  const s = value.settings;
  if (!fields(s, ["zone", "missingAt", "checkinEnabled", "checkinFrom", "missingEnabled", "missingFrom",
    "popupSound", "checkinMode"]) || s.zone !== "Asia/Shanghai" || s.missingAt !== "20:00"
    || typeof s.popupSound !== "boolean" || (s.checkinMode !== "system" && s.checkinMode !== "popup")
    || !validStart(s.checkinEnabled, s.checkinFrom, initializedAt)
    || !validStart(s.missingEnabled, s.missingFrom, initializedAt)) return false;
  const keys = new Set<string>(), sessions = new Map<string, number>();
  for (const r of value.records) {
    if (!validRecord(r, value.revision, sessions) || keys.has(r.key)) return false;
    keys.add(r.key);
  }
  return true;
}

export function clockBehind(data: LocalSnapshot, now: number): boolean {
  const s = data.settings;
  return !instant(now) || (s.checkinFrom !== null && s.checkinFrom > now)
    || (s.missingFrom !== null && s.missingFrom > now) || data.shifts.some(x => x.effectiveAt > now)
    || data.schedules.some(r => r.updatedAt > now || r.minutes.some(m => m.eligibleFrom > now))
    || data.records.some(r => r.updatedAt > now);
}
