import assert from "node:assert/strict";
import test from "node:test";
import {
  initialRoster, editRoster, projectPlan, computeReminders, recheck, beijingDay, monthGrid,
} from "../../../dist/core/index.js";

const start = 1797548400000;
const date = "2026-12-18";
const settings = {
  zone: "Asia/Shanghai", checkinEnabled: true, checkinMode: "system", popupSound: true,
  missingEnabled: true, missingAt: "20:00", checkinFrom: start, missingFrom: start,
};
function committed({ shifts, schedules }, revision, records = []) {
  return { schemaVersion: 1, datasetId: "demo", revision, shifts, schedules, settings, records };
}
function compute(snapshot, now) {
  return computeReminders(projectPlan(snapshot, now), snapshot.records.map(r => r.key), now);
}
const assign = (roster, shiftId, now = start) => editRoster(roster, { type: "assignDate", date, shiftId }, now);

test("TC-08/11/22/24 late shift v1 → v2 → Plan → claim → replay still wakes at 08:05", () => {
  const initial = initialRoster(start);
  const late = assign(initial, "late");
  const roster = editRoster(late, { type: "assignDate", date: "2026-12-19", shiftId: "rest" }, start);
  const v7 = committed(roster, 7);
  const before = structuredClone(v7);
  const now = 1797552001000;
  const changed = editRoster(v7, {
    type: "replaceShift", id: "late", name: "晚班", label: "晚", color: "orange",
    times: [{ at: "08:00" }, { at: "08:05" }],
  }, now);
  assert.deepEqual(v7, before);
  assert.equal(compute(v7, now).nextAt, 1797584400000);
  assert.deepEqual(changed.changes, [{ date, added: ["08:05"], retained: ["08:00"], removed: ["17:00", "19:00", "23:00"] }]);
  const v8 = committed(changed, 8);
  assert.deepEqual(v8.schedules[0].minutes, [{ at: "08:00", eligibleFrom: start }, { at: "08:05", eligibleFrom: now }]);
  const occurrence = { kind: "checkin", key: "checkin/2026-12-18/08:00", day: date, minute: "08:00",
    dueAt: 1797552000000, revision: 8 };
  const next = { nextAt: 1797552300000, nextCheckinAt: 1797552300000 };
  assert.deepEqual(compute(v8, now), { due: [occurrence], excluded: [], ...next });
  for (const state of [{ state: "claimed" }, { state: "unknown", reason: "RESULT_UNKNOWN" }]) {
    const after = committed(changed, state.state === "claimed" ? 9 : 10,
      [{ ...occurrence, ...state, channel: "system", updatedAt: now }]);
    assert.deepEqual(compute(after, now), {
      due: [], excluded: [{ key: occurrence.key, reason: "PROCESSED" }], ...next,
    });
    assert.deepEqual(compute(after, next.nextAt).due.map(c => c.minute), ["08:05"]);
  }
});

test("TC-09/10/11 same-minute switch vs clear/reassign and latest-plan cancellation", () => {
  const day = assign(initialRoster(start), "day");
  const custom = editRoster(day, { type: "createShift", id: "flex", name: "组合", label: "组",
    color: "purple", times: [{ at: "18:35" }, { at: "18:30" }] }, start);
  const dueAt = 1797589800000;
  const now = dueAt + 1000;
  const original = compute(committed(custom, 7), dueAt).due[0];
  const rest = assign(custom, "rest", dueAt - 1000);
  assert.deepEqual(recheck(original, projectPlan(committed(rest, 8), now), [], now), { reason: "REMOVED" });
  const direct = committed(assign(custom, "flex", now), 8);
  const fresh = recheck(original, projectPlan(direct, now), [], now);
  assert.deepEqual(fresh, { ...original, revision: 8 });
  const cleared = editRoster(custom, { type: "clearDate", date }, now);
  const reset = committed(assign(cleared, "flex", now), 9);
  assert.deepEqual(recheck(original, projectPlan(reset, now), [], now), { reason: "NOT_EFFECTIVE" });
  for (const snapshot of [direct, reset]) {
    const result = computeReminders(projectPlan(snapshot, now), [original.key], now);
    assert.deepEqual(result.excluded, [{ key: original.key, reason: "PROCESSED" }]);
    assert.equal(result.nextCheckinAt, dueAt + 300000);
  }
  for (const commitAt of [dueAt - 1, dueAt]) {
    const added = committed(assign(rest, "flex", commitAt), 9);
    const result = compute(added, dueAt + 10);
    assert.deepEqual(result.due.map(c => c.minute), commitAt < dueAt ? ["18:30"] : []);
    assert.equal(result.nextCheckinAt, dueAt + 300000);
  }
});

test("TC-06/09/13/22 midnight rolls Plan, month and gap window for rest and ordinary empty shifts", () => {
  const now = Date.parse("2026-12-31T15:59:59.999Z");
  const newYear = "2027-01-01";
  let roster = editRoster(initialRoster(start), { type: "createShift", id: "empty", name: "培训",
    label: "训", color: "slate", times: [] }, start);
  for (const [day, shiftId] of [["2026-12-31", "day"], [newYear, "rest"], ["2027-01-02", "empty"],
    ["2027-01-04", "rest"], ["2027-01-05", "empty"], ["2027-01-06", "rest"]]) {
    roster = editRoster(roster, { type: "assignDate", date: day, shiftId }, start);
  }
  const snapshot = committed(roster, 7);
  const old = projectPlan(snapshot, now);
  assert.equal(old.today, "2026-12-31");
  assert.equal(computeReminders(old, [], now + 1).code, "INVALID_PLAN");
  assert.equal(monthGrid(2027, 1, beijingDay(now + 1)).todayIndex, 4);
  assert.equal(projectPlan(snapshot, now + 1).days[0].date, newYear);
  const result = compute(snapshot, now + 1 + 20 * 3600000);
  assert.equal(result.nextCheckinAt, null);
  assert.deepEqual(result.due, [{ key: "missing/2027-01-01", kind: "missing", day: newYear, revision: 7,
    dueAt: Date.parse("2027-01-01T12:00Z"), missingCount: 1, targetDate: "2027-01-03" }]);
});

test("TC-22 exact UTC fixtures and TC-24 re-evaluation after an unsuccessful claim", () => {
  const midnight = Date.parse("2026-12-17T16:00Z");
  const first = Date.parse("2026-12-18T00:00Z");
  const prior = start - 86400000;
  const roster = assign(initialRoster(prior), "late", prior);
  const snapshot = { ...committed(roster, 7), settings: { ...settings, checkinFrom: prior, missingFrom: prior } };
  assert.equal(midnight, 1797523200000);
  assert.equal(monthGrid(2026, 12, beijingDay(midnight)).todayIndex, 18);
  assert.deepEqual(compute(snapshot, midnight), { due: [], excluded: [], nextAt: first, nextCheckinAt: first });
  const wake = compute(snapshot, first);
  assert.deepEqual(wake.due.map(c => c.key), ["checkin/2026-12-18/08:00"]);
  assert.deepEqual(compute(snapshot, first + 1), wake);
  assert.equal(snapshot.records.length, 0);
});
