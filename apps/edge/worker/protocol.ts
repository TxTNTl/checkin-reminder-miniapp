import { addDays, beijingDay, computeReminders, isDateKey, isTimeKey, projectPlan, toInstant } from "../../../packages/core/index.js";
import type { ConfirmationMessage, EditIntent, EditMessage, LocalSnapshot, NotificationRecord,
  ReceiptMessage, Settings, WindowBinding } from "../../../packages/core/index.js";
import { count, fields, identifier, list, object } from "../store/fields.js";

export type Edit = Exclude<EditMessage, { type: "confirmImport" }>;
export type AlertRequest = ConfirmationMessage | ReceiptMessage;
export type AlertRow = Extract<NotificationRecord, { state: "accepted"; channel: "popup" }>;
export type Identity = WindowBinding & { datasetId: string };
export type Permission = "granted" | "denied" | "unknown";
export type Source = Identity | "app" | null;
export type Preview = { op: "preview"; mode: Settings["checkinMode"]; sound: boolean };

function intent(v: unknown): v is EditIntent {
  if (!object(v)) return false;
  switch (v.type) {
    case "cycleDate": case "clearDate":
      return fields(v, ["type", "date"]) && typeof v.date === "string";
    case "assignDate":
      return fields(v, ["type", "date", "shiftId"]) && typeof v.date === "string" && identifier(v.shiftId);
    case "deleteShift": return fields(v, ["type", "id"]) && identifier(v.id);
    case "replaceShift": case "createShift":
      return fields(v, ["type", "id", "name", "label", "color", "times"]) && identifier(v.id)
        && typeof v.name === "string" && typeof v.label === "string"
        && ["blue", "green", "purple", "orange", "slate"].some(c => c === v.color)
        && list(v.times) && v.times.every(t => fields(t, ["at"]) && typeof t.at === "string");
    default: return false;
  }
}

export function edit(v: unknown): v is Edit {
  if (!object(v) || !identifier(v.datasetId) || !count(v.baseRevision)) return false;
  const base = ["type", "datasetId", "baseRevision"];
  if (v.type === "editRoster") return fields(v, [...base, "intent"]) && intent(v.intent);
  return v.type === "editSettings" && fields(v, [...base, "patch"]) && object(v.patch)
    && Object.keys(v.patch).length > 0 && Object.entries(v.patch).every(([k, value]) =>
      k === "checkinMode" ? value === "system" || value === "popup"
        : ["popupSound", "checkinEnabled", "missingEnabled"].includes(k) && typeof value === "boolean");
}

export function preview(v: unknown): v is Preview {
  return fields(v, ["op", "mode", "sound"]) && v.op === "preview"
    && (v.mode === "system" || v.mode === "popup") && typeof v.sound === "boolean";
}

function checkin(key: unknown) {
  return typeof key === "string" && key.length === 24 && key.startsWith("checkin/")
    && isDateKey(key.slice(8, 18)) && key[18] === "/" && isTimeKey(key.slice(19));
}

export function alertRequest(v: unknown): v is AlertRequest {
  if (!object(v) || !identifier(v.datasetId) || !identifier(v.sessionId) || !count(v.windowId)) return false;
  const base = ["type", "datasetId", "windowId", "sessionId"];
  if (v.type === "confirm" || v.type === "verifyConfirm") {
    return fields(v, [...base, "keys"]) && list(v.keys) && v.keys.length > 0
      && v.keys.every(checkin) && new Set(v.keys).size === v.keys.length;
  }
  base.push("key", "claimRevision");
  return checkin(v.key) && count(v.claimRevision) && (v.type === "rendered" ? fields(v, base)
    : v.type === "sound" && fields(v, [...base, "result"]) && (v.result === "played" || v.result === "blocked"));
}

export function settings(s: Settings, patch: Extract<Edit, { type: "editSettings" }>["patch"], at: number): Settings {
  return {
    ...s, ...patch,
    ...((patch.checkinEnabled ?? s.checkinEnabled)
      ? { checkinEnabled: true, checkinFrom: s.checkinFrom ?? at }
      : { checkinEnabled: false, checkinFrom: null }),
    ...((patch.missingEnabled ?? s.missingEnabled)
      ? { missingEnabled: true, missingFrom: s.missingFrom ?? at }
      : { missingEnabled: false, missingFrom: null }),
  };
}

export function reminders(s: LocalSnapshot, now: number) {
  const plan = projectPlan(s, now);
  if ("code" in plan) return plan;
  return computeReminders(plan, s.records.map(r => r.key), now);
}

export function view(s: LocalSnapshot, now: number, warning: string | null) {
  const computed = reminders(s, now);
  if ("code" in computed) return computed;
  const { datasetId, revision, shifts, schedules, settings } = s;
  const { nextAt, nextCheckinAt, excluded } = computed;
  const today = beijingDay(now);
  if (typeof today !== "string") return { code: "CLOCK_ERROR" } as const;
  const yesterday = addDays(today, -1);
  const previous = schedules.find(row => row.date === yesterday);
  const missedYesterday = previous?.minutes.some(m => {
    const due = toInstant(previous.date, m.at);
    return typeof due === "number" && settings.checkinFrom !== null
      && Math.max(m.eligibleFrom, settings.checkinFrom) < due
      && !s.records.some(r => r.key === "checkin/" + previous.date + "/" + m.at);
  });
  const recent = s.records.slice(-20).reverse().map(r => ({
    key: r.key, state: r.state === "claimed" ? "unknown" : r.state, channel: r.channel,
    reason: r.reason, calledAt: r.calledAt, targetDate: r.targetDate,
    renderedAt: r.popup?.renderedAt, sound: r.popup?.sound, dismissal: r.popup?.dismissal,
  }));
  return { datasetId, revision, shifts, schedules, settings, asOf: now, today, nextAt, nextCheckinAt,
    processedKeys: s.records.map(r => r.key), recent, warning,
    missed: missedYesterday === true || excluded.some(e => e.reason === "TOO_LATE") || recent.some(r => r.state === "expired") };
}

export function bound(s: LocalSnapshot, id: Identity) {
  return s.records.filter((r): r is AlertRow => s.datasetId === id.datasetId
    && r.popup?.sessionId === id.sessionId && r.popup.windowId === id.windowId);
}

export function openRows(s: LocalSnapshot) {
  return s.records.filter((r): r is AlertRow => r.popup?.dismissal === "open");
}

export function alertView(s: LocalSnapshot, id: Identity) {
  const rows = bound(s, id).filter(r => r.popup.dismissal === "open");
  if (!rows.length) return { code: "STALE" } as const;
  const items = rows.sort((a, b) => a.dueAt - b.dueAt).map(r => ({
    key: r.key, claimRevision: r.revision, day: r.day, minute: r.minute,
    rendered: r.popup.renderedAt !== undefined, sound: r.popup.sound,
  }));
  return { code: "READY", ...id, revision: s.revision, items } as const;
}
export type AlertView = Extract<ReturnType<typeof alertView>, { code: "READY" }>;
