import assert from "node:assert/strict";
import test from "node:test";
import { initialSnapshot, validSnapshot, clockBehind } from "../../../../dist/store/apps/edge/store/snapshot.js";
import { protectsLedger } from "../../../../dist/store/apps/edge/store/ledger.js";
import { editRoster } from "../../../../dist/store/packages/core/calendar/roster/index.js";

const day = "2026-12-18";
const dueAt = Date.parse(day + "T08:00:00+08:00");
const missingAt = dueAt + 12 * 3600000;
const seed = initialSnapshot("demo", dueAt-3600000);
const scheduled = editRoster(seed, {type:"assignDate", date:day, shiftId:"late"}, dueAt-500);
const base = { ...seed, schedules:scheduled.schedules, revision:4 };
const claim = { kind:"checkin", minute:"08:00", day, key:"checkin/"+day+"/08:00",
  revision:2, dueAt, updatedAt:dueAt, channel:"system", state:"claimed" };
const accepted = { ...claim, state:"accepted", calledAt:dueAt };
const binding = {sessionId:"s", windowId:1, action:"created", sound:"waiting", dismissal:"open"};
const popup = {...accepted, channel:"popup", popup:binding};
const noGap = {day, kind:"missing", key:"missing/"+day, dueAt:missingAt, revision:3,
  state:"skipped", reason:"NO_GAP", missingCount:0, updatedAt:missingAt};
const gap = {...noGap, reason:"FILLED", channel:"system"};
const check = (...records) => validSnapshot({ ...base, records });

test("trusted seed, monotonic clock and historical version resolution", () => {
  assert.equal(validSnapshot(seed), true);
  assert.equal(validSnapshot(base), true);
  assert.equal(clockBehind(base, dueAt-501), true);
  const next = editRoster(base, {type:"replaceShift", id:"late", name:"新", label:"新",
    color:"purple", times:[]}, dueAt + 86400000);
  assert.ok(validSnapshot({...base, shifts:next.shifts}));
  assert.ok(!validSnapshot({...base, shifts:next.shifts, schedules:[{...base.schedules[0], minutes:[]}]}));
});

test("all starts share the inclusive builtin v1 lower bound, even after a shift edit", () => {
  const start = seed.shifts[0].effectiveAt;
  const r = editRoster(base, {type:"replaceShift", id:"day", name:"白", label:"白",
    color:"blue", times:[]}, dueAt);
  const value = structuredClone({...base, shifts:r.shifts});
  value.schedules[0].minutes[0].eligibleFrom = start;
  assert.ok(validSnapshot(value));
  for (const mutate of [
    s => s.shifts[0].effectiveAt--, s => s.shifts[2].effectiveAt--, s => s.shifts[3].effectiveAt--,
    s => s.schedules[0].minutes[0].eligibleFrom--, s => s.settings.checkinFrom--, s => s.settings.missingFrom--,
  ]) {
    const damaged = structuredClone(value);
    mutate(damaged);
    assert.equal(validSnapshot(damaged), false, String(mutate));
  }
});

test("only disabled switches may have a null start", () => {
  for (const kind of ["checkin", "missing"]) {
    const s = structuredClone(seed);
    s.settings[kind+"Enabled"] = false;
    assert.equal(validSnapshot(s), false);
    s.settings[kind+"From"] = null;
    assert.ok(validSnapshot(s));
    s.settings[kind+"Enabled"] = true;
    assert.equal(validSnapshot(s), false);
  }
});

test("reject corrupt fields, versions, order, references and array holes", () => {
  for (const mutate of [
    x => x.identity = "test", x => delete x.settings.zone, x => x.settings.missingFrom = null,
    x => x.settings.popupSound = 1, x => x.revision = 2 ** 53, x => x.datasetId = "",
    x => x.recoveryAt = null, x => x.shifts[0].version = 2, x => x.shifts[1].name = "白班",
    x => x.shifts[0].label = "三个字", x => x.shifts[1].times.reverse(), x => x.shifts[2].archived = true,
    x => x.shifts[1].times[0].secret = "x", x => delete x.shifts[1], x => x.schedules.push(x.schedules[0]),
    x => x.schedules[0].minutes[0].eligibleFrom = NaN, x => x.schedules[0].shiftId = "gone",
    x => x.schedules[0].date = "2027-02-29", x => x.schedules[0].minutes.pop(),
  ]) {
    const value = structuredClone(base);
    mutate(value);
    assert.equal(validSnapshot(value),false,String(mutate));
  }
});

test("all ledger branches and 10 minute boundary", () => {
  for (const r of [claim, accepted, popup, {...claim,state:"failed",reason:"NO_GRANT"},
    {...accepted,state:"failed",reason:"REJECTED"}, {...claim,state:"unknown",reason:"RESULT_UNKNOWN"},
    noGap, gap, {...claim,state:"skipped",reason:"REMOVED"}, {...claim,state:"expired",reason:"DAY_ENDED"},
    {...accepted, calledAt:dueAt+600000, updatedAt:dueAt+600010}]) assert.ok(check(r),JSON.stringify(r));
  assert.ok(check(accepted, noGap));
  assert.ok(!check(claim,accepted));
  for (const r of [{...claim,revision:4}, {...claim,calledAt:dueAt}, {...accepted,channel:"popup"},
    {...accepted,calledAt:dueAt+600001,updatedAt:dueAt+600002}, {...claim,minute:"08:01"},
    {...popup,popup:{...binding,sound:"played"}}, {...popup,popup:{...binding,dismissal:"native"}},
    {...noGap,missingCount:2}, {...noGap,targetDate:day}, {...gap,channel:"popup"}]) assert.ok(!check(r));
});

test("no record erasure, forged revision, terminal undo or replay", () => {
  assert.ok(protectsLedger([], [claim], 2));
  assert.ok(protectsLedger([claim], [accepted], 3));
  assert.ok(!protectsLedger([], [accepted], 2));
  assert.ok(!protectsLedger([claim], [], 3));
  assert.ok(!protectsLedger([claim], [{...claim, revision:3}], 3));
  assert.ok(!protectsLedger([accepted], [claim], 4));
  const playing = {...popup,popup:{...binding,sound:"attempted",renderedAt:dueAt}};
  const ended = {...popup,popup:{...playing.popup,sound:"played",dismissal:"confirmed"}};
  assert.ok(protectsLedger([popup], [playing], 4));
  assert.ok(!protectsLedger([playing], [popup], 5));
  assert.ok(!protectsLedger([ended], [playing], 6));
});
