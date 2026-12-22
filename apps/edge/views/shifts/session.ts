import type { DateKey, EditIntent, ErrorCode } from "../../../../packages/core/contracts/index.js";
import type { RosterError } from "../../../../packages/core/calendar/roster/index.js";
import type { CalendarState } from "../calendar/index.js";

export interface ShiftView extends CalendarState {
  readonly datasetId: string;
  readonly revision: number;
}

export type ShiftIntent = Extract<EditIntent, { id: string }>;
type InUse = Extract<RosterError, { code: "IN_USE" }>;
export type ShiftFailure = InUse | { readonly code: Exclude<ErrorCode, "IN_USE"> };
export type ShiftReply = ShiftFailure | {
  readonly status: "APPLIED" | "UNCHANGED";
  readonly view: ShiftView;
};

export interface ShiftAdapter {
  newId(): string;
  back(date?: DateKey): void;
  save(request: {
    readonly datasetId: string;
    readonly baseRevision: number;
    readonly intent: ShiftIntent;
  }): Promise<ShiftReply>;
  // Resolve only after stable, validated recovery. Reject while still uncertain.
  reload(): Promise<ShiftView>;
}

// Keep the view and its edit base together, including during a late reply.
// T-24 builds resolve() locally. No functions cross the message boundary.
export class ShiftSession {
  constructor(public view: ShiftView, readonly adapter: ShiftAdapter) {}

  accept(next: ShiftView) {
    if (next.datasetId !== this.view.datasetId || !Number.isSafeInteger(next.revision)
      || next.revision < this.view.revision || typeof next.resolve !== "function") return false;
    this.view = next;
    return true;
  }

  async submit(intent: ShiftIntent): Promise<ShiftReply> {
    const { datasetId, revision: baseRevision } = this.view;
    try {
      const reply = await this.adapter.save({ datasetId, baseRevision, intent });
      if ("code" in reply) return reply;
      const { status, view } = reply;
      if ((status === "APPLIED" && view.revision > baseRevision ||
           status === "UNCHANGED" && view.revision === baseRevision) && this.accept(view)) return reply;
    } catch {
      // A disconnected message port is not proof that the write failed.
    }
    return { code: "WRITE_UNKNOWN" };
  }

  async recheck() {
    try {
      return this.accept(await this.adapter.reload());
    } catch {
      return false;
    }
  }
}
