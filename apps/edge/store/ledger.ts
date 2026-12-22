import type { NotificationRecord, PopupRecord } from "../../../packages/core/contracts/index.js";
import { addDays, beijingDay, isDateKey, isTimeKey, toInstant } from "../../../packages/core/calendar/date/index.js";
import { count, fields, identifier, object, same } from "./fields.js";

function binding(value: unknown, called: number, updated: number, sessions: Map<string, number>): boolean {
  if (!object(value)) return false;
  const rendered = Object.hasOwn(value, "renderedAt");
  const names = ["sessionId", "windowId", "action", "sound", "dismissal"];
  if (rendered) names.push("renderedAt");
  const { sessionId, windowId, action, sound, dismissal, renderedAt } = value;
  if (!fields(value, names) || !identifier(sessionId) || !count(windowId)
    || (sessions.has(sessionId) && sessions.get(sessionId) !== windowId)
    || (action !== "created" && action !== "merged")
    || (dismissal !== "open" && dismissal !== "confirmed" && dismissal !== "unverified"
      && !(rendered && dismissal === "native"))) return false;
  sessions.set(sessionId, windowId);
  return rendered
    ? typeof renderedAt === "number" && Number.isSafeInteger(renderedAt) && renderedAt >= called
      && renderedAt <= updated && (sound === "off" || sound === "attempted" || sound === "played" || sound === "blocked")
    : sound === "off" || sound === "waiting";
}

export function validRecord(r: unknown, revision: number, sessions: Map<string, number>): r is NotificationRecord {
  if (!object(r) || !isDateKey(r.day) || !count(r.revision) || r.revision >= revision
    || typeof r.updatedAt !== "number" || typeof beijingDay(r.updatedAt) !== "string") return false;
  const names = ["day", "dueAt", "key", "kind", "revision", "state", "updatedAt"];
  const due = toInstant(r.day, r.kind === "checkin" && isTimeKey(r.minute) ? r.minute : "20:00");
  if (typeof due !== "number" || r.dueAt !== due || r.updatedAt < due) return false;
  if (r.kind === "checkin") {
    if (!isTimeKey(r.minute) || r.key !== `checkin/${r.day}/${r.minute}`) return false;
    names.push("minute");
  } else {
    if (r.kind !== "missing" || r.key !== `missing/${r.day}` || !count(r.missingCount) || r.missingCount > 5) return false;
    names.push("missingCount");
    if (r.missingCount === 0) {
      if (r.state !== "skipped") return false;
      if (r.reason === "NO_GAP") return fields(r, [...names, "reason"]);
      return r.reason === "FILLED" && r.channel === "system" && fields(r, [...names, "reason", "channel"]);
    }
    const last = addDays(r.day, 6 - r.missingCount);
    if (r.channel !== "system" || !isDateKey(r.targetDate) || typeof last !== "string"
      || r.targetDate <= r.day || r.targetDate > last) return false;
    names.push("targetDate");
  }
  if (r.channel !== "system" && r.channel !== "popup") return false;
  names.push("channel");
  const called = typeof r.calledAt === "number" && Number.isSafeInteger(r.calledAt)
    && r.calledAt >= due && r.calledAt <= r.updatedAt && beijingDay(r.calledAt) === r.day
    && (r.kind !== "checkin" || r.calledAt - due <= 600_000);
  switch (r.state) {
    case "claimed": return fields(r, names);
    case "accepted":
      if (!called || typeof r.calledAt !== "number") return false;
      return r.channel === "system" ? fields(r, [...names, "calledAt"])
        : fields(r, [...names, "calledAt", "popup"]) && binding(r.popup, r.calledAt, r.updatedAt, sessions);
    case "failed":
      if (r.reason === "REJECTED") return called && fields(r, [...names, "calledAt", "reason"]);
      return fields(r, [...names, "reason"]) && (r.channel === "system"
        ? r.reason === "PERMISSION_UNKNOWN" || r.reason === "NO_GRANT" : r.reason === "WINDOW_INVALID");
    case "unknown":
      if (called) names.push("calledAt");
      return r.reason === "RESULT_UNKNOWN" && fields(r, [...names, "reason"]);
    case "expired":
      return fields(r, [...names, "reason"]) && (r.reason === "DAY_ENDED"
        || (r.kind === "checkin" && r.reason === "TOO_LATE"));
    case "skipped":
      return fields(r, [...names, "reason"]) && (r.reason === "NOT_EFFECTIVE" || r.reason === "DISABLED"
        || (r.kind === "checkin" && r.reason === "REMOVED"));
    default: return false;
  }
}

function advancesPopup(a: PopupRecord, b: PopupRecord): boolean {
  if (a.dismissal !== "open" || a.sessionId !== b.sessionId || a.windowId !== b.windowId
    || a.action !== b.action || (a.renderedAt !== undefined && b.renderedAt !== a.renderedAt)) return false;
  return a.sound === b.sound || (a.sound === "waiting" && b.sound === "attempted")
    || (a.sound === "attempted" && (b.sound === "played" || b.sound === "blocked"));
}

// Worker verifies message provenance. Storage independently preserves occupied keys.
export function protectsLedger(before: readonly NotificationRecord[], after: readonly NotificationRecord[],
  revision: number): boolean {
  const prior = new Map(before.map(r => [r.key, r]));
  for (const next of after) {
    const old = prior.get(next.key);
    if (!old) {
      if (next.revision !== revision || (next.state !== "claimed" && next.reason !== "NO_GAP")) return false;
      continue;
    }
    prior.delete(next.key);
    if (same(old, next)) continue;
    if (old.revision !== next.revision || old.channel !== next.channel || old.updatedAt > next.updatedAt
      || (old.calledAt !== undefined && old.calledAt !== next.calledAt)) return false;
    if (old.state === "claimed") continue;
    if (old.state === "unknown" && (next.state === "accepted" || next.reason === "REJECTED")
      && old.targetDate === next.targetDate && old.missingCount === next.missingCount) continue;
    if (old.popup && next.popup && advancesPopup(old.popup, next.popup)) continue;
    return false;
  }
  return prior.size === 0;
}
