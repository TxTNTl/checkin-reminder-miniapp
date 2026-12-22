import assert from "node:assert/strict";
import test from "node:test";
import { computeReminders, eventKey, recheck } from "../../../dist/core/reminders/index.js";

const D = "2026-12-18", tomorrow = "2026-12-19";
const start = 1797548400000, eight = 1797552000000, check = 1797595200000;
const k = t => "checkin/" + D + "/" + t;
const m = "missing/" + D;
const row = (date, ...points) => ({ date, minutes: points.map(at => ({ at, eligibleFrom: start })) });
const settings = {
  zone: "Asia/Shanghai", checkinEnabled: true, checkinMode: "system", popupSound: true,
  missingEnabled: true, missingAt: "20:00", checkinFrom: start, missingFrom: start,
};
const plan = (days, patch = {}, today = D) => ({
  datasetId: "demo", revision: 7, today, settings: { ...settings, ...patch }, days,
});
const off = { missingEnabled: false, missingFrom: null };
const noCheckin = { checkinEnabled: false, checkinFrom: null };
const late = plan([row(D, "08:00", "17:00", "19:00", "23:00"), row(tomorrow)]);
const occupied = [m, k("20:00")];
const keys = result => result.due.map(c => c.key);

test("TC-08/22/24 frozen Plan goldens, four independent points and occupied keys after restart", () => {
  const first = { key: k("08:00"), kind: "checkin", day: D, minute: "08:00", dueAt: eight, revision: 7 };
  assert.deepEqual(computeReminders(late, [], eight), {
    due: [first], excluded: [], nextAt: 1797584400000, nextCheckinAt: 1797584400000,
  });
  const done = [];
  for (const [hour, time] of [[8, "08:00"], [17, "17:00"], [19, "19:00"], [23, "23:00"]]) {
    const now = eight + (hour - 8) * 3600000;
    if (hour === 23) done.push(m);
    assert.deepEqual(keys(computeReminders(late, done, now - 1)), []);
    assert.equal(computeReminders(late, done, now - 1).nextCheckinAt, now);
    assert.deepEqual(keys(computeReminders(late, done, now)), [k(time)]);
    done.push(k(time));
    const repeat = computeReminders({ ...late, revision: 12 }, done, now + 60000);
    assert.deepEqual(repeat.due, []);
    assert.ok(repeat.excluded.every(e => e.reason === "PROCESSED"));
  }
  assert.equal(eventKey(D, "checkin", "08:00"), first.key);
  assert.equal(eventKey(D, "missing"), m);
  assert.equal(eventKey("2026-02-29", "missing").code, "INVALID_PLAN");
  assert.equal(eventKey(D, "checkin", "24:00").code, "INVALID_PLAN");
});

test("TC-09 rest, absent and zero-minute days do not suppress the independent missing check", () => {
  for (const days of [[], [row(D)]]) {
    const result = computeReminders(plan(days), [], check);
    assert.deepEqual(result, { due: [{ kind: "missing", key: m, day: D, dueAt: check, revision: 7,
      targetDate: tomorrow, missingCount: 5 }], excluded: [], nextAt: 1797681600000, nextCheckinAt: null });
  }
});

test("QA-04 nextAt wakes for a check before the next calendar check-in, even with full coverage", () => {
  const days = [row(D), row(tomorrow, "09:30", "18:30"), ...[20, 21, 22, 23].map(n => row("2026-12-" + n))];
  const expected = { due: [], excluded: [], nextAt: check, nextCheckinAt: 1797643800000 };
  assert.deepEqual(computeReminders(plan(days), [], 1797588000000), expected);
  assert.deepEqual(computeReminders(plan(days, noCheckin), [], 1797588000000), { ...expected, nextCheckinAt: null });
  assert.deepEqual(computeReminders(plan([], off), [], check), { ...expected, nextAt: null, nextCheckinAt: null });
  assert.deepEqual(computeReminders(plan(days, off), [], 1797588000000), { ...expected, nextAt: 1797643800000 });
});

test("TC-10 ADR-22 both origins must strictly precede dueAt, callback latency is irrelevant", () => {
  const dueAt = 1797589800000;
  for (const delta of [-1, 0, 1000]) {
    for (const field of ["eligibleFrom", "checkinFrom"]) {
      const day = row(D, "18:30");
      const patch = {};
      if (field === "checkinFrom") patch.checkinFrom = dueAt + delta;
      else day.minutes[0].eligibleFrom = dueAt + delta;
      const result = computeReminders(plan([day], patch), [], dueAt + Math.max(10, delta));
      assert.deepEqual(keys(result), delta < 0 ? [k("18:30")] : []);
      assert.deepEqual(result.excluded, delta < 0 ? [] : [{ key: k("18:30"), reason: "NOT_EFFECTIVE" }]);
      assert.equal(result.nextAt, check);
    }
  }
});

test("TC-10/11/24 recheck reasons, processed priority and refreshing a candidate from a newer plan", () => {
  const original = computeReminders(late, [], eight).due[0];
  const changed = { ...plan([row(D, "08:00", "08:05")]), revision: 8 };
  assert.deepEqual(recheck(original, changed, [], eight + 1), { ...original, revision: 8 });
  assert.deepEqual(recheck(original, late, [], eight - 1), { reason: "EARLY" });
  assert.deepEqual(recheck(original, plan([]), [], eight), { reason: "REMOVED" });
  assert.deepEqual(recheck(original, plan([], noCheckin), [], eight), { reason: "DISABLED" });
  assert.deepEqual(recheck(original, plan([], noCheckin), [original.key], eight), { reason: "PROCESSED" });
  const readded = plan([row(D, "08:00")], { checkinFrom: eight });
  assert.deepEqual(recheck(original, readded, [], eight + 600001), { reason: "NOT_EFFECTIVE" });
  assert.deepEqual(recheck(original, readded, [original.key], eight + 600001), { reason: "PROCESSED" });
  assert.equal(computeReminders(changed, [original.key], eight).nextAt, 1797552300000);
  assert.deepEqual(keys(computeReminders(changed, [original.key], 1797552300000)), [k("08:05")]);
});

test("TC-12/13 all 32 five-day masks, including only D+5 missing and D+5 rest with D+2/D+4 missing", () => {
  const dates = [11, 12, 13, 14, 15].map(n => "2027-01-" + n);
  for (let mask = 0; mask < 32; mask++) {
    const gaps = dates.filter((_, i) => mask & (1 << i));
    const p = plan(dates.filter(d => !gaps.includes(d)).map(d => row(d)), {}, "2027-01-10");
    const at = 1799582400000;
    assert.deepEqual(computeReminders(p, [], at - 60000).due, []);
    assert.deepEqual(computeReminders(p, [], at).due, [{
      kind: "missing", key: "missing/2027-01-10", dueAt: at, day: p.today, revision: 7,
      missingCount: gaps.length, ...(gaps.length ? { targetDate: gaps[0] } : {}),
    }]);
  }
});

test("TC-14/39 20:00 ties retain original minute, late mode switch never changes either key", () => {
  const days = [row(D, "20:00"), row(tomorrow), row("2026-12-21"), row("2026-12-22"), row("2026-12-23")];
  const popup = plan(days, { checkinMode: "popup" });
  const result = computeReminders(popup, [], check + 300000);
  assert.deepEqual(keys(result), [k("20:00"), m]);
  assert.equal(result.due[0].minute, "20:00");
  assert.equal(result.due[0].dueAt, check);
  assert.equal(result.due[1].targetDate, "2026-12-20");
  assert.deepEqual(keys(computeReminders(popup, [m], check)), [k("20:00")]);
  assert.deepEqual(keys(computeReminders(popup, [k("20:00")], check)), [m]);
  const repeat = computeReminders(plan([row(D, "20:00", "20:01")]), [...occupied, k("20:01")], check + 300000);
  assert.deepEqual(repeat.due, []);
  assert.deepEqual(repeat.excluded.map(e => e.key), [k("20:00"), m, k("20:01")]);
  const next = computeReminders(plan(days.slice(1), {}, tomorrow), occupied, check + 86400000);
  assert.equal(next.due[0].key, "missing/" + tomorrow);
  assert.equal(next.due[0].targetDate, "2026-12-20");
});

test("TC-15 ADR-22 missing check activation, disabling and reopening", () => {
  const original = computeReminders(plan([]), [], check).due[0];
  assert.deepEqual(recheck(original, plan([], off), [], check), { reason: "DISABLED" });
  assert.deepEqual(computeReminders(plan([], off), [], check - 60000).due, []);
  for (const delta of [-1, 0, 1, 60000]) {
    const p = plan([], { missingFrom: check + delta });
    const result = computeReminders(p, [], check + Math.max(delta, 10));
    assert.deepEqual(keys(result), delta < 0 ? [m] : []);
    assert.deepEqual(result.excluded, delta < 0 ? [] : [{ key: m, reason: "NOT_EFFECTIVE" }]);
    assert.equal(result.nextAt, 1797681600000);
    assert.equal(result.nextCheckinAt, null);
  }
});

test("TC-15 latest gap summary, filled before send, no-gap conclusion remains occupied after clearing", () => {
  const original = computeReminders(plan([]), [], check).due[0];
  const days = [19, 20, 21, 22, 23].map(n => row("2026-12-" + n));
  const partial = recheck(original, plan(days.slice(0, 2)), [], check);
  assert.equal(partial.missingCount, 3);
  assert.equal(partial.targetDate, "2026-12-21");
  const full = recheck(original, plan(days), [], check);
  assert.equal(full.missingCount, 0);
  assert.ok(!("targetDate" in full));
  assert.deepEqual(recheck(full, plan([]), [m], check), { reason: "PROCESSED" });
  assert.deepEqual(computeReminders(plan([]), [m], check).due, []);
});

test("TC-16/23 cross-month, year and leap-day target dates", () => {
  for (const [day, dates, target] of [
    ["2027-04-28", ["2027-04-29", "2027-04-30", "2027-05-01", "2027-05-03"], "2027-05-02"],
    ["2026-12-29", ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"], "2027-01-03"],
    ["2028-02-24", ["2028-02-25", "2028-02-26", "2028-02-27", "2028-02-28"], "2028-02-29"],
  ]) {
    const p = plan(dates.map(d => row(d)), {}, day);
    const result = computeReminders(p, [], Date.parse(day + "T12:00Z"));
    assert.equal(result.due[0].targetDate, target);
    assert.equal(result.due[0].missingCount, 1);
  }
});

test("TC-27 independent millisecond cutoffs and no catch-up across Beijing midnight", () => {
  const p = plan([row(D, "08:00", "08:03")]);
  const original = computeReminders(p, [], eight).due[0];
  assert.deepEqual(keys(computeReminders(p, [], eight + 600000)), [k("08:00"), k("08:03")]);
  for (const delta of [600001, 601000]) {
    const result = computeReminders(p, [], eight + delta);
    assert.deepEqual(keys(result), [k("08:03")]);
    assert.deepEqual(result.excluded, [{ key: k("08:00"), reason: "TOO_LATE" }]);
    assert.deepEqual(recheck(original, p, [], eight + delta), { reason: "TOO_LATE" });
  }
  const midnight = check + 4 * 3600000;
  const end = computeReminders(plan([row(D, "23:59")]), [], midnight - 1);
  assert.deepEqual(keys(end), [m, k("23:59")]);
  assert.equal(end.nextAt, 1797681600000);
  const next = plan([], {}, tomorrow);
  for (const item of end.due) assert.deepEqual(recheck(item, next, [], midnight), { reason: "DAY_ENDED" });
  assert.deepEqual(computeReminders(next, [], midnight).due, []);
});

test("invalid projections, keys and malformed original candidates fail closed", () => {
  const one = row(D, "08:00");
  for (const bad of [null, {}, { ...late, revision: -1 }, { ...late, datasetId: "" }, { ...late, today: tomorrow },
    { ...late, records: [] }, { ...late, settings: null }, { ...late, days: null }, plan([null]), plan([one, one]),
    plan([row(tomorrow), one]), plan([row("2026-12-17")]), plan([row("2026-12-32")]),
    plan([row(D, "08:00", "08:00")]), plan([row(D, "09:00", "08:00")]), plan([row(D, "24:00")]),
    plan([{ date: D, minutes: [null] }]), plan([{ date: D, minutes: [{ at: "08:00", eligibleFrom: check }] }]),
    ...[{ missingFrom: null }, { checkinMode: "other" }, { checkinFrom: NaN }, { checkinEnabled: false },
      { zone: "UTC" }, { missingAt: "19:00" }, { popupSound: 0 }].map(patch => plan([], patch))]) {
    assert.deepEqual(computeReminders(bad, [], eight), { code: "INVALID_PLAN" });
  }
  for (const bad of [[m, m], [m + "/"], [k("24:00")], ["missing/2026-02-29"], [null], null]) {
    assert.equal(computeReminders(late, bad, eight).code, "INVALID_PLAN");
  }
  assert.equal(computeReminders(late, [], NaN).code, "INVALID_PLAN");
  const first = computeReminders(late, [], eight).due[0];
  for (const patch of [{ key: m }, { minute: "09:00" }, { dueAt: eight + 1 }, { revision: 9 }]) {
    assert.equal(recheck({ ...first, ...patch }, late, [], eight).code, "INVALID_PLAN");
  }
});
