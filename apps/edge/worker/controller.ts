import { beijingDay, editRoster } from "../../../packages/core/index.js";
import type { LocalSnapshot, RosterChange } from "../../../packages/core/index.js";
import { fields, object } from "../store/fields.js";
import { Alarm } from "./alarm.js";
import type { AlarmPort } from "./alarm.js";
import { Delivery, insert } from "./delivery.js";
import type { Owner, Platform } from "./delivery.js";
import { alertRequest, alertView, edit, openRows, preview, reminders, settings, view } from "./protocol.js";
import type { Edit, Source } from "./protocol.js";
import { Fault, failure, limit, Queue } from "./queue.js";
import { receive } from "./receipts.js";

export function notificationId(datasetId: string, key: string) {
  return "business/" + encodeURIComponent(datasetId) + "/" + key;
}

export class Controller {
  private readonly alarm: Alarm;
  private readonly delivery: Delivery;
  private running: Promise<void> | undefined;
  private again = false;
  warning: string | null = null;

  constructor(private q: Queue, private api: Platform, port: AlarmPort, private now = Date.now,
    private timeout = 2500) {
    this.alarm = new Alarm(q, port, now, timeout);
    this.delivery = new Delivery(q, api, now, timeout);
  }

  async installed(reason: string) {
    if (reason === "install") {
      try { await this.q.run(() => this.q.install()); }
      catch (e) {
        const { code } = failure(e);
        if (code !== "CONFLICT") { this.warning = code; return; }
      }
    }
    await this.wake();
  }

  wake(loadOnly = false): Promise<void> {
    this.again = true;
    return this.running ??= this.drain(loadOnly).finally(() => {
      this.running = undefined;
      if (this.again) void this.wake();
    });
  }

  private async drain(loadOnly: boolean) {
    while (this.again) {
      this.again = false;
      try {
        this.warning = null;
        await this.q.run(async () => {
          const s = await this.q.read();
          await this.alarm.sync(s);
          // A cold onRemoved event still needs to classify the original per-key evidence.
          if (loadOnly) { loadOnly = false; return; }
          try { await this.delivery.reconcile(s); }
          catch (error) {
            if (error instanceof Fault) throw error;
            this.warning = "WINDOW_INVALID";
          }
        });
        const results: Promise<void>[] = [];
        const tried = new Set<string>();
        let failed = false;
        while (true) {
          const owner = await this.q.run(async (): Promise<Owner | "continue" | null> => {
            const s = await this.q.read();
            const plan = reminders(s, this.now());
            if ("code" in plan) throw new Fault(plan);
            const c = plan.due.find(item => !tried.has(item.key));
            if (!c) {
              await this.alarm.finish(s, failed);
              // A platform read can straddle the minute currently being scheduled.
              const after = reminders(s, this.now());
              if ("code" in after) throw new Fault(after);
              return after.due.some(item => !tried.has(item.key)) ? "continue" : null;
            }
            tried.add(c.key);
            try {
              const result = await this.q.write(s, (current, at) => {
                const latest = reminders(current, at);
                if ("code" in latest) return { code: "INVALID_STATE" };
                const item = latest.due.find(r => r.key === c.key);
                return item ? { records: [...current.records, insert(item, current, at)] } : {};
              });
              const row = result.snapshot.records.find(r => r.key === c.key);
              if (result.code !== "COMMITTED" || row?.state !== "claimed") return "continue";
              return { datasetId: s.datasetId, epoch: this.q.epoch, candidate: c, channel: row.channel };
            } catch (e) {
              const { code } = failure(e);
              if (code !== "WRITE_FAILED" && code !== "CONFLICT") throw e;
              failed = true;
              this.warning = code;
              return "continue";
            }
          });
          if (!owner) break;
          if (owner === "continue") continue;
          try {
            const launched = await this.delivery.deliver(owner);
            if (launched) results.push(launched.completion.catch(e => { this.warning = failure(e).code; }));
          }
          catch (e) {
            const { code } = failure(e);
            if (code !== "WRITE_FAILED" && code !== "CONFLICT") throw e;
            this.warning = code;
          }
        }
        await Promise.all(results);
      } catch (e) {
        this.warning = failure(e).code;
        if (this.warning === "WRITE_UNKNOWN") {
          // Stable verification only. Never infer a successful claim from this read.
          try { await this.q.run(() => this.q.read()); }
          catch (readError) { this.warning = failure(readError).code; }
        }
      }
    }
  }

  private project(s: LocalSnapshot) {
    return view(s, this.now(), this.alarm.failed ? "ALARM_FAILED" : this.warning ?? this.delivery.lateWarning);
  }

  private async save(s: LocalSnapshot, m: Edit) {
    if (m.datasetId !== s.datasetId) return { code: "STALE" };
    if (m.baseRevision !== s.revision) return { code: "CONFLICT" };
    let changes: readonly RosterChange[] = [];
    const result = await this.q.write(s, (current, at) => {
      if (m.type === "editSettings") return { settings: settings(current.settings, m.patch, at) };
      const intent = m.intent.type === "createShift" ? { ...m.intent, id: crypto.randomUUID() } : m.intent;
      const roster = editRoster(current, intent, at);
      if ("code" in roster) return roster;
      changes = roster.changes;
      return { shifts: roster.shifts, schedules: roster.schedules };
    });
    const { snapshot } = result;
    if (result.code === "COMMITTED") void this.wake();
    return { code: result.code === "COMMITTED" ? "APPLIED" : "UNCHANGED",
      datasetId: snapshot.datasetId, revision: snapshot.revision, view: this.project(snapshot),
      mayStillReceive: s.records.some(r => r.day === beijingDay(this.now())
        && (r.calledAt !== undefined || r.state === "claimed")),
      ...(m.type === "editRoster" ? { changes } : { settings: snapshot.settings }) };
  }

  async request(message: unknown, identify: () => Promise<Source>) {
    const verify = object(message) && message.type === "verifyConfirm";
    try {
      return await this.q.run(async () => {
        const source = await limit(identify(), this.timeout);
        if (!source) return { code: "UNTRUSTED" };
        if (source === "app") {
          if (preview(message)) {
            const s = await this.q.read();
            if (message.mode === "popup" && openRows(s).length) return { code: "BUSY" };
            return { code: await limit(this.api.preview(message), this.timeout).catch(() => "RESULT_UNKNOWN") };
          }
          if (fields(message, ["op"]) && message.op === "permission")
            return { code: "READY", permission: await limit(this.api.permission(), this.timeout).catch(() => "unknown") };
          if (fields(message, ["op"]) && message.op === "view") {
            const s = await this.q.read();
            void this.wake();
            return { code: "READY", view: this.project(s) };
          }
          if (alertRequest(message)) return { code: "UNTRUSTED" };
          if (!edit(message)) return { code: "INVALID_MESSAGE" };
          return this.save(await this.q.read(), message);
        }
        if (fields(message, ["op"]) && message.op === "list") return alertView(await this.q.read(), source);
        if (edit(message) || preview(message)) return { code: "UNTRUSTED" };
        if (!alertRequest(message)) return { code: "INVALID_MESSAGE" };
        if (source.datasetId !== message.datasetId || source.sessionId !== message.sessionId
          || source.windowId !== message.windowId) return { code: "STALE" };
        return receive(this.q, await this.q.read(), message);
      });
    } catch (e) {
      const result = failure(e);
      if (result.code === "WRITE_UNKNOWN") {
        this.warning = result.code;
        if (!verify) void this.q.run(() => this.q.read()).catch(err => { this.warning = failure(err).code; });
      }
      return verify ? { code: "UNKNOWN" } : result;
    }
  }

  async removed(windowId: number) {
    try {
      return await this.q.run(async () => this.delivery.reconcile(await this.q.read(), windowId));
    } catch (e) { this.warning = failure(e).code; return []; }
  }

  async clicked(id: string) {
    if (!id.startsWith("business/")) return;
    try {
      await this.q.run(async () => {
        const s = await this.q.read();
        const row = s.records.find(r => r.channel === "system" && notificationId(s.datasetId, r.key) === id);
        if (!row) return;
        const day = row.kind === "checkin" ? row.day : row.targetDate ?? beijingDay(this.now());
        if (typeof day === "string") await limit(this.api.locate(day, row.kind), this.timeout);
      });
      await this.wake();
    } catch (e) { this.warning = e instanceof Fault ? e.result.code : "ROUTE_FAILED"; }
  }
}
