import { projectPlan, recheck } from "../../../packages/core/index.js";
import type { Candidate, LocalSnapshot, NotificationRecord, WindowBinding } from "../../../packages/core/index.js";
import { clockBehind } from "../store/snapshot.js";
import { openRows } from "./protocol.js";
import type { Identity, Permission, Preview } from "./protocol.js";
import { closeRows } from "./receipts.js";
import { Fault, limit, Queue } from "./queue.js";

export type Claim = Extract<NotificationRecord, { state: "claimed" }>;
export type Outcome = "accepted" | "failed" | "unknown" | (WindowBinding & { action: "created" | "merged" });
export interface Platform {
  permission(): Promise<Permission>;
  inspect(id: Identity): Promise<"present" | "absent" | "reused">;
  prepareWindow(): Promise<boolean>;
  popup(id: string, existing?: WindowBinding): Promise<Outcome>;
  notify(datasetId: string, row: Claim): Promise<Outcome>;
  refresh(): void;
  preview(options: Preview): Promise<string>;
  locate(day: string, kind: NotificationRecord["kind"]): Promise<void>;
}

export interface Owner {
  datasetId: string;
  epoch: number;
  candidate: Candidate;
  channel: "system" | "popup";
}

export function insert(c: Candidate, s: LocalSnapshot, updatedAt: number): NotificationRecord {
  if (c.kind === "missing") {
    if (c.missingCount === 0) return { ...c, updatedAt, state: "skipped", reason: "NO_GAP" };
    return { ...c, updatedAt, state: "claimed", channel: "system" };
  }
  return { ...c, updatedAt, state: "claimed", channel: s.settings.checkinMode };
}

function replace(q: Queue, s: LocalSnapshot, row: NotificationRecord) {
  return q.write(s, (current, updatedAt) => ({
    records: current.records.map(r => r.key === row.key ? { ...row, updatedAt } : r),
  }));
}

function outcome(row: Claim, calledAt: number, result: Outcome, sound: boolean): NotificationRecord {
  if (result === "unknown") return { ...row, calledAt, state: "unknown", reason: "RESULT_UNKNOWN" };
  if (result === "failed") return { ...row, calledAt, state: "failed", reason: "REJECTED" };
  if (row.channel === "system" && result === "accepted") return { ...row, calledAt, state: "accepted" };
  if (row.channel === "popup" && typeof result === "object")
    return { ...row, calledAt, state: "accepted", popup: {
      sessionId: result.sessionId, windowId: result.windowId, action: result.action,
      sound: sound ? "waiting" : "off", dismissal: "open",
    } };
  throw new Fault({ code: "INVALID_STATE" });
}

export class Delivery {
  private creating = false;
  lateWarning: string | null = null;
  constructor(private q: Queue, private api: Platform, private now: () => number, private timeout: number) {}

  async reconcile(s: LocalSnapshot, removed?: number) {
    const first = openRows(s)[0]?.popup;
    if (!first || (removed !== undefined && removed !== first.windowId)) return [];
    const id = { datasetId: s.datasetId, sessionId: first.sessionId, windowId: first.windowId };
    const status = await limit(this.api.inspect(id), this.timeout);
    if (status === "present" || (removed !== undefined && status === "reused")) return [];
    return closeRows(this.q, s, id, removed === first.windowId && status === "absent");
  }

  async deliver(owner: Owner) {
    const popup = owner.channel === "popup";
    const permission = popup ? "unknown" : await limit(this.api.permission(), this.timeout).catch(() => "unknown" as const);
    const ready = !popup || (!this.creating
      && await limit(this.api.prepareWindow(), this.timeout).catch(() => false));
    return this.q.run(async () => {
      let s = await this.q.read();
      let valid = ready;
      if (popup && ready) {
        try {
          if ((await this.reconcile(s)).length) s = await this.q.read();
        } catch (e) {
          if (e instanceof Fault) throw e;
          valid = false;
        }
      }
      if (owner.epoch !== this.q.epoch || s.datasetId !== owner.datasetId) return;
      const original = owner.candidate;
      // A changed gap summary needs one commit and a fresh check before calling.
      for (let pass = 0; pass < 2; pass++) {
        const row = s.records.find(r => r.key === original.key);
        if (row?.state !== "claimed" || row.revision !== original.revision || row.channel !== owner.channel) return;
        const keys = s.records.filter(r => r.key !== row.key).map(r => r.key);
        const existing = openRows(s)[0]?.popup;
        const calledAt = this.now();
        if (clockBehind(s, calledAt)) throw new Fault({ code: "CLOCK_ERROR" });
        const plan = projectPlan(s, calledAt);
        if ("code" in plan) throw new Fault(plan);
        const current = recheck(original, plan, keys, calledAt);
        if ("code" in current) throw new Fault(current);
        if ("reason" in current) {
          const { reason } = current;
          if (reason === "DAY_ENDED") await replace(this.q, s, { ...row, state: "expired", reason });
          else if (reason === "TOO_LATE" && row.kind === "checkin")
            await replace(this.q, s, { ...row, state: "expired", reason });
          else if (reason === "REMOVED" && row.kind === "checkin")
            await replace(this.q, s, { ...row, state: "skipped", reason });
          else if (reason === "DISABLED" || reason === "NOT_EFFECTIVE")
            await replace(this.q, s, { ...row, state: "skipped", reason });
          else throw new Fault({ code: "INVALID_STATE" });
          return;
        }
        if (current.kind === "missing" && current.missingCount === 0) {
          await replace(this.q, s, { ...current, revision: row.revision, updatedAt: calledAt,
            channel: "system", state: "skipped", reason: "FILLED" });
          return;
        }
        if (current.kind === "missing" && (current.targetDate !== row.targetDate || current.missingCount !== row.missingCount)) {
          s = (await replace(this.q, s, { ...current, revision: row.revision, updatedAt: calledAt,
            channel: "system", state: "claimed" })).snapshot;
          continue;
        }
        if (row.channel === "system" && permission !== "granted") {
          await replace(this.q, s, { ...row, state: "failed",
            reason: permission === "denied" ? "NO_GRANT" : "PERMISSION_UNKNOWN" });
          return;
        }
        if (row.channel === "popup" && !valid) {
          await replace(this.q, s, { ...row, state: "failed", reason: "WINDOW_INVALID" });
          return;
        }
        // No await between sampling, validating and issuing the only platform request.
        if (!popup) {
          const pending = this.api.notify(s.datasetId, row);
          // System callbacks need no window lock. Yield the writer immediately.
          return { completion: this.systemResult(s.datasetId, row, calledAt, pending) };
        }
        const pending = this.api.popup(s.datasetId, existing);
        const result = await limit(pending, this.timeout).catch(() => "unknown" as const);
        if (!existing && result === "unknown") {
          // Only an outstanding creation fences the next new window. A late page
          // cannot read any open keys without its own committed binding.
          this.creating = true;
          const settled = () => { this.creating = false; };
          void pending.then(settled, settled);
        }
        const next = outcome(row, calledAt, result, s.settings.popupSound);
        if (result === "unknown") {
          const datasetId = s.datasetId;
          const sound = s.settings.popupSound;
          void pending.then(late => this.late(datasetId, row, calledAt, late, sound))
            .catch(() => { this.lateWarning = "RESULT_UNKNOWN"; });
        }
        await replace(this.q, s, next);
        if (next.popup) this.api.refresh();
        return;
      }
      throw new Fault({ code: "INVALID_STATE" });
    });
  }

  private async systemResult(datasetId: string, row: Claim, at: number, pending: Promise<Outcome>) {
    const result = await limit(pending, this.timeout).catch(() => "unknown" as const);
    await this.q.run(async () => {
      const latest = await this.q.read();
      const current = latest.records.find(r => r.key === row.key);
      if (latest.datasetId !== datasetId || current?.state !== "claimed" || current.channel !== "system"
        || current.revision !== row.revision || current.targetDate !== row.targetDate
        || current.missingCount !== row.missingCount) return;
      await replace(this.q, latest, outcome(current, at, result, false));
    });
    if (result === "unknown") {
      void pending.then(late => this.late(datasetId, row, at, late, false))
        .catch(() => { this.lateWarning = "RESULT_UNKNOWN"; });
    }
  }

  private async late(datasetId: string, row: Claim, at: number, result: Outcome, sound: boolean) {
    if (result === "unknown") return;
    await this.q.run(async () => {
      const s = await this.q.read();
      const current = s.records.find(r => r.key === row.key);
      if (s.datasetId !== datasetId || current?.state !== "unknown" || current.calledAt !== at
        || current.revision !== row.revision || current.channel !== row.channel) return;
      if (typeof result === "object") {
        const open = openRows(s);
        if (result.action === "created" || !open.some(r => r.popup.sessionId === result.sessionId
          && r.popup.windowId === result.windowId)) return; // Never revive a timed-out creation.
        if (await limit(this.api.inspect({ datasetId, ...result }), this.timeout) !== "present") return;
      }
      const next = outcome(row, at, result, sound);
      await replace(this.q, s, next);
      if (next.popup) this.api.refresh();
    });
  }
}
