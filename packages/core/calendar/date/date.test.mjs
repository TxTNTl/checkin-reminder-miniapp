import assert from "node:assert/strict";
import test from "node:test";
import {
  addDays, beijingDay, isDateKey, isTimeKey, monthGrid, monthStart, nextFiveDays, toInstant,
} from "../../../../dist/core/calendar/date/index.js";

test("TC-22 Beijing midnight and minute epoch are independent of winter and summer offsets", () => {
  assert.equal(beijingDay(Date.parse("2026-12-17T15:59:59.999Z")), "2026-12-17");
  assert.equal(beijingDay(Date.parse("2026-12-17T16:00:00Z")), "2026-12-18");
  assert.equal(beijingDay(1797552000000), "2026-12-18");
  assert.equal(toInstant("2026-12-18", "08:00"), 1797552000000);
  assert.equal(toInstant("2026-07-01", "00:00"), Date.parse("2026-06-30T16:00Z"));
  assert.equal(toInstant("2026-07-01", "23:59"), Date.parse("2026-07-01T15:59Z"));
});

test("TC-23 reject noncanonical input, invalid calendar days and overflow", () => {
  for (const d of [null, 0, "2026-1-01", "2026-13-01", "2026-02-29", "2100-02-29",
    "2026-04-31", "2026-12-00", " 2026-01-01", "0000-01-01", "2026-12-01\n"]) {
    assert.equal(isDateKey(d), false);
    assert.equal(toInstant(d, "08:00").code, "INVALID_DATE");
  }
  for (const t of [null, 0, "7:05", "07:5", "12:60", "24:00", " 07:00", "07:00:00"]) {
    assert.equal(isTimeKey(t), false);
    assert.equal(toInstant("2026-01-01", t).code, "INVALID_TIME");
  }
  for (const n of [NaN, Infinity, 1.2, Number.MAX_SAFE_INTEGER]) {
    assert.equal(beijingDay(n).code, "INVALID_DATE");
    assert.equal(addDays("2026-12-18", n).code, "INVALID_DATE");
  }
  assert.equal(addDays("0001-01-01", -1).code, "INVALID_DATE");
  assert.equal(nextFiveDays("9999-12-27").code, "INVALID_DATE");
});

test("TC-23 Gregorian leap years, centuries and subtraction", () => {
  for (const [year, end] of [[2000, "02-29"], [2028, "02-29"], [2027, "03-01"], [2100, "03-01"]]) {
    assert.equal(addDays(year + "-02-24", 5), year + "-" + end);
    assert.equal(nextFiveDays(year + "-02-24")[4], year + "-" + end);
  }
  assert.equal(addDays("2028-02-29", 1), "2028-03-01");
  assert.equal(addDays("2028-03-01", -1), "2028-02-29");
  assert.equal(addDays("2027-01-01", -1), "2026-12-31");
});

test("TC-16 windows cross month and year without including today", () => {
  assert.deepEqual(nextFiveDays("2026-04-28"),
    ["2026-04-29", "2026-04-30", "2026-05-01", "2026-05-02", "2026-05-03"]);
  assert.deepEqual(nextFiveDays("2026-12-29"),
    ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
});

test("TC-06 month navigation and Monday-first complete weeks with null padding", () => {
  assert.equal(monthStart(2026, 12, 1), "2027-01-01");
  assert.equal(monthStart(2027, 1, -1), "2026-12-01");
  assert.equal(monthStart(2028, 2, 1), "2028-03-01");
  assert.equal(monthStart(9999, 12, 1).code, "INVALID_DATE");
  assert.equal(monthGrid(2026, 0, "2026-01-01").code, "INVALID_DATE");
  const grid = monthGrid(2026, 3, "2026-03-01");
  assert.equal(grid.cells.length, 42);
  assert.equal(grid.todayIndex, 6);
  assert.deepEqual(grid.cells.slice(0, 6), Array(6).fill(null));
  assert.deepEqual(grid.cells.slice(36), ["2026-03-31", null, null, null, null, null]);
  assert.equal(monthGrid(2021, 2, "2026-03-01").cells.length, 28);
  assert.equal(monthGrid(2028, 2, "2028-02-29").cells.filter(Boolean).length, 29);
  const midnight = toInstant("2027-01-01", "00:00");
  assert.equal(monthGrid(2026, 12, beijingDay(midnight - 1)).todayIndex, 31);
  assert.equal(monthGrid(2026, 12, beijingDay(midnight)).todayIndex, null);
  assert.equal(monthGrid(2027, 1, beijingDay(midnight)).todayIndex, 4);
});
