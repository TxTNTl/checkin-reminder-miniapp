import type {
  Candidate, ConfirmationMessage, EditMessage, LocalSnapshot, NotificationRecord,
  Plan, ReceiptMessage, ReminderResult, TransferFile,
} from "../index.js";

const started = 1797548400000;
const rest = {
  id: "rest", kind: "rest", name: "休息", label: "休", color: "slate", times: [],
} satisfies TransferFile["shifts"][number];

export const snapshot = {
  schemaVersion: 1, datasetId: "demo", revision: 7,
  shifts: [
    { id: "day", kind: "day", name: "白班", label: "白", color: "blue", order: 1,
      times: [{ at: "09:30" }, { at: "18:30" }], archived: false, version: 1, effectiveAt: started },
    { id: "late", kind: "late", name: "晚班", label: "晚", color: "orange", order: 2,
      times: [{ at: "08:00" }, { at: "17:00" }, { at: "19:00" }, { at: "23:00" }],
      archived: false, version: 1, effectiveAt: started },
    { ...rest, order: 3, archived: false, version: 1, effectiveAt: started },
  ],
  schedules: [{ date: "2026-12-19", shiftId: "rest", updatedAt: started, minutes: [] }],
  settings: {
    zone: "Asia/Shanghai", checkinEnabled: true, checkinMode: "system", popupSound: true,
    missingEnabled: true, missingAt: "20:00", checkinFrom: started, missingFrom: started,
  },
  records: [],
} satisfies LocalSnapshot;

export const plan: Plan = {
  datasetId: snapshot.datasetId, revision: snapshot.revision, today: "2026-12-18",
  settings: snapshot.settings, days: [{ date: "2026-12-19", minutes: [] }],
};

export const result: ReminderResult = {
  due: [], excluded: [], nextAt: 1797595200000, nextCheckinAt: null,
};

const checkin = {
  kind: "checkin", day: "2026-12-18", minute: "08:00", key: "checkin/2026-12-18/08:00",
  dueAt: 1797552000000, revision: 7,
} satisfies Candidate;

export const system = {
  ...checkin, state: "accepted", channel: "system", calledAt: 1797552000087, updatedAt: 1797552001200,
} satisfies NotificationRecord;

const source = { datasetId: "demo", sessionId: "s1", windowId: 42 };
export const first = {
  ...system, revision: 5, channel: "popup",
  popup: { sessionId: "s1", windowId: 42, action: "created", renderedAt: 1797552000170,
    sound: "played", dismissal: "open" },
} satisfies NotificationRecord;

export const second = {
  ...first, key: "checkin/2026-12-18/08:03", minute: "08:03", revision: 9,
  dueAt: 1797552180000, calledAt: 1797552180020, updatedAt: 1797552180180,
  popup: { ...first.popup, action: "merged", renderedAt: 1797552180170, sound: "attempted" },
} satisfies NotificationRecord;

export const confirmation = {
  ...source, type: "confirm", keys: [first.key, second.key],
} satisfies ConfirmationMessage;
export const verify: ConfirmationMessage = { ...confirmation, type: "verifyConfirm" };
export const sound = {
  ...source, type: "sound", key: second.key, claimRevision: second.revision, result: "played",
} satisfies ReceiptMessage;
export const rendered: ReceiptMessage = {
  ...source, type: "rendered", key: first.key, claimRevision: first.revision,
};

export const noGap = {
  kind: "missing", key: "missing/2027-01-10", day: "2027-01-10", dueAt: 1799582400000,
  revision: 7, updatedAt: 1799582400010, state: "skipped", reason: "NO_GAP", missingCount: 0,
} satisfies NotificationRecord;

export const missing = {
  kind: "missing", key: noGap.key, day: noGap.day, dueAt: noGap.dueAt,
  revision: 7, updatedAt: noGap.updatedAt, missingCount: 2, targetDate: "2027-01-12",
  state: "claimed", channel: "system",
} satisfies NotificationRecord;

// Independent rows from the ten legal combinations, not one ledger.
export const states: readonly NotificationRecord[] = [
  missing, system, first,
  { ...missing, state: "failed", reason: "NO_GRANT" },
  { ...missing, state: "failed", reason: "REJECTED", calledAt: missing.dueAt },
  { ...missing, state: "unknown", reason: "RESULT_UNKNOWN" },
  noGap,
  { ...noGap, reason: "FILLED", channel: "system" },
  { ...missing, state: "skipped", reason: "DISABLED" },
  { ...checkin, state: "expired", channel: "popup", reason: "TOO_LATE", updatedAt: 1797552600001 },
];

export const file = {
  format: "checkin-reminder", formatVersion: 1, zone: "Asia/Shanghai",
  shifts: [rest], schedules: [{ date: "2028-02-29", shiftId: "rest" }],
} satisfies TransferFile;

const base = { datasetId: "demo", baseRevision: 7 };
export const edits: readonly EditMessage[] = [
  { ...base, type: "editRoster", intent: { type: "assignDate", date: "2026-12-19", shiftId: "rest" } },
  { ...base, type: "editSettings", patch: { popupSound: false } },
  { ...base, type: "confirmImport", today: "2026-12-18", previewId: "preview-1" },
];
