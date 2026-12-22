import assert from "node:assert/strict";
import test from "node:test";
import { addDays, computeReminders, editRoster, initialRoster, projectPlan } from "../../../dist/core/index.js";
import {
  decodeTransfer, encodeTransfer, matchesPreviewBase, MAX_TRANSFER_BYTES, previewImport,
} from "../../../dist/core/transfer/index.js";

const today = "2028-02-28";
const start = 1835305200000;
const dueAt = 1835314200000;
const settings = {
  zone: "Asia/Shanghai", checkinEnabled: true, checkinFrom: start, checkinMode: "system",
  popupSound: true, missingEnabled: true, missingFrom: start, missingAt: "20:00",
};
const empty = { format: "checkin-reminder", formatVersion: 1, zone: "Asia/Shanghai", shifts: [], schedules: [] };
const golden = {
  ...empty,
  shifts: [
    { id: "rest", kind: "rest", name: "休息", label: "休", color: "slate", times: [] },
    { id: "c1", kind: "custom", name: "短班", label: "短", color: "green", times: [{ at: "09:30" }] },
    { id: "c2", kind: "custom", name: "培训", label: "训", color: "purple", times: [] },
  ],
  schedules: [
    { date: today, shiftId: "c1" }, { date: "2028-02-29", shiftId: "rest" }, { date: "2028-03-02", shiftId: "c2" },
  ],
};
const text = JSON.stringify(golden);

function target(at = start) {
  const { shifts, schedules } = initialRoster(at);
  return { schemaVersion: 1, datasetId: "target", revision: 4, shifts, schedules, settings, records: [] };
}

// Only test fixtures simulate committed data. There is no production write path.
function edit(snapshot, intent, at = start) {
  const result = editRoster(snapshot, intent, at);
  assert.ok(!("code" in result), result.code);
  return { ...snapshot, shifts: result.shifts, schedules: result.schedules };
}
function define(snapshot, id, { name, label, color, times }, type = "createShift", at = start) {
  return edit(snapshot, { type, id, name, label, color, times }, at);
}
function assign(snapshot, date, shiftId, at = start) {
  return edit(snapshot, { type: "assignDate", date, shiftId }, at);
}
function example(at = start) {
  let s = define(target(), "local4", golden.shifts[1], "createShift", at);
  s = define(s, "local5", golden.shifts[2], "createShift", at);
  s = assign(s, "2028-03-02", "local5", at);
  s = assign(s, "2028-02-29", "rest", at);
  return { ...assign(s, today, "local4", at), revision: 5 };
}
function reject(raw, code = "INVALID_FILE") {
  const snapshot = target();
  const before = structuredClone(snapshot);
  assert.deepEqual(decodeTransfer(raw), { code });
  assert.deepEqual(previewImport(raw, snapshot, today), { code });
  assert.deepEqual(snapshot, before);
}

test("TC-34 exact v1 round trip, leap day, absent date and regular zero-minute shift", () => {
  const source = example();
  const before = structuredClone(source);
  assert.equal(encodeTransfer(source, today), text);
  assert.deepEqual(decodeTransfer(text), golden);
  assert.deepEqual(previewImport(text, target(), today), {
    datasetId: "target", revision: 4, today,
    writeDates: [today, "2028-02-29", "2028-03-02"], skipped: [],
  });
  assert.deepEqual(source, before);
  assert.equal(encodeTransfer(target(), today), JSON.stringify(empty));
  assert.deepEqual(decodeTransfer(JSON.stringify(empty)), empty);
  assert.deepEqual(previewImport(JSON.stringify(empty), source, today).writeDates, []);
});

test("TC-34 latest definitions only, history filtered, dense file IDs by original order across a year", () => {
  const past = "2028-12-30", end = "2028-12-31", next = "2029-01-01";
  const old = { ...golden.shifts[1], name: "旧短班", times: [{ at: "10:00" }] };
  let s = define(target(), "unused", { ...old, name: "未用", label: "未" });
  s = define(s, "c2", old);
  s = define(s, "c1", golden.shifts[2]);
  s = assign(assign(assign(s, next, "c2"), end, "c1"), past, "day");
  s = define(s, "c2", golden.shifts[1], "replaceShift", start + 1);
  const file = decodeTransfer(encodeTransfer(s, end));
  assert.deepEqual(file.shifts, golden.shifts.slice(1));
  assert.deepEqual(file.schedules, [{ date: end, shiftId: "c2" }, { date: next, shiftId: "c1" }]);
  assert.deepEqual(previewImport(JSON.stringify(file), target(), end).writeDates, [end, next]);
  assert.equal(encodeTransfer(s, "2029-01-02"), JSON.stringify(empty));
});

test("DEF-0702 structural variables, spreads, shared references and toJSON cannot leak into actual JSON", () => {
  const snapshot = example();
  const secret = "PRIVATE_MARKER";
  const extras = { ownerId: secret, permission: secret, datasetId: secret, toJSON: () => ({ secret }) };
  const nested = { at: "09:30", eligibleFrom: start, ...extras };
  const times = Object.assign([nested], extras);
  const variable = { ...snapshot.shifts[3], ...extras, times, history: [secret] };
  const input = {
    ...snapshot, ...extras, recoveryAt: start, settings: { ...settings, token: secret },
    shifts: snapshot.shifts.map(s => s.id === "local4" ? variable : { ...s, ...extras }),
    schedules: snapshot.schedules.map(s => ({ ...s, ...extras, minutes: s.shiftId === "local4" ? [nested] : [] })),
    records: [{ key: "checkin/2028-02-28/09:30", state: "unknown", reason: "RESULT_UNKNOWN", secret }],
  };
  const actual = encodeTransfer(input, today);
  assert.equal(typeof actual, "string");
  assert.deepEqual(JSON.parse(actual), golden);
  assert.ok(!actual.includes(secret));
  assert.doesNotMatch(actual, /local4|local5|ownerId|permission|settings|records|revision|eligibleFrom|history|archived/);
  assert.equal(nested.eligibleFrom, start);
});

test("TC-35 invalid syntax, unsupported versions, invalid calendar and incomplete references fail as a batch", () => {
  for (const raw of ["", "{", text + "[]", text + ",", "null", "[]", "false", null, {}, 1, new Uint8Array([255])]) {
    reject(raw);
  }
  reject(JSON.stringify({ ...golden, formatVersion: 2 }), "UNSUPPORTED_VERSION");
  for (const change of [
    f => f.format = "other", f => f.zone = "UTC", f => f.formatVersion = "1", f => f.formatVersion = 1.2,
    f => f.shifts = {}, f => f.schedules = null, f => f.shifts[0] = null, f => f.schedules[0] = [],
    f => f.schedules[0].date = "2027-02-29", f => f.schedules[0].date = "2027-2-01",
    f => f.schedules[1].date = today, f => f.schedules[2].shiftId = "ghost", f => f.schedules.pop(),
    f => f.shifts.push(f.shifts[1]), f => f.shifts[1].id = "rest", f => f.shifts[1].id = "day",
    f => f.shifts[0].id = "c3", f => f.shifts[0].kind = "late", f => f.shifts[1].kind = "other",
    f => f.shifts[0].times.push({ at: "00:00" }), f => f.shifts[1].times.push({ at: "09:30" }),
    f => f.shifts[1].times.push({ at: "08:30" }), f => f.shifts[1].times[0].at = "24:00",
    f => f.shifts[1].times = [null], f => f.shifts[1].times = ["07:00"], f => f.shifts[1].color = "red",
    f => f.shifts[1].label = " 训 ", f => f.shifts[1].name = " 培训 ", f => f.shifts[1].label = "三字标",
    f => f.shifts[1].name = "早".repeat(13), f => f.shifts[1].name = " ", f => f.shifts[1].label = "\u0000",
    f => f.shifts[1].label = "短\ud800", f => f.shifts[1].name = "\udfff", f => f.shifts[2].name = 2,
    f => { f.shifts[1].name = "e\u0301"; f.shifts[2].name = "é"; },
  ]) {
    const file = structuredClone(golden);
    change(file);
    reject(JSON.stringify(file));
  }
});

test("TC-35 non-integer versions cannot round to v1, including with an escaped field name", () => {
  const version = token => text.replace('"formatVersion":1', '"format\\u0056ersion" : ' + token);
  for (const token of ["1.00000000000000001", "0.99999999999999999", "100000000000000001e-17"]) {
    assert.equal(JSON.parse(version(token)).formatVersion, 1);
    reject(version(token));
  }
  for (const token of ["1", "1.0", "10e-1", "0.001e3"]) assert.deepEqual(decodeTransfer(version(token)), golden);
});

test("TC-35 every field required and no extensions at root, definition, minute or date, even on past rows", () => {
  for (const select of [f => f, f => f.shifts[1], f => f.shifts[1].times[0], f => f.schedules[0]]) {
    for (const key of Object.keys(select(golden))) {
      const file = structuredClone(golden);
      delete select(file)[key];
      reject(JSON.stringify(file));
    }
    for (const key of ["records", "ownerId", "eligibleFrom", "__proto__", "constructor", "extra"]) {
      const file = structuredClone(golden);
      file.schedules[0].date = "2027-01-01";
      Object.defineProperty(select(file), key, { value: "hidden", enumerable: true });
      reject(JSON.stringify(file));
    }
  }
  reject(JSON.stringify({ ...empty, records: [] }));
  assert.equal(encodeTransfer(example(), "2027-02-29").code, "INVALID_FILE");
  assert.equal(previewImport(text, target(), "2027-02-29").code, "INVALID_FILE");
});

test("TC-35 duplicates at every level including escaped equal keys, before last-value overwrite", () => {
  for (const [key, duplicate] of [
    ["zone", '"zone"'], ["shifts", '"sh\\u0069fts"'], ["label", '"\\u006cabel"'],
    ["at", '"a\\u0074"'], ["date", '"date"'], ["shiftId", '"shift\\u0049d"'],
  ]) {
    const raw = text.replace('"' + key + '":', duplicate + ' \n :null,"' + key + '":');
    assert.deepEqual(JSON.parse(raw), golden);
    reject(raw);
  }
});

test("ADR-27 accept five levels with brackets and escaped quotes in strings, reject deeper before parsing", t => {
  const f = structuredClone(golden);
  f.shifts[1].name = '短"\\[{]}{{{{';
  f.shifts[1].label = "👩‍💻短";
  const five = JSON.stringify(f);
  assert.deepEqual(decodeTransfer(five), f);
  const six = five.replace('"09:30"', '["09:30"]');
  const deep = "[".repeat(100000) + "]".repeat(100000);
  const duplicate = text.replace('"zone":', '"zone":"UTC","zone":');
  const parse = JSON.parse;
  t.mock.method(JSON, "parse", input => {
    assert.ok(input !== six && input !== deep && input !== duplicate, "whole-document parse occurred too early");
    return parse(input);
  });
  for (const raw of [six, deep, duplicate]) reject(raw);
});

test("ADR-27 UTF-8 limit includes whitespace, Chinese text and supplementary characters", () => {
  assert.equal(MAX_TRANSFER_BYTES, 1048576);
  const value = text.replace("短班", "早é𠮷");
  const padded = value.padEnd(value.length + MAX_TRANSFER_BYTES - Buffer.byteLength(value));
  assert.equal(Buffer.byteLength(padded), MAX_TRANSFER_BYTES);
  assert.equal(decodeTransfer(padded).shifts[1].name, "早é𠮷");
  assert.ok(padded.length + 1 < MAX_TRANSFER_BYTES);
  reject(padded + " ");
  reject(value.replace("早", "\ud800"));
});

test("ADR-27 export of five years and the exact byte limit, no truncation at one byte over", () => {
  const s = target();
  const first = { date: today, shiftId: "rest", updatedAt: start, minutes: [] };
  const minutes = s.shifts[0].times.map(({ at }) => ({ at, eligibleFrom: start }));
  const day = { date: addDays(today, 1), shiftId: "day", updatedAt: start, minutes };
  const schedules = [first, day];
  const encode = () => encodeTransfer({ ...s, schedules }, today);
  const initial = Buffer.byteLength(encode());
  const increment = Buffer.byteLength(JSON.stringify({ date: today, shiftId: "day" })) + 1;
  const count = Math.floor((MAX_TRANSFER_BYTES - initial) / increment);
  const padding = MAX_TRANSFER_BYTES - initial - count * increment;
  for (let i = 0; i < count; i++) {
    schedules.push({ ...(i < padding ? first : day), date: addDays(today, i + 2) });
    if (schedules.length === 1827) assert.equal(decodeTransfer(encode()).schedules.length, 1827);
  }
  const exact = encode();
  assert.equal(Buffer.byteLength(exact), MAX_TRANSFER_BYTES);
  assert.equal(decodeTransfer(exact).schedules.length, schedules.length);
  schedules[padding + 2] = { ...first, date: schedules[padding + 2].date };
  assert.deepEqual(encode(), { code: "INVALID_FILE" });
});

test("TC-36 PAST, REST and OCCUPIED precede conflicts, sorted preview leaves unlisted days intact", () => {
  const different = { ...golden.shifts[1], times: [{ at: "10:00" }] };
  let s = define(target(), "other", different);
  s = assign(assign(s, "2028-03-01", "day"), "2028-02-29", "rest");
  const before = structuredClone(s);
  assert.deepEqual(previewImport(text, s, today), {
    datasetId: "target", revision: 4, today, writeDates: ["2028-03-02"],
    skipped: [{ date: today, reason: "SHIFT_CONFLICT" }, { date: "2028-02-29", reason: "REST" }],
  });
  const mixed = structuredClone(golden);
  mixed.schedules.push({ date: "2028-03-01", shiftId: "c1" }, { date: "2028-02-27", shiftId: "c1" });
  mixed.schedules[1].shiftId = "c1";
  mixed.schedules.push({ date: "2028-03-03", shiftId: "rest" });
  mixed.schedules.reverse();
  assert.deepEqual(previewImport(JSON.stringify(mixed), s, today), {
    datasetId: "target", revision: 4, today, writeDates: ["2028-03-02", "2028-03-03"],
    skipped: [
      { date: "2028-02-27", reason: "PAST" }, { date: today, reason: "SHIFT_CONFLICT" },
      { date: "2028-02-29", reason: "REST" }, { date: "2028-03-01", reason: "OCCUPIED" },
    ],
  });
  assert.deepEqual(s, before);
});

test("TC-36 reuse by full definition, never by file ID, and skip changed built-ins", () => {
  const identical = define(target(), "another-id", golden.shifts[1]);
  assert.deepEqual(previewImport(text, identical, today).skipped, []);
  const sameId = define(target(), "c1", { ...golden.shifts[1], name: "其他", label: "他" });
  assert.deepEqual(previewImport(text, sameId, today).skipped, []);
  for (const patch of [{ name: "别名" }, { label: "别" }, { color: "blue" }, { times: [] }]) {
    const local = define(target(), "local-id", { ...golden.shifts[1], ...patch });
    assert.deepEqual(previewImport(text, local, today).skipped, [{ date: today, reason: "SHIFT_CONFLICT" }]);
  }
  const changed = define(identical, "rest", { ...golden.shifts[0], name: "调休" }, "replaceShift");
  assert.deepEqual(previewImport(text, changed, today).skipped, [{ date: "2028-02-29", reason: "SHIFT_CONFLICT" }]);
  const occupied = assign(changed, "2028-02-29", "rest");
  assert.equal(previewImport(text, occupied, today).skipped[0].reason, "REST");
});

test("TC-36 historical definitions do not block new ones and archived shifts cannot be revived", () => {
  const past = start - 86400000;
  const old = { ...golden.shifts[1], times: [] };
  let s = define(target(past), "old", old, "createShift", past);
  s = assign(s, "2028-02-27", "old", past);
  s = edit(s, { type: "deleteShift", id: "old" });
  assert.equal(s.shifts.at(-1).archived, true);
  assert.deepEqual(previewImport(text, s, today).skipped, []);
  assert.equal(encodeTransfer(s, today), JSON.stringify(empty));
  const newer = define(define(target(), "old", old), "old", golden.shifts[1], "replaceShift");
  assert.deepEqual(previewImport(text, newer, today).skipped, []);
});

test("TC-36 preview base changes require fresh calculation, even after a receipt-only revision", () => {
  const original = target();
  const preview = previewImport(text, original, today);
  assert.equal(matchesPreviewBase(preview, original, today), true);
  assert.equal(matchesPreviewBase(preview, { ...original, datasetId: "new" }, today), false);
  assert.equal(matchesPreviewBase(preview, { ...original, revision: 5 }, today), false);
  const changed = { ...assign(original, today, "day"), revision: 5 };
  assert.equal(matchesPreviewBase(preview, changed, today), false);
  assert.deepEqual(previewImport(text, changed, today).skipped, [{ date: today, reason: "OCCUPIED" }]);
  assert.equal(matchesPreviewBase(preview, original, "2028-02-29"), false);
  assert.deepEqual(previewImport(text, original, "2028-02-29").skipped, [{ date: today, reason: "PAST" }]);
  assert.deepEqual(original, target());
});

test("TC-34/36 in-memory round trip and reminder recomputation preserve local keys and commit-time eligibility", () => {
  const incoming = encodeTransfer(example(), today);
  const preview = previewImport(incoming, target(), today);
  assert.deepEqual(preview.writeDates, [today, "2028-02-29", "2028-03-02"]);
  const file = decodeTransfer(incoming);
  let s = target();
  const localIds = new Map([["rest", "rest"], ["c1", "local4"], ["c2", "local5"]]);
  for (const shift of file.shifts) {
    if (shift.kind === "custom") s = define(s, localIds.get(shift.id), shift);
  }
  for (const row of file.schedules) {
    if (preview.writeDates.includes(row.date)) s = assign(s, row.date, localIds.get(row.shiftId));
  }
  const committed = { ...s, revision: 5 };
  assert.equal(encodeTransfer(committed, today), incoming);
  const plan = projectPlan(committed, start);
  assert.deepEqual(computeReminders(plan, [], start), {
    due: [], excluded: [], nextAt: dueAt, nextCheckinAt: dueAt,
  });
  const key = "checkin/2028-02-28/09:30";
  assert.equal(computeReminders(plan, [], dueAt).due[0].key, key);
  const before = structuredClone(committed);
  assert.deepEqual(previewImport(incoming, committed, today), {
    datasetId: "target", revision: 5, today, writeDates: [],
    skipped: [{ date: today, reason: "OCCUPIED" }, { date: "2028-02-29", reason: "REST" },
      { date: "2028-03-02", reason: "OCCUPIED" }],
  });
  assert.deepEqual(committed, before);
  assert.deepEqual(computeReminders(projectPlan(committed, dueAt), [key], dueAt).excluded, [{ key, reason: "PROCESSED" }]);
  const later = computeReminders(projectPlan(example(dueAt), dueAt), [], dueAt);
  assert.deepEqual(later.excluded, [{ key, reason: "NOT_EFFECTIVE" }]);
  assert.equal(later.nextAt, Date.parse("2028-02-28T20:00:00+08:00"));
  assert.equal(later.nextCheckinAt, null);
});
