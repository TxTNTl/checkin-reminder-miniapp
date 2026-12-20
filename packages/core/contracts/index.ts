import type { Instant, Revision, Schedule, SchemaVersion, Settings, Shift } from "./model.js";
import type { NotificationRecord } from "./reminders.js";

export type * from "./model.js";
export type * from "./reminders.js";
export type * from "./messages.js";

export interface LocalSnapshot {
  readonly schemaVersion: SchemaVersion;
  readonly datasetId: string;
  readonly revision: Revision;
  readonly shifts: readonly Shift[];
  readonly schedules: readonly Schedule[];
  readonly settings: Settings;
  readonly records: readonly NotificationRecord[];
  readonly recoveryAt?: Instant;
}
