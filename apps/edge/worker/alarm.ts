import type { LocalSnapshot } from "../../../packages/core/index.js";
import { reminders } from "./protocol.js";
import { Fault, limit, Queue } from "./queue.js";

export interface AlarmPort {
  get(): Promise<number | null>;
  replace(when: number | null): Promise<unknown>;
}

export class Alarm {
  failed = false;
  private guard: ReturnType<typeof setTimeout> | undefined;
  constructor(private q: Queue, private port: AlarmPort, private now: () => number, private timeout: number) {}

  // Always recompute from the stable store, including after an obsolete API result.
  private audit() {
    void this.q.run(async () => this.sync(await this.q.read(), false, true))
      .catch(() => { this.failed = true; });
  }

  async sync(s: LocalSnapshot, reserve = false, audit = false): Promise<boolean> {
    try {
      const existing = await limit(this.port.get(), this.timeout);
      const now = this.now();
      const plan = reminders(s, now);
      if ("code" in plan) throw new Fault(plan);
      // A verification timer has no dispatch rights. Leave a due alarm for its listener.
      if (audit && plan.due.length && existing !== null && existing <= now) return true;
      let target = plan.nextAt;
      if (reserve && s.recoveryAt !== undefined) {
        if (existing !== null && existing > now && existing <= s.recoveryAt
          && (target === null || existing <= target)) return true;
        if (target === null || s.recoveryAt < target) target = s.recoveryAt;
      } else if (s.recoveryAt === existing && existing !== null && existing > now && plan.due.length
        && (target === null || existing < target)) target = existing;
      if (existing !== target) {
        const pending = this.port.replace(target);
        try {
          await limit(pending, this.timeout);
        } catch {
          // A dropped response may still have changed the single named alarm.
          if (!audit) {
            const repair = () => this.audit();
            void pending.then(repair, repair);
            this.audit();
          }
          this.failed = true;
          return false;
        }
        if (await limit(this.port.get(), this.timeout) !== target) {
          this.failed = true;
          if (!audit) this.audit();
          return false;
        }
        // One bounded second observation, never a recurring timer. It covers a
        // lost response landing shortly after another generation's readback.
        if (!audit && target !== null) {
          clearTimeout(this.guard);
          this.guard = setTimeout(() => this.audit(), this.timeout);
        }
      }
      this.failed = false;
      return true;
    } catch {
      this.failed = true;
      return false;
    }
  }

  async finish(s: LocalSnapshot, failed: boolean) {
    const now = this.now();
    const plan = reminders(s, now);
    if ("code" in plan) throw new Fault(plan);
    if (!await this.sync(s)) return;
    if (!plan.due.length && s.recoveryAt !== undefined) {
      await this.q.write(s, () => ({ recoveryAt: null }));
    } else if (failed && plan.due.length && s.recoveryAt === undefined) {
      const recoveryAt = now + 60_000;
      if (plan.nextAt !== null && plan.nextAt <= recoveryAt) return;
      const saved = await this.q.write(s, () => ({ recoveryAt }));
      if (saved.code === "COMMITTED") {
        const latest = await this.q.read();
        if (latest.datasetId === s.datasetId && latest.recoveryAt === recoveryAt)
          await this.sync(latest, true);
      }
    }
  }
}
