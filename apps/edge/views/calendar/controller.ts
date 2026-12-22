import type {
  ContractError, DateKey, EditIntent, Instant, Revision, Schedule, Shift,
} from "../../../../packages/core/contracts/index.js";
import { addDays, beijingDay, nextFiveDays, toInstant } from "../../../../packages/core/calendar/date/index.js";
import { resolveShift } from "../../../../packages/core/calendar/roster/index.js";
import { button, el } from "./dom.js";
import { Calendar, type CalendarState } from "./index.js";

// Local T-24 adapter inputs. The Worker validates the roster and computes
// nextCheckinAt at asOf. No reminder records or functions cross this boundary.
export interface CalendarView {
  readonly datasetId: string;
  readonly revision: Revision;
  readonly asOf: Instant;
  readonly shifts: readonly Shift[];
  readonly schedules: readonly Schedule[];
  readonly nextCheckinAt: Instant | null;
}

type Cycle = EditIntent & { readonly type: "cycleDate" };
export interface CalendarPort {
  readStable(): Promise<CalendarView | ContractError>;
  submit(edit: { readonly datasetId: string; readonly baseRevision: Revision; readonly intent: Cycle }):
    Promise<{ readonly status: "APPLIED" | "UNCHANGED"; readonly view: CalendarView } | ContractError>;
  openShifts(): void;
  openSettings?(): void;
}

function project(view: CalendarView): CalendarState {
  const today = beijingDay(view.asOf);
  const next = view.nextCheckinAt;
  if (typeof today !== "string" || typeof view.datasetId !== "string" || !view.datasetId.trim()
    || !Number.isSafeInteger(view.revision) || view.revision < 0
    || (next !== null && (typeof beijingDay(next) !== "string" || next <= view.asOf))) {
    throw Error("INVALID_PLAN");
  }
  const days = nextFiveDays(today);
  if ("code" in days) throw Error(days.code);
  const assigned = new Set(view.schedules.map(row => row.date));
  const latest = new Map(view.shifts.map(s => [s.id, s]));
  const shifts = [...latest.values()].filter(s => !s.archived);
  if (shifts.slice(0, 3).map(s => s.kind).join() !== "day,late,rest") throw Error("INVALID_SHIFT");
  return {
    today, shifts, schedules: view.schedules, next, gaps: days.filter(d => !assigned.has(d)),
    resolve(date) {
      const shift = resolveShift(view, date, view.asOf);
      if (shift && "code" in shift) throw Error(shift.code);
      return shift;
    },
  };
}

const unknown = "保存结果未明，编辑和提醒已暂停，可能错过提醒。待核实的改动不会自动重试。";
const unavailable = "排班暂不可用，提醒已暂停核验。";
const stale = "无法核实最新排班，当前仅供查看。";

async function bounded<T>(request: () => Promise<T>): Promise<T> {
  let timer: number | undefined;
  try {
    return await Promise.race([request(), new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(Error("TIMEOUT")), 15_000);
    })]);
  } finally {
    window.clearTimeout(timer);
  }
}

export class CalendarController {
  private calendar?: Calendar;
  private base?: CalendarView;
  private state?: CalendarState;
  private readonly queue: DateKey[] = [];
  private readonly pending = new Map<DateKey, Shift | null>();
  private locked = true;
  private writing = false;
  private disposed = false;
  private generation = 0;
  private timer: number | undefined;
  private refreshDue = false;
  private warning = "";

  constructor(private readonly root: HTMLElement, private readonly port: CalendarPort,
    private readonly now: () => Instant = Date.now) {}

  async mount(back = false) {
    if (this.disposed) throw Error("Calendar disposed");
    document.addEventListener("visibilitychange", this.visibility);
    window.addEventListener("pageshow", this.visibility);
    if (this.calendar) this.calendar.mount(this.root, back);
    else this.root.replaceChildren(el("p", "", "正在读取排班…"));
    await this.refresh();
  }

  dispose() {
    this.disposed = true;
    ++this.generation;
    window.clearTimeout(this.timer);
    document.removeEventListener("visibilitychange", this.visibility);
    window.removeEventListener("pageshow", this.visibility);
  }

  locate(kind: "missing" | "checkin", target: unknown) {
    this.calendar?.locate(kind, target);
  }

  private readonly visibility = () => {
    window.clearTimeout(this.timer);
    if (!document.hidden && !this.locked && this.root.querySelector(".calendar")) {
      void this.refresh();
    }
  };

  private schedule() {
    window.clearTimeout(this.timer);
    if (!this.state || this.locked || document.hidden || this.disposed || !this.root.querySelector(".calendar")) return;
    const tomorrow = addDays(this.state.today, 1);
    if (typeof tomorrow !== "string") return;
    const midnight = toInstant(tomorrow, "00:00");
    if (typeof midnight !== "number") return;
    const delay = Math.min(midnight, this.state.next ?? midnight) - this.now();
    // A commit response may cross midnight. refresh rejects stale projections.
    this.timer = window.setTimeout(() => void this.refresh(), Math.max(1, delay));
  }

  private paint(status = "", recheck = false) {
    const retry = () => void this.refresh("已重新读取，请核对排班。");
    if (this.state && this.calendar) {
      this.calendar.update(this.state, {
        status, warning: this.warning, locked: this.locked, pending: this.pending,
        ...(recheck ? { recheck: retry } : {}),
      });
    } else if (this.warning) {
      const alert = el("div", "calendar-warning", this.warning);
      alert.setAttribute("role", "alert");
      if (recheck) alert.append(button("重新检查", "recheck", retry));
      this.root.replaceChildren(alert);
    }
  }

  private block(message: string) {
    this.locked = true;
    window.clearTimeout(this.timer);
    this.queue.length = 0;
    this.refreshDue = false;
    this.warning = message;
    this.paint("只读", true);
  }

  private accept(view: CalendarView) {
    if (this.base && (this.base.datasetId !== view.datasetId || view.revision < this.base.revision)) {
      throw Error("STALE");
    }
    const state = project(view);
    this.base = view;
    this.state = state;
    if (!this.calendar) {
      this.calendar = new Calendar(state, date => this.cycle(date),
        () => this.port.openShifts(), this.port.openSettings && (() => this.port.openSettings?.()));
      this.calendar.mount(this.root);
    }
  }

  // Only stable, validated reads can end isolation. Ignore reads overtaken
  // by another read or by the first click of a new batch.
  async refresh(notice = "") {
    if (this.disposed) return;
    if (this.writing) {
      this.refreshDue = true;
      return;
    }
    const generation = ++this.generation;
    window.clearTimeout(this.timer);
    if (this.locked) this.paint("核验中");
    try {
      const result = await bounded(() => this.port.readStable());
      if (generation !== this.generation) return;
      if ("code" in result) {
        this.block(result.code === "WRITE_UNKNOWN" ? unknown : unavailable);
        return;
      }
      const now = this.now();
      if (beijingDay(result.asOf) !== beijingDay(now) ||
        (result.nextCheckinAt !== null && result.nextCheckinAt <= now)) {
        this.block(stale);
        return;
      }
      this.accept(result);
      this.pending.clear();
      this.locked = false;
      this.warning = notice;
      this.paint();
      this.schedule();
    } catch {
      if (generation === this.generation) this.block(this.pending.size ? unknown : stale);
    }
  }

  private cycle(date: DateKey) {
    if (this.disposed || this.locked || !this.state || date < this.state.today) return;
    if (beijingDay(this.now()) !== this.state.today) {
      void this.refresh("北京日期已变化，请核对后重新点按。");
      return;
    }
    this.warning = "";
    this.queue.push(date);
    this.preview(date);
    this.paint("待保存");
    if (!this.writing) void this.drain();
  }

  // Project labels only. The confirmed plan and five-day summary stay intact.
  private preview(date: DateKey) {
    const state = this.state!;
    const old = this.pending.has(date) ? this.pending.get(date) : state.resolve(date);
    const index = state.shifts.findIndex(s => s.id === old?.id);
    this.pending.set(date, state.shifts[index + 1] ?? null);
  }

  private async drain() {
    ++this.generation;
    this.writing = true;
    try {
      while (this.queue.length && !this.disposed) {
        const date = this.queue[0]!;
        const { datasetId, revision: baseRevision } = this.base!;
        if (date < this.state!.today || beijingDay(this.now()) !== this.state!.today) {
          this.rollback("日期已变化，未提交的修改已取消。");
          break;
        }
        const reply = await bounded(() => this.port.submit({
          datasetId, baseRevision, intent: { type: "cycleDate", date },
        }));
        if (this.disposed) return;
        if ("code" in reply) {
          if (reply.code === "WRITE_UNKNOWN") this.block(unknown);
          else if (reply.code === "CONFLICT") this.rollback("排班版本已变化，未提交的修改已取消。");
          else if (reply.code === "WRITE_FAILED") this.rollback("保存失败，仍使用原计划。请重新点按。");
          else if (reply.code === "READ_ONLY_DATE") this.rollback("过去日期只读，未提交的修改已取消。");
          else {
            this.pending.clear();
            this.block(unavailable);
          }
          break;
        }
        if ((reply.status !== "APPLIED" && reply.status !== "UNCHANGED")
          || (reply.status === "APPLIED" && reply.view.revision <= baseRevision)) {
          this.block(unknown);
          break;
        }
        this.accept(reply.view);
        this.queue.shift();
        this.pending.clear();
        for (const queued of this.queue) this.preview(queued);
        this.paint(this.queue.length ? "待保存" : reply.status === "APPLIED" ? "已保存" : "无变化");
      }
    } catch {
      if (!this.disposed) this.block(unknown);
    } finally {
      this.writing = false;
      if (this.refreshDue && !this.disposed) {
        this.refreshDue = false;
        void this.refresh(this.warning);
      } else this.schedule();
    }
  }

  private rollback(message: string) {
    this.queue.length = 0;
    this.pending.clear();
    this.locked = true;
    this.warning = message;
    this.paint("核验中");
    this.refreshDue = true;
  }
}
