import type {
  Candidate, CheckinKey, DateKey, EventKey, ExclusionReason, Instant, MissingKey, Plan,
  RecheckReason, ReminderResult, Settings, TimeKey,
} from "../contracts/index.js";
import { beijingDay, isDateKey, isTimeKey, nextFiveDays, toInstant } from "../calendar/date/index.js";

const invalid = { code: "INVALID_PLAN" } as const;
type InvalidPlan = typeof invalid;
const maxLate = 600_000;

export function eventKey(day: DateKey, kind: "checkin", minute: TimeKey): CheckinKey | InvalidPlan;
export function eventKey(day: DateKey, kind: "missing"): MissingKey | InvalidPlan;
export function eventKey(day: DateKey, kind: Candidate["kind"], minute?: TimeKey): EventKey | InvalidPlan {
  if (!isDateKey(day)) return invalid;
  if (kind === "missing" && minute === undefined) return `missing/${day}`;
  if (kind === "checkin" && isTimeKey(minute)) return `checkin/${day}/${minute}`;
  return invalid;
}

function validKey(key: EventKey): boolean {
  if (typeof key !== "string") return false;
  const [kind, day, minute] = key.split("/");
  if (!isDateKey(day)) return false;
  return kind === "missing" ? eventKey(day, kind) === key
    : kind === "checkin" && isTimeKey(minute) && eventKey(day, kind, minute) === key;
}

function fields(value: object, names: readonly string[]): boolean {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name));
}

function validSettings(s: Settings, now: Instant): boolean {
  const validStart = (enabled: boolean, from: Instant | null) => enabled === false
    ? from === null : enabled === true && from !== null && Number.isSafeInteger(from) && from <= now;
  return fields(s, ["zone", "missingAt", "checkinMode", "popupSound", "checkinEnabled", "checkinFrom",
    "missingEnabled", "missingFrom"])
    && s.zone === "Asia/Shanghai" && s.missingAt === "20:00" && typeof s.popupSound === "boolean"
    && (s.checkinMode === "system" || s.checkinMode === "popup")
    && validStart(s.checkinEnabled, s.checkinFrom) && validStart(s.missingEnabled, s.missingFrom);
}

function validPlan(plan: Plan, keys: readonly EventKey[], now: Instant): boolean {
  if (!fields(plan, ["datasetId", "revision", "today", "settings", "days"])
    || typeof plan.datasetId !== "string" || !plan.datasetId.trim() || plan.datasetId.trim() !== plan.datasetId
    || plan.datasetId.normalize("NFC") !== plan.datasetId || !isDateKey(plan.today)
    || !Number.isSafeInteger(plan.revision) || plan.revision < 0 || plan.today !== beijingDay(now)
    || !validSettings(plan.settings, now) || !Array.isArray(plan.days)
    || !Array.isArray(keys) || new Set(keys).size !== keys.length) return false;
  for (const key of keys) if (!validKey(key)) return false;
  let lastDate = "";
  for (const row of plan.days) {
    if (!fields(row, ["date", "minutes"]) || !isDateKey(row.date) || row.date < plan.today
      || row.date <= lastDate || !Array.isArray(row.minutes)) return false;
    lastDate = row.date;
    let lastTime = "";
    for (const m of row.minutes) {
      if (!fields(m, ["at", "eligibleFrom"]) || !isTimeKey(m.at) || m.at <= lastTime
        || !Number.isSafeInteger(m.eligibleFrom) || m.eligibleFrom > now) return false;
      lastTime = m.at;
    }
  }
  return true;
}

function gapCount(n: number): n is 1 | 2 | 3 | 4 | 5 {
  return Number.isInteger(n) && n >= 1 && n <= 5;
}

export function computeReminders(plan: Plan, processedKeys: readonly EventKey[], now: Instant):
  ReminderResult | InvalidPlan {
  if (!validPlan(plan, processedKeys, now)) return invalid;
  const { today, revision, settings } = plan;
  const processed = new Set(processedKeys);
  const due: Candidate[] = [];
  const rejected: { dueAt: Instant; key: EventKey; reason: ExclusionReason }[] = [];
  let nextAt: Instant | null = null;
  let nextCheckinAt: Instant | null = null;

  function consider(key: EventKey, dueAt: Instant, from: Instant, checkin: boolean): boolean {
    const reason = processed.has(key) ? "PROCESSED" : from >= dueAt ? "NOT_EFFECTIVE"
      : checkin && now - dueAt > maxLate ? "TOO_LATE" : null;
    if (reason) {
      if (dueAt <= now) rejected.push({ dueAt, key, reason });
      return false;
    }
    if (dueAt <= now) return true;
    if (nextAt === null || dueAt < nextAt) nextAt = dueAt;
    if (checkin && (nextCheckinAt === null || dueAt < nextCheckinAt)) nextCheckinAt = dueAt;
    return false;
  }

  if (settings.checkinEnabled) {
    for (const { date: day, minutes } of plan.days) {
      for (const { at: minute, eligibleFrom } of minutes) {
        const key = eventKey(day, "checkin", minute);
        const dueAt = toInstant(day, minute);
        if (typeof dueAt !== "number" || typeof key !== "string") return invalid;
        if (consider(key, dueAt, Math.max(settings.checkinFrom, eligibleFrom), true)) {
          due.push({ kind: "checkin", key, day, minute, dueAt, revision });
        }
      }
    }
  }
  if (settings.missingEnabled) {
    const atCheck = toInstant(today, settings.missingAt);
    const dates = nextFiveDays(today);
    if (typeof atCheck !== "number" || "code" in dates || !dates[0]) return invalid;
    const key = eventKey(today, "missing");
    const tomorrowKey = eventKey(dates[0], "missing");
    const tomorrowAt = toInstant(dates[0], settings.missingAt);
    if (typeof key !== "string" || typeof tomorrowKey !== "string" || typeof tomorrowAt !== "number") return invalid;
    consider(tomorrowKey, tomorrowAt, settings.missingFrom, false);
    if (consider(key, atCheck, settings.missingFrom, false)) {
      const assigned = new Set(plan.days.map(row => row.date));
      const gaps = dates.filter(date => !assigned.has(date));
      const base = { kind: "missing", key, day: today, dueAt: atCheck, revision } as const;
      const missingCount = gaps.length;
      const targetDate = gaps[0];
      const check: Candidate = targetDate && gapCount(missingCount)
        ? { ...base, missingCount, targetDate } : { ...base, missingCount: 0 };
      due.push(check);
    }
  }
  // Stable sort preserves check-in before missing for equal due times.
  due.sort((a, b) => a.dueAt - b.dueAt);
  const excluded = rejected.sort((a, b) => a.dueAt - b.dueAt).map(({ key, reason }) => ({ key, reason }));
  return { due, excluded, nextAt, nextCheckinAt };
}

function validOriginal(c: Candidate): boolean {
  if (!c || !isDateKey(c.day) || !Number.isSafeInteger(c.revision) || c.revision < 0) return false;
  const base = ["key", "kind", "day", "dueAt", "revision"];
  if (c.kind === "checkin") return fields(c, [...base, "minute"]) && isTimeKey(c.minute)
    && c.key === eventKey(c.day, "checkin", c.minute) && c.dueAt === toInstant(c.day, c.minute);
  if (c.kind !== "missing" || c.key !== eventKey(c.day, "missing") || c.dueAt !== toInstant(c.day, "20:00")) return false;
  if (c.missingCount === 0) return fields(c, [...base, "missingCount"]);
  const dates = nextFiveDays(c.day);
  return fields(c, [...base, "missingCount", "targetDate"]) && gapCount(c.missingCount)
    && !("code" in dates) && dates.slice(0, 6 - c.missingCount).includes(c.targetDate);
}

// The caller supplies the latest keys. There is no automatic owner exemption.
export function recheck(original: Candidate, plan: Plan, processedKeys: readonly EventKey[], now: Instant):
  Candidate | { readonly reason: RecheckReason } | InvalidPlan {
  if (!validOriginal(original)) return invalid;
  const latest = computeReminders(plan, processedKeys, now);
  if ("code" in latest || original.revision > plan.revision) return invalid;
  if (now < original.dueAt) return { reason: "EARLY" };
  if (plan.today > original.day) return { reason: "DAY_ENDED" };
  if (processedKeys.includes(original.key)) return { reason: "PROCESSED" };
  if (original.kind === "checkin" ? !plan.settings.checkinEnabled : !plan.settings.missingEnabled) {
    return { reason: "DISABLED" };
  }
  const candidate = latest.due.find(item => item.key === original.key);
  if (candidate) return candidate;
  return { reason: latest.excluded.find(item => item.key === original.key)?.reason ?? "REMOVED" };
}
