import type {
  ConfirmationMessage, NotificationRecord, ReceiptMessage, ReminderResult, TransferFile,
  ConfirmationCheck, StorageOutcome,
} from "../index.js";
import { confirmation, file, first, missing, noGap, plan, sound, system } from "./valid.js";

// types.test.mjs verifies the unsuppressed diagnostic on each following line.
// @ts-expect-error TS2741 nextCheckinAt
export const missingCheckin: ReminderResult = { due: [], excluded: [], nextAt: null };
// @ts-expect-error TS2741 nextAt
export const missingWake: ReminderResult = { due: [], excluded: [], nextCheckinAt: null };
// @ts-expect-error TS2322 popup
export const unbound: NotificationRecord = { ...system, channel: "popup" };
// @ts-expect-error TS2322 missingCount
export const falseGap: NotificationRecord = { ...noGap, missingCount: 2 };

// @ts-expect-error TS2322 channel
export const wrongChannel: NotificationRecord = { ...missing, channel: "popup" };
// @ts-expect-error TS2322 claimRevision
export const sharedRevision: ConfirmationMessage = { ...confirmation, claimRevision: 5 };

const { claimRevision, ...withoutRevision } = sound;
export { claimRevision };
// @ts-expect-error TS2322 claimRevision
export const incomplete: ReceiptMessage = withoutRevision;
// @ts-expect-error TS2322 popup
export const systemBinding: NotificationRecord = { ...system, popup: first.popup };
// @ts-expect-error TS2322 calledAt
export const earlyCall: Extract<NotificationRecord, { state: "claimed" }> = { ...missing, calledAt: noGap.dueAt };
// @ts-expect-error TS2353 records
export const leaked: TransferFile = { ...file, records: [] };
// @ts-expect-error TS2540 revision
plan.revision = 13;
// @ts-expect-error TS2584 document
export const platformLeak = document.title;

// @ts-expect-error TS2322 WRITE_UNKNOWN
export const storageAsConfirmation: ConfirmationCheck = "WRITE_UNKNOWN";
// @ts-expect-error TS2322 unknown
export const notificationAsStorage: StorageOutcome = "unknown";
// @ts-expect-error TS2322 sessionId
export const invalidSession: NotificationRecord = { ...first, popup: { ...first.popup, sessionId: 42 } };

// Check the narrowed fields too, independent of other union branches.
// @ts-expect-error TS2322 missingCount
export const invalidCount: Extract<NotificationRecord, { reason: "NO_GAP" }> = { ...noGap, missingCount: 2 };
// @ts-expect-error TS2322 channel
export const missingPopup: Extract<NotificationRecord, { kind: "missing" }> = { ...missing, channel: "popup" };
