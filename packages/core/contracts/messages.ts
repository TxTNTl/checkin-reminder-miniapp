import type { ClaimRevision, DateKey, EditIntent, Revision, Settings } from "./model.js";
import type { CheckinKey, WindowBinding } from "./reminders.js";

interface EditBase {
  readonly datasetId: string;
  readonly baseRevision: Revision;
  readonly claimRevision?: never;
}

type EditableSettings = Pick<Settings, "checkinEnabled" | "checkinMode" | "popupSound" | "missingEnabled">;
type SettingsPatch = Partial<EditableSettings> & {
  [K in keyof EditableSettings]: Pick<EditableSettings, K>
}[keyof EditableSettings];

export type EditMessage = EditBase & (
  | { readonly type: "editRoster"; readonly intent: EditIntent }
  | { readonly type: "editSettings"; readonly patch: SettingsPatch }
  | { readonly type: "confirmImport"; readonly today: DateKey; readonly previewId: string }
);

interface PopupSource extends WindowBinding {
  readonly datasetId: string;
  readonly baseRevision?: never;
}

export type ReceiptMessage = PopupSource & {
  readonly key: CheckinKey;
  readonly claimRevision: ClaimRevision;
  readonly keys?: never;
} & (
  | { readonly type: "rendered"; readonly result?: never }
  | { readonly type: "sound"; readonly result: "played" | "blocked" }
);

interface ConfirmationKeys extends PopupSource {
  readonly keys: readonly [CheckinKey, ...CheckinKey[]];
  readonly key?: never;
  readonly claimRevision?: never;
}

export type ConfirmationMessage = ConfirmationKeys & (
  | { readonly type: "confirm" }
  | { readonly type: "verifyConfirm" }
);

// nativeClose and platformResult are private Edge events, not page messages.
export type PageMessage = EditMessage | ReceiptMessage | ConfirmationMessage;

export type ConfirmationCheck = "CONFIRMED" | "OPEN" | "STALE" | "UNKNOWN";
export type StorageOutcome = "COMMITTED" | "WRITE_FAILED" | "WRITE_UNKNOWN";
export type ErrorCode =
  | "INVALID_DATE" | "INVALID_TIME" | "INVALID_SHIFT" | "PROTECTED" | "IN_USE"
  | "READ_ONLY_DATE" | "INVALID_REFERENCE" | "INVALID_PLAN" | "INVALID_FILE"
  | "UNSUPPORTED_VERSION" | "CONFLICT" | "CORRUPT" | "CLOCK_ERROR" | "ALARM_FAILED"
  | "INVALID_MESSAGE" | "UNTRUSTED" | "INVALID_STATE" | "STALE"
  | Exclude<StorageOutcome, "COMMITTED">;

export interface ContractError {
  readonly code: ErrorCode;
}
