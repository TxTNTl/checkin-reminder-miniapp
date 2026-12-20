import type { ClaimRevision, DateKey, Instant, Revision, TimeKey } from "./model.js";

export type CheckinKey = `checkin/${DateKey}/${TimeKey}`;
export type MissingKey = `missing/${DateKey}`;
export type EventKey = CheckinKey | MissingKey;

interface Checkin {
  readonly kind: "checkin";
  readonly key: CheckinKey;
  readonly minute: TimeKey;
  readonly missingCount?: never;
  readonly targetDate?: never;
}

interface Missing {
  readonly kind: "missing";
  readonly key: MissingKey;
  readonly minute?: never;
}

type Gap = Missing & { readonly missingCount: 1 | 2 | 3 | 4 | 5; readonly targetDate: DateKey };
type NoGap = Missing & { readonly missingCount: 0; readonly targetDate?: never };

interface EventTime {
  readonly day: DateKey;
  readonly dueAt: Instant;
}

export type Candidate = EventTime & { readonly revision: Revision } & (Checkin | Gap | NoGap);

export type ExclusionReason = "PROCESSED" | "NOT_EFFECTIVE" | "TOO_LATE";
export type RecheckReason = ExclusionReason | "DAY_ENDED" | "EARLY" | "DISABLED" | "REMOVED";

export interface ReminderResult {
  readonly due: readonly Candidate[];
  readonly excluded: readonly { readonly key: EventKey; readonly reason: ExclusionReason }[];
  readonly nextAt: Instant | null;
  readonly nextCheckinAt: Instant | null;
}

export interface WindowBinding {
  readonly sessionId: string;
  readonly windowId: number;
}

export type PopupRecord = WindowBinding & {
  readonly action: "created" | "merged";
} & (
  | {
      readonly renderedAt?: never;
      readonly sound: "off" | "waiting";
      readonly dismissal: "open" | "confirmed" | "unverified";
    }
  | {
      readonly renderedAt: Instant;
      readonly sound: "off" | "attempted" | "played" | "blocked";
      readonly dismissal: "open" | "confirmed" | "native" | "unverified";
    }
);

type BeforeCall = { readonly calledAt?: never; readonly popup?: never };
type System = { readonly channel: "system" };
type Popup = { readonly channel: "popup" };

// Intersecting with Routed prevents any missing check from taking the popup channel.
type Routed = (Checkin & (System | Popup)) | (Gap & System);

type Execution =
  | (BeforeCall & { readonly state: "claimed"; readonly reason?: never })
  | (System & {
      readonly state: "accepted";
      readonly calledAt: Instant;
      readonly popup?: never;
      readonly reason?: never;
    })
  | (Popup & {
      readonly state: "accepted";
      readonly calledAt: Instant;
      readonly popup: PopupRecord;
      readonly reason?: never;
    })
  | (BeforeCall & { readonly state: "failed" } & (
      | (System & { readonly reason: "NO_GRANT" | "PERMISSION_UNKNOWN" })
      | (Popup & { readonly reason: "WINDOW_INVALID" })
    ))
  | { readonly state: "failed"; readonly reason: "REJECTED"; readonly calledAt: Instant; readonly popup?: never }
  | { readonly state: "unknown"; readonly reason: "RESULT_UNKNOWN"; readonly calledAt?: Instant; readonly popup?: never }
  | (BeforeCall & { readonly state: "skipped" } & (
      | { readonly reason: "DISABLED" | "NOT_EFFECTIVE" }
      | { readonly kind: "checkin"; readonly reason: "REMOVED" }
    ))
  | (BeforeCall & { readonly state: "expired" } & (
      | { readonly reason: "DAY_ENDED" }
      | { readonly kind: "checkin"; readonly reason: "TOO_LATE" }
    ));

type QuietCheck = NoGap & BeforeCall & { readonly state: "skipped" } & (
  | { readonly reason: "NO_GAP"; readonly channel?: never }
  | (System & { readonly reason: "FILLED" })
);

export type NotificationRecord = EventTime & {
  readonly revision: ClaimRevision;
  readonly updatedAt: Instant;
} & ((Routed & Execution) | QuietCheck);
