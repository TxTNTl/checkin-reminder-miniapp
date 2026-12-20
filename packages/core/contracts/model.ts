// T06_FREEZE v1.0.0. Version metadata is not part of a snapshot or transfer.
export type ContractVersion = "1.0.0";
export type SchemaVersion = 1;
export type FormatVersion = 1;
export type Revision = number;
export type ShiftVersion = number;
/** Snapshot revision immediately before first insertion, never advanced by receipts. */
export type ClaimRevision = number;

// Shape only. T-08 checks calendar validity, padding and ranges at runtime.
export type DateKey = `${number}-${number}-${number}`;
export type TimeKey = `${number}:${number}`;
export type Instant = number;

export interface ReminderTime {
  readonly at: TimeKey;
}

export interface ActiveMinute extends ReminderTime {
  readonly eligibleFrom: Instant;
}

interface ShiftFields {
  readonly name: string;
  readonly label: string;
  readonly color: "slate" | "blue" | "orange" | "green" | "purple";
  readonly times: readonly ReminderTime[];
}

export type ShiftDefinition = ShiftFields & (
  | { readonly kind: "day"; readonly id: "day" }
  | { readonly kind: "late"; readonly id: "late" }
  | { readonly kind: "rest"; readonly id: "rest"; readonly times: readonly [] }
  | { readonly kind: "custom"; readonly id: string }
);

export type Shift = ShiftDefinition & {
  readonly version: ShiftVersion;
  readonly effectiveAt: Instant;
  readonly order: number;
} & (
  | { readonly archived: false }
  | { readonly archived: true; readonly kind: "custom" }
);

export interface Schedule {
  readonly date: DateKey;
  readonly shiftId: string;
  readonly updatedAt: Instant;
  readonly minutes: readonly ActiveMinute[];
}

export type Settings = {
  readonly zone: "Asia/Shanghai";
  readonly missingAt: "20:00";
  readonly checkinMode: "system" | "popup";
  readonly popupSound: boolean;
} & (
  | { readonly checkinEnabled: true; readonly checkinFrom: Instant }
  | { readonly checkinEnabled: false; readonly checkinFrom: null }
) & (
  | { readonly missingEnabled: true; readonly missingFrom: Instant }
  | { readonly missingEnabled: false; readonly missingFrom: null }
);

export interface Plan {
  readonly datasetId: string;
  readonly revision: Revision;
  readonly today: DateKey;
  readonly settings: Settings;
  readonly days: readonly Pick<Schedule, "date" | "minutes">[];
}

export type EditIntent =
  | (ShiftFields & { readonly type: "createShift" | "replaceShift"; readonly id: string })
  | { readonly type: "deleteShift"; readonly id: string }
  | { readonly type: "cycleDate" | "clearDate"; readonly date: DateKey }
  | { readonly type: "assignDate"; readonly date: DateKey; readonly shiftId: string };

export interface RosterChange {
  readonly date: DateKey;
  readonly added: readonly TimeKey[];
  readonly retained: readonly TimeKey[];
  readonly removed: readonly TimeKey[];
}

export interface RosterResult {
  readonly shifts: readonly Shift[];
  readonly schedules: readonly Schedule[];
  readonly changes: readonly RosterChange[];
}

export interface TransferFile {
  readonly format: "checkin-reminder";
  readonly formatVersion: FormatVersion;
  readonly zone: Settings["zone"];
  readonly shifts: readonly ShiftDefinition[];
  readonly schedules: readonly Pick<Schedule, "date" | "shiftId">[];
}

export interface ImportPreview {
  readonly datasetId: string;
  readonly revision: Revision;
  readonly today: DateKey;
  readonly writeDates: readonly DateKey[];
  readonly skipped: readonly {
    readonly date: DateKey;
    readonly reason: "PAST" | "REST" | "OCCUPIED" | "SHIFT_CONFLICT";
  }[];
}
