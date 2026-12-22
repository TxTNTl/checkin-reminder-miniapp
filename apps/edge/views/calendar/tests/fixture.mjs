// In-memory stand-in for T-24 callbacks, only loaded by browser.mjs.
import { initialRoster, editRoster, projectPlan } from "/packages/core/calendar/roster/index.js";
import { computeReminders } from "/packages/core/reminders/index.js";
import { CalendarController } from "/apps/edge/views/calendar/controller.js";

export function start({ assigned = {}, custom = false, readError } = {}) {
  const now = Date.now();
  const { shifts, schedules } = initialRoster(now);
  let data = {
    datasetId: "example", revision: 7, shifts, schedules, records: [], schemaVersion: 1,
    settings: { zone: "Asia/Shanghai", checkinEnabled: true, checkinFrom: now,
      checkinMode: "system", popupSound: false, missingEnabled: true, missingFrom: now, missingAt: "20:00" },
  };
  function apply(intent) {
    const next = editRoster(data, intent, Date.now());
    if ("code" in next) throw Error(next.code);
    data = { ...data, revision: data.revision + 1, shifts: next.shifts, schedules: next.schedules };
  }
  if (custom) {
    for (const [id, name, label, color] of [["c1", "早班", "早", "purple"], ["c2", "培训", "培训", "green"]]) {
      apply({ type: "createShift", id, name, label, color, times: [] });
    }
  }
  for (const [date, shiftId] of Object.entries(assigned)) apply({ type: "assignDate", date, shiftId });

  function view() {
    const asOf = Date.now();
    const plan = projectPlan(data, asOf);
    const result = computeReminders(plan, [], asOf);
    if ("code" in result) throw Error(result.code);
    const { datasetId, revision, shifts, schedules } = data;
    return { datasetId, revision, shifts, schedules, asOf, nextCheckinAt: result.nextCheckinAt };
  }

  const test = {
    calls: [], reads: 0, readError, hold: false, holdRead: false, apply,
    async readStable() {
      ++test.reads;
      const snapshot = test.readError ? { code: test.readError } : view();
      if (test.holdRead) await new Promise(resolve => { test.releaseRead = resolve; });
      return snapshot;
    },
    async submit(edit) {
      test.calls.push(edit);
      const mode = test.hold ? await new Promise(resolve => { test.release = resolve; }) : "APPLIED";
      if (mode === "disconnect") throw Error("Disconnected");
      if (mode === "UNCHANGED") return { status: mode, view: view() };
      if (mode === "stale") return { status: "APPLIED", view: { ...view(), revision: 0 } };
      if (mode === "foreign") return { status: "APPLIED", view: { ...view(), datasetId: "other", revision: 99 } };
      if (mode !== "APPLIED") return { code: mode };
      if (edit.datasetId !== data.datasetId || edit.baseRevision !== data.revision) throw Error("Wrong base");
      apply(edit.intent);
      return { status: mode, view: view() };
    },
    openShifts() { test.opened = "shifts"; },
    openSettings() { test.opened = "settings"; },
  };
  const controller = new CalendarController(document.querySelector("main"), test);
  window.test = test;
  window.calendar = controller;
  return controller.mount();
}
