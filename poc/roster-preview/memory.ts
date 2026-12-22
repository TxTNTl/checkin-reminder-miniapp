import type { EditIntent, LocalSnapshot } from "../../packages/core/contracts/index.js";
import { initialRoster, editRoster, projectPlan, resolveShift } from "../../packages/core/calendar/roster/index.js";
import { nextFiveDays } from "../../packages/core/calendar/date/index.js";
import { computeReminders } from "../../packages/core/reminders/index.js";
import type { CalendarState } from "../../apps/edge/views/calendar/index.js";

export class PreviewRoster {
  private snapshot: LocalSnapshot;
  private serial = 0;

  constructor(private readonly clock: () => number, private readonly reject = () => false) {
    const now = clock();
    const initial = initialRoster(now);
    if ("code" in initial) throw Error(initial.code);
    this.snapshot = {
      datasetId: "preview", schemaVersion: 1, revision: 0, records: [],
      shifts: initial.shifts, schedules: initial.schedules,
      settings: { zone: "Asia/Shanghai", checkinEnabled: true, checkinFrom: now,
        checkinMode: "system", popupSound: true, missingEnabled: true, missingFrom: now, missingAt: "20:00" },
    };
  }

  newId() { return "custom-" + ++this.serial; }

  // Synchronous in-memory commits are ordered by DOM dispatch. Only publish
  // the candidate after validation and the optional failure injection.
  submit(intent: EditIntent) {
    const base = this.snapshot;
    const next = editRoster(base, intent, this.clock());
    if ("code" in next) return next;
    if (next.shifts === base.shifts && next.schedules === base.schedules) return null;
    if (this.reject()) return { code: "WRITE_FAILED" } as const;
    this.snapshot = { ...base, revision: base.revision + 1, shifts: next.shifts, schedules: next.schedules };
    return null;
  }

  read(): CalendarState {
    const now = this.clock();
    const base = this.snapshot;
    const plan = projectPlan(base, now);
    if ("code" in plan) throw Error(plan.code);
    const result = computeReminders(plan, [], now);
    const window = nextFiveDays(plan.today);
    if ("code" in result || "code" in window) throw Error("INVALID_PLAN");
    const assigned = new Set(plan.days.map(row => row.date));
    const latest = new Map(base.shifts.map(s => [s.id, s]));
    return {
      today: plan.today, next: result.nextCheckinAt,
      gaps: window.filter(date => !assigned.has(date)),
      shifts: [...latest.values()].filter(s => !s.archived),
      schedules: base.schedules,
      resolve(date) {
        const shift = resolveShift(base, date, now);
        if (shift && "code" in shift) throw Error(shift.code);
        return shift;
      },
    };
  }
}
