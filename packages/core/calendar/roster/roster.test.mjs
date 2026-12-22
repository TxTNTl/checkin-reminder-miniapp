import assert from "node:assert/strict";
import test from "node:test";
import { initialRoster, editRoster, resolveShift, projectPlan } from "../../../../dist/core/calendar/roster/index.js";

const start = 1797548400000;
const today = "2026-12-18", past = "2026-12-17", tomorrow = "2026-12-19";
const yesterday = start - 86400000;
const times = (...values) => values.map(at => ({ at }));
const custom = { type: "createShift", id: "c1", name: " 早班 ", label: "早", color: "green", times: times("18:00", "07:05") };
const replace = { ...custom, type: "replaceShift" };
const remove = { type: "deleteShift", id: "c1" };
const settings = { zone: "Asia/Shanghai", checkinEnabled: true, checkinMode: "system", popupSound: true,
  missingEnabled: true, missingAt: "20:00", checkinFrom: start, missingFrom: start };
const snapshot = ({ shifts, schedules }) => ({
  schemaVersion: 1, datasetId: "demo", revision: 7, shifts, schedules, settings, records: [],
});

function edit(r, intent, now = start) {
  const result = editRoster(r, intent, now);
  assert.ok(!result.code, result.code);
  return result;
}
const assign = (r, date, shiftId, now) => edit(r, { type: "assignDate", date, shiftId }, now);
const clear = (r, date, now) => edit(r, { type: "clearDate", date }, now);
const cycle = (r, now) => edit(r, { type: "cycleDate", date: today }, now);

test("TC-01 defaults, independent initialization, normalized edit and unreferenced deletion", () => {
  const initial = initialRoster(start);
  assert.deepEqual(initial.shifts.map(s => [s.id, s.name, s.label, s.color, s.order, s.times]), [
    ["day", "白班", "白", "blue", 1, times("09:30", "18:30")],
    ["late", "晚班", "晚", "orange", 2, times("08:00", "17:00", "19:00", "23:00")],
    ["rest", "休息", "休", "slate", 3, []],
  ]);
  for (const { id } of initial.shifts) assert.equal(editRoster(initial, { ...remove, id }, start).code, "PROTECTED");
  const r = edit(initial, custom);
  assert.deepEqual(r.shifts[3].times, times("07:05", "18:00"));
  assert.equal(r.shifts[3].name, "早班");
  assert.deepEqual(edit(r, replace), r);
  const changed = edit(r, { ...replace, name: "晨班", color: "purple", label: "晨", times: times("18:00", "07:06") });
  assert.deepEqual(changed.shifts[4], { ...r.shifts[3], name: "晨班", color: "purple", label: "晨",
    times: times("07:06", "18:00"), version: 2 });
  assert.deepEqual(edit(changed, remove), initial);
  assert.deepEqual(initialRoster(start), initial);
});

test("TC-02 strict IDs, names, graphemes, palette, duplicate minutes and protected rest semantics", () => {
  const r = edit(initialRoster(start), { ...custom, name: "e\u0301", label: "👩‍💻早" });
  assert.equal(r.shifts[3].name, "é");
  for (const patch of [{ id: "c1" }, { id: "day" }, { id: " c " }, { archived: true }, { id: "" }, { name: "é" },
    { name: " 白班 " }, { name: "  " }, { name: "山".repeat(13) }, { label: "晚" }, { label: "\u0000" },
    { label: "123" }, { color: "pink" }, { times: times("07:06", "07:06") }, { times: times("24:00") },
    { times: times("7:05") }, { times: [null] }]) {
    assert.equal(editRoster(r, { ...custom, id: "c2", ...patch }, start).code, "INVALID_SHIFT");
  }
  assert.equal(editRoster(r, { ...replace, id: "rest" }, start).code, "INVALID_SHIFT");
  const renamed = edit(r, { ...replace, id: "rest", times: [] });
  assert.equal(resolveShift(assign(renamed, today, "rest"), today, start).kind, "rest");
  const empty = assign(edit(r, { ...replace, times: [] }), today, "c1");
  assert.equal(resolveShift(empty, today, start).kind, "custom");
  assert.deepEqual(projectPlan(snapshot(empty), start).days, [{ date: today, minutes: [] }]);
  assert.equal(resolveShift(clear(empty, today), today, start), null);
});

test("TC-03 DEF-0704 count only active references, archive historical ID without reviving it", () => {
  let r = edit(initialRoster(yesterday), custom, yesterday);
  for (const date of [tomorrow, past, today]) r = assign(r, date, "c1", yesterday);
  assert.deepEqual(editRoster(r, remove, start), { code: "IN_USE", referenceCount: 2, nearestDate: today });
  r = clear(r, today);
  assert.deepEqual(editRoster(r, remove, start), { code: "IN_USE", referenceCount: 1, nearestDate: tomorrow });
  r = edit(clear(r, tomorrow), remove);
  assert.equal(r.shifts.at(-1).archived, true);
  assert.equal(resolveShift(r, past, start).version, 1);
  assert.equal(resolveShift(r, past, start).name, "早班");
  assert.equal(editRoster(r, custom, start).code, "INVALID_SHIFT");
  assert.equal(editRoster(r, replace, start).code, "INVALID_REFERENCE");
  assert.equal(editRoster(r, { type: "assignDate", date: today, shiftId: "c1" }, start).code, "INVALID_REFERENCE");
  const reused = edit(r, { ...custom, id: "new" });
  assert.equal(reused.shifts.at(-1).order, 5);
  assert.equal(cycle(cycle(cycle(cycle(reused)))).schedules.at(-1).shiftId, "new");
});

test("TC-04 midnight history cutoff, version ties, immutable past and sorted impact including renames", () => {
  let r = initialRoster(yesterday);
  for (const date of [tomorrow, today, past]) r = assign(r, date, "day", yesterday);
  const midnight = start - 7 * 3600000;
  const changed = { ...replace, id: "day", times: times("09:30", "19:00") };
  r = edit(r, { ...changed, name: "前一版" }, midnight - 1);
  r = edit(r, changed, midnight);
  assert.deepEqual(r.changes.map(c => c.date), [today, tomorrow]);
  assert.equal(resolveShift(r, past, start).name, "前一版");
  const noon = start + 5 * 3600000;
  r = edit(r, { ...changed, times: times("09:30", "18:30") }, noon);
  r = edit(r, changed, noon);
  for (const date of [today, tomorrow]) assert.equal(resolveShift(r, date, noon).version, 5);
  assert.deepEqual(r.changes, [today, tomorrow].map(date => ({
    date, added: ["19:00"], retained: ["09:30"], removed: ["18:30"],
  })));
  assert.equal(r.schedules[1].updatedAt, yesterday);
  assert.deepEqual(r.schedules[1].minutes, [{ at: "09:30", eligibleFrom: yesterday }, { at: "19:00", eligibleFrom: noon }]);
  assert.deepEqual(projectPlan(snapshot(r), noon).days.map(d => d.date), [today, tomorrow]);
  assert.equal(editRoster(r, changed, noon - 1).code, "CLOCK_ERROR");
});

test("TC-05/07 ordered taps wrap with and without custom shifts, failed proposal leaves input unchanged", () => {
  for (const extras of [[], ["c1", "c2"]]) {
    let r = initialRoster(start);
    if (extras.length) r = edit(edit(r, custom), { ...custom, id: "c2", name: "中班", label: "中" });
    const prior = structuredClone(r);
    const original = r;
    for (const id of ["day", "late", "rest", ...extras, undefined]) {
      r = cycle(r);
      assert.equal(r.schedules[0]?.shiftId, id);
    }
    assert.deepEqual(original, prior);
    assert.deepEqual(r.schedules, []);
    assert.deepEqual(clear(r, today).changes, []);
    for (const type of ["cycleDate", "clearDate", "assignDate"]) {
      const intent = type === "assignDate" ? { type, date: past, shiftId: "day" } : { type, date: past };
      assert.equal(editRoster(r, intent, start).code, "READ_ONLY_DATE");
    }
    const committed = cycle(cycle(r));
    assert.equal(cycle(committed).schedules[0].shiftId, "rest");
    assert.equal(committed.schedules[0].shiftId, "late");
  }
});

test("TC-10/11 direct same-minute switch retains origin, clear and re-add resets even a late minute", () => {
  const r = assign(edit(initialRoster(start), { ...custom, times: times("18:35", "18:30") }), today, "day");
  const now = 1797589801000;
  const direct = assign(r, today, "c1", now);
  assert.deepEqual(direct.changes, [{ date: today, added: ["18:35"], retained: ["18:30"], removed: ["09:30"] }]);
  assert.deepEqual(direct.schedules[0].minutes.map(m => m.eligibleFrom), [start, now]);
  const reset = assign(clear(r, today, now), today, "c1", now);
  assert.deepEqual(reset.schedules[0].minutes.map(m => m.eligibleFrom), [now, now]);
  assert.equal(assign(reset, today, "day", now + 1).schedules[0].minutes[1].eligibleFrom, now);
  assert.deepEqual(assign(reset, today, "c1", now + 1).changes, []);
});

test("T-06 v1 exact Plan projection strips row metadata and rejects dangling or inconsistent references", () => {
  const r = assign(assign(initialRoster(start), tomorrow, "rest"), today, "late");
  const data = snapshot(r);
  assert.deepEqual(projectPlan(data, 1797552000000), {
    datasetId: "demo", revision: 7, today, settings, days: [
      { date: today, minutes: times("08:00", "17:00", "19:00", "23:00").map(t => ({ ...t, eligibleFrom: start })) },
      { date: tomorrow, minutes: [] },
    ],
  });
  assert.equal(projectPlan({ ...data, shifts: [], schedules: [] }, start).code, "INVALID_PLAN");
  const row = data.schedules[0];
  for (const schedules of [[row, row], [{ ...row, shiftId: "gone" }], [{ ...row, minutes: [] }]]) {
    assert.equal(projectPlan({ ...data, schedules }, start).code, "INVALID_PLAN");
  }
});
