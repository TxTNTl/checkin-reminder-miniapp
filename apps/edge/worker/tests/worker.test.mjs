import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { initialSnapshot, validSnapshot } from "../../../../dist/t17/apps/edge/store/snapshot.js";
import { protectsLedger } from "../../../../dist/t17/apps/edge/store/ledger.js";
import { editRoster } from "../../../../dist/t17/packages/core/index.js";
import { Controller } from "../../../../dist/t17/apps/edge/worker/controller.js";
import { connect } from "../../../../dist/t17/apps/edge/worker/edge.js";
import { Queue } from "../../../../dist/t17/apps/edge/worker/queue.js";

const day = "2026-12-18";
const key = minute => "checkin/" + day + "/" + minute;
const at = t => Date.parse(day + "T" + t + "+08:00");
const A = key("08:00"), B = key("08:03"), C = key("08:06");
const binding = { datasetId: "demo", sessionId: "session", windowId: 42 };
const shift = times => ({ type: "replaceShift", id: "late", name: "晚班", label: "晚", color: "orange",
  times: times.map(at => ({ at })) });
const assign = (date, shiftId = "rest") => ({ type: "assignDate", date, shiftId });

function rig(times = ["08:00", "08:03", "08:06", "09:00"], mode = "system") {
  const f = { now: at("07:00"), calls: [], writes: [], windows: [], alarm: null, alarms: [], playing: [],
    data: initialSnapshot("demo", at("07:00")), grant: "granted", changes: [] };
  f.data.settings.checkinMode = mode;
  function setup(intent) {
    const { shifts, schedules } = editRoster(f.data, intent, f.now);
    Object.assign(f.data, { shifts, schedules });
    assert.ok(validSnapshot(f.data));
  }
  setup(shift(times));
  setup(assign(day, "late"));
  f.setup = setup;
  const store = {
    async read() {
      if (f.readError) return { code: f.readError };
      return f.data ? { code: "READY", snapshot: structuredClone(f.data) } : { code: "UNINITIALIZED" };
    },
    async initialize(id) {
      if (f.data) return { code: "CONFLICT" };
      f.data = initialSnapshot(id, f.now);
      return { code: "COMMITTED", snapshot: f.data };
    },
    async commit(base, change) {
      const before = f.data;
      if (base.datasetId !== before.datasetId || base.revision !== before.revision) return { code: "CONFLICT" };
      const patch = change(structuredClone(before), f.now);
      if (patch.code) return patch;
      const next = { ...before, ...patch };
      if (next.recoveryAt === null) delete next.recoveryAt;
      if (JSON.stringify(next) === JSON.stringify(before)) return { code: "UNCHANGED", snapshot: before };
      next.revision++;
      assert.ok(validSnapshot(next), JSON.stringify(next));
      assert.ok(protectsLedger(before.records, next.records, before.revision));
      const inject = await f.inject?.(next, before);
      if (inject && inject !== "lost") return { code: inject };
      f.changes.push(next);
      f.data = next;
      return inject ? { code: "WRITE_UNKNOWN" } : { code: "COMMITTED", snapshot: next };
    },
  };
  f.api = {
    permission: async () => f.grant, inspect: async () => f.presence ?? "present",
    prepareWindow: async () => true, refresh() {},
    async popup(datasetId, existing) {
      f.calls.push("popup");
      if (f.popupResult) return f.popupResult;
      const id = existing ?? { ...binding, sessionId: f.windows.length ? "new" : "session" };
      f.windows.push(id.sessionId);
      return { ...id, action: existing ? "merged" : "created" };
    },
    async notify(_, row) { f.calls.push(row); return "accepted"; },
    async preview() { return "accepted"; }, async locate(d) { f.target = d; },
  };
  f.port = {
    async get() { return f.alarm; },
    async replace(time) { f.alarms.push(time); f.alarm = time; },
  };
  f.start = () => f.worker = new Controller(new Queue(store), f.api, f.port, () => f.now, 80);
  f.start();
  f.run = async t => { f.now = typeof t === "number" ? t : at(t); await f.worker.wake(); };
  f.request = (msg, source = "app") => f.worker.request(msg, async () => source);
  f.edit = value => f.request({ datasetId: "demo", baseRevision: f.data.revision,
    ...(value.type ? { type: "editRoster", intent: value } : { type: "editSettings", patch: value }) });
  f.row = k => f.data.records.find(r => r.key === k);
  f.receipt = (k, result, revision = f.row(k).revision) => f.request({
    ...binding, key: k, claimRevision: revision, ...(result ? { type: "sound", result } : { type: "rendered" }),
  }, binding);
  f.play = async k => {
    if ((await f.receipt(k)).play === true) {
      f.playing.push(k);
      return f.receipt(k, "played");
    }
  };
  f.confirm = (keys, type = "confirm") => f.request({ ...binding, type, keys }, binding);
  return f;
}

test("trusted install only, lost DB and corruption do not initialize", async () => {
  const f = rig();
  f.data = null;
  await f.worker.installed("update");
  assert.equal(f.data, null);
  await f.worker.installed("install");
  assert.ok(f.data.datasetId && f.data.revision === 0);
  f.readError = "CORRUPT";
  await f.run("20:00");
  assert.equal(f.worker.warning, "CORRUPT");
  assert.deepEqual(f.calls, []);
});

test("DEF-1103 past and old versions immutable, strict fields and sources", async () => {
  const f = rig();
  const original = structuredClone(f.data);
  f.now += 86400000;
  assert.equal((await f.edit(assign(day))).code, "READ_ONLY_DATE");
  for (const v of [{ ...assign(day), minutes: [] }, { checkinFrom: 0 }, { records: [] }, {}, { missingAt: "21:00" }])
    assert.equal((await f.edit(v)).code, "INVALID_MESSAGE");
  assert.equal((await f.request({ ...original, type: "editRoster" })).code, "INVALID_MESSAGE");
  assert.equal((await f.request({ type: "nativeClose" }, null)).code, "UNTRUSTED");
  assert.deepEqual(f.data, original);
  assert.equal((await f.edit(shift(["11:00"]))).code, "APPLIED");
  assert.deepEqual(f.data.schedules, original.schedules);
  assert.ok(original.shifts.every(old => f.data.shifts.includes(old) ||
    f.data.shifts.some(s => JSON.stringify(s) === JSON.stringify(old))));
});

for (const offset of [600000, 600001]) test("TC-27 late " + offset, async () => {
  const f = rig();
  await f.run(at("08:00") + offset);
  assert.deepEqual(f.calls.map(r => r.key), offset === 600000 ? [A, B, C] : [B, C]);
  assert.equal(f.alarm, at("09:00"));
  f.start();
  await Promise.all([f.worker.wake(), f.worker.wake()]);
  assert.equal(f.calls.length, offset === 600000 ? 3 : 2);
});

for (const [t, final, reason] of [["08:00", at("08:00") + 600001, "TOO_LATE"],
  ["23:59", at("00:00") + 86400000, "DAY_ENDED"]]) {
  test("last call check " + reason, async () => {
    const f = rig([t]);
    f.data.settings.missingEnabled = false;
    f.data.settings.missingFrom = null;
    f.api.permission = async () => { f.now = final; return "granted"; };
    await f.run(t);
    assert.equal(f.row(key(t)).reason, reason);
    assert.equal(f.calls.length, 0);
    assert.equal(f.alarm, null);
  });
}

for (const [flag, t] of [["checkinEnabled", "08:00"], ["missingEnabled", "20:00"]]) {
  for (const delta of [-1, 0, 1]) test(flag + " effective " + delta, async () => {
    const f = rig(["08:00"]);
    assert.equal((await f.edit({ [flag]: false })).code, "APPLIED");
    f.now = at(t) + delta;
    const r = await f.edit({ [flag]: true });
    assert.equal(r.settings[flag.replace("Enabled", "From")], f.now);
    await f.run(at(t) + 1);
    assert.equal(f.calls.length, delta < 0 ? 1 : 0);
  });
}

test("TC-08,10,11 repeated wake, future points, permission repair", async () => {
  const f = rig(["08:00", "17:00", "19:00", "23:00"]);
  f.grant = "denied";
  await f.run("08:00");
  assert.equal(f.row(A).reason, "NO_GRANT");
  f.grant = "granted";
  for (const t of ["08:01", "17:00", "17:00", "19:00", "20:00", "23:00"]) await f.run(t);
  assert.deepEqual(f.calls.map(r => r.minute), ["17:00", "19:00", undefined, "23:00"]);
  await f.edit({ checkinMode: "popup" });
  await f.run("23:01");
  assert.equal(f.calls.length, 4);
});

test("last review catches edit committed during permission lookup", async () => {
  const f = rig();
  f.api.permission = async () => { await f.edit(assign(day)); return "granted"; };
  await f.run("08:00");
  assert.equal(f.row(A).reason, "REMOVED");
  assert.equal(f.calls.length, 0);
  assert.equal(f.alarm, at("20:00"));
});

for (const kind of ["none", "partial", "filled"]) test("five days " + kind, async () => {
  const f = rig([]);
  for (const d of [19, 20, 21, 22, 23]) if (kind === "none" || (d !== 20 && d !== 22))
    f.setup(assign("2026-12-" + d));
  f.api.permission = async () => {
    await f.edit(assign("2026-12-20"));
    if (kind === "filled") await f.edit(assign("2026-12-22"));
    return "granted";
  };
  await f.run("20:00");
  const row = f.data.records[0];
  if (kind === "partial") {
    assert.equal(row.missingCount, 1);
    assert.equal(f.calls[0].targetDate, "2026-12-22");
  } else {
    assert.equal(row.reason, kind === "filled" ? "FILLED" : "NO_GAP");
    assert.equal(row.missingCount, 0);
    assert.equal(f.calls.length, 0);
  }
  await f.edit({ type: "clearDate", date: "2026-12-19" });
  await f.run("23:59");
  assert.equal(f.data.records.length, 1);
});

test("TC-39 same minute separate channels, no second channel after timeout", async () => {
  const f = rig(["20:00"], "popup");
  f.popupResult = new Promise(() => {});
  await f.run("20:05");
  assert.equal(f.row(key("20:00")).state, "unknown");
  await f.edit({ checkinMode: "system" });
  await f.run("20:06");
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1].kind, "missing");
});

test("unknown commit no call, stable cold read never takes over claim", async () => {
  const f = rig();
  f.inject = () => "lost";
  await f.run("08:00");
  assert.equal(f.row(A).state, "claimed");
  f.start();
  f.inject = undefined;
  await f.run("08:01");
  assert.equal(f.calls.length, 0);
  await f.run("08:03");
  assert.deepEqual(f.calls.map(r => r.key), [B]);
});

test("QA-03 failed claim consumes one durable recovery across generations", async () => {
  const f = rig();
  f.inject = next => next.records.some(r => r.key === A) ? "WRITE_FAILED" : undefined;
  await f.run("08:00");
  assert.equal(f.data.recoveryAt, at("08:01"));
  assert.equal(f.alarm, at("08:01"));
  f.start();
  f.alarm = null;
  await f.run("08:01");
  assert.equal(f.alarm, at("08:03"));
  assert.equal(f.data.recoveryAt, at("08:01"));
  assert.equal(f.calls.length, 0);
  f.inject = undefined;
  await f.run("08:03");
  assert.equal(f.data.recoveryAt, undefined);
  assert.deepEqual(f.calls.map(r => r.key), [A, B]);
  assert.equal(f.alarms.filter(t => t === at("08:01")).length, 1);
});

test("DEF-0703 claim revision, source, sound, exact set and read-only verification", async () => {
  const f = rig(undefined, "popup");
  await f.run("08:00");
  await f.play(A);
  f.start();
  await f.run("08:03");
  const version = f.data.revision;
  assert.equal((await f.receipt(B, null, version)).code, "STALE");
  assert.equal((await f.confirm([A, A, B])).code, "INVALID_MESSAGE");
  assert.equal((await f.confirm([])).code, "INVALID_MESSAGE");
  assert.equal((await f.request({ ...binding, type: "confirm", keys: [A, B] },
    { ...binding, windowId: 43 })).code, "STALE");
  assert.equal(f.data.revision, version);
  assert.equal((await f.receipt(B)).play, true);
  assert.equal((await f.receipt(B)).play, false);
  const [sound, ack] = await Promise.all([f.receipt(B, "played"), f.confirm([B, A])]);
  assert.equal(sound.code, "APPLIED");
  assert.equal(ack.code, "APPLIED");
  assert.equal(f.row(B).popup.sound, "played");
  assert.equal((await f.confirm([A, B])).code, "STALE");
  assert.equal((await f.confirm([A, B], "verifyConfirm")).code, "CONFIRMED");
  assert.equal((await f.receipt(B, "blocked")).code, "STALE");
  assert.equal(f.data.revision, version + 3);
  await f.run("08:06");
  assert.equal(f.row(C).popup.sessionId, "new");
  assert.equal(f.alarm, at("09:00"));
});

test("T06-R2-01 native and unverified in one commit, reused window cannot dismiss new session", async () => {
  const f = rig(undefined, "popup");
  await f.run("08:00");
  await f.play(A);
  await f.run("08:03");
  const before = f.data.revision;
  f.presence = "absent";
  assert.deepEqual(await f.worker.removed(42), [{ key: A, dismissal: "native" }, { key: B, dismissal: "unverified" }]);
  assert.equal(f.data.revision, before + 1);
  f.presence = "present";
  await f.run("08:06");
  assert.deepEqual(await f.worker.removed(42), []);
  assert.equal(f.row(C).popup.dismissal, "open");
});

test("confirmation lost, unknown verification preserves open list until verified", async () => {
  const f = rig(undefined, "popup");
  await f.run("08:00");
  f.inject = () => "lost";
  assert.equal((await f.confirm([A])).code, "WRITE_UNKNOWN");
  f.readError = "WRITE_UNKNOWN";
  assert.equal((await f.confirm([A], "verifyConfirm")).code, "UNKNOWN");
  f.readError = undefined;
  assert.equal((await f.confirm([A], "verifyConfirm")).code, "CONFIRMED");
});

for (const order of ["write", "delay"]) test("QA-06 " + order, async () => {
  const f = rig(undefined, "popup");
  await f.run("08:00");
  await f.play(A);
  await f.run("08:03");
  const gate = Promise.withResolvers(), started = Promise.withResolvers();
  f.inject = async next => {
    if (next.records.find(r => r.key === B)?.popup?.sound === "played") {
      started.resolve();
      await gate.promise;
    }
  };
  const sound = f.play(B);
  await started.promise;
  const add = () => f.edit(shift(["08:00", "08:03", "08:06", "08:07", "09:00"]));
  let request = order === "write" ? add() : null;
  async function until(predicate, tries = 6) {
    for (let i = 0; i < tries; i++) {
      if (await predicate(structuredClone(f.data)) === true) return;
      await delay(1);
    }
    throw new Error("negative timeout");
  }
  const played = async s => s.records.find(r => r.key === B)?.popup?.sound === "played";
  try {
    await assert.rejects(until(played), /negative timeout/);
    assert.equal(f.row(B).popup.sound, "attempted");
    gate.resolve();
    await sound;
    await until(played);
    if (!request) request = add();
    assert.equal((await request).code, order === "write" ? "CONFLICT" : "APPLIED");
    if (order === "write") assert.equal((await add()).code, "APPLIED");
    await f.run("08:06");
    await f.play(C);
    const version = f.data.revision;
    assert.equal((await f.confirm([A, B])).code, "STALE");
    assert.equal(f.data.revision, version);
    const list = await f.request({ op: "list" }, binding);
    assert.deepEqual(list.items.map(i => i.key), [A, B, C]);
    assert.deepEqual(f.playing, [A, B, C]);
    assert.deepEqual(f.windows, ["session", "session", "session"]);
    assert.equal(f.alarm, at("08:07"));
  } catch (e) {
    console.error({ stack: e.stack, data: f.data, changes: f.changes, alarm: f.alarm, windows: f.windows, playing: f.playing });
    throw e;
  } finally { gate.resolve(); }
});

for (const release of ["success", "failure", "lost", "silent after guards", "beyond window"]) {
  const over = release === "beyond window";
  const oldTime = over ? "08:15" : "08:05";
  test("T06-R2-02 old " + oldTime + ", new 08:03, " + release, async () => {
    const f = rig([oldTime, "09:00"]);
    const entered = Promise.withResolvers(), held = Promise.withResolvers();
    let old = true;
    f.port.replace = async when => {
      f.alarms.push(when);
      if (old) {
        old = false;
        entered.resolve();
        await held.promise;
        if (release === "failure") throw Error("denied");
        f.alarm = when;
        if (release !== "success") return new Promise(() => {});
      } else f.alarm = when;
    };
    const first = f.worker.wake();
    await entered.promise;
    f.start();
    assert.equal((await f.edit(shift(["08:03", "09:00"]))).code, "APPLIED");
    await f.worker.wake();
    assert.equal(f.alarm, at("08:03"));
    if (over || release === "silent after guards") await delay(220);
    held.resolve();
    await first;
    await delay(110);
    assert.equal(f.data.recoveryAt, undefined);
    assert.deepEqual(f.data.records, []);
    assert.equal(f.calls.length, 0);
    if (over || release === "silent after guards") {
      // Known platform limitation. Both readbacks completed before the silent mutation.
      assert.equal(f.alarm, at(oldTime));
      console.log("LIMIT: silent overwrite after both guards, callback " + oldTime + " instead of 08:03");
    } else assert.equal(f.alarm, at("08:03"));
    const actual = f.alarm;
    f.alarm = null;
    await f.run(actual);
    if (over) {
      assert.equal((await f.request({ op: "view" })).view.missed, true);
      await f.worker.wake();
      assert.equal(f.row(B), undefined);
      assert.deepEqual(f.calls, []);
    } else {
      assert.deepEqual(f.calls.map(r => r.key), [B]);
      assert.equal(f.row(B).calledAt, actual);
    }
    assert.equal(f.alarm, at("09:00"));
    assert.equal(f.alarms.some(t => t === at("08:01") || t === at("08:02")), false);
  });
}

test("QA-03 earlier normal alarm, no added recovery, persistent alarm failure visible", async () => {
  const f = rig(["08:00", "08:01"]);
  f.inject = () => "WRITE_FAILED";
  await f.run("08:00");
  assert.equal(f.alarm, at("08:01"));
  assert.equal(f.data.recoveryAt, undefined);
  f.inject = undefined;
  f.port.replace = async () => { throw Error("alarm failure"); };
  await f.run("08:01");
  assert.equal((await f.request({ op: "view" })).view.warning, "ALARM_FAILED");
  assert.deepEqual(f.calls.map(r => r.minute), ["08:00", "08:01"]);
});

test("late result only refines original unknown, no replay after switching mode", async () => {
  const f = rig();
  const pending = Promise.withResolvers();
  f.api.notify = async (_, row) => { f.calls.push(row.key); return pending.promise; };
  await f.run("08:00");
  assert.equal(f.row(A).state, "unknown");
  await f.edit({ checkinMode: "popup" });
  await f.run("08:03");
  pending.resolve("accepted");
  await delay(5);
  assert.equal(f.row(A).state, "accepted");
  assert.equal(f.row(A).calledAt, at("08:00"));
  assert.equal(f.row(B).popup.dismissal, "open");
  assert.deepEqual(f.calls, [A, "popup"]);
});

test("new merge in progress serializes confirm; stale sound cannot overwrite", async () => {
  const f = rig(undefined, "popup");
  await f.run("08:00");
  await f.receipt(A);
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  f.api.popup = async () => { entered.resolve(); await release.promise; return { ...binding, action: "merged" }; };
  const second = f.run("08:03");
  await entered.promise;
  const stale = f.confirm([A]);
  release.resolve();
  await second;
  assert.equal((await stale).code, "STALE");
  assert.equal((await f.receipt(A, "blocked")).code, "APPLIED");
  assert.equal((await f.receipt(A, "played")).code, "INVALID_STATE");
  assert.equal(f.row(B).popup.dismissal, "open");
  assert.equal(f.row(A).popup.sound, "blocked");
});

test("pause after unknown concurrent edit invalidates prepared send", async () => {
  const f = rig();
  f.api.permission = async () => {
    f.inject = () => "lost";
    assert.equal((await f.edit({ popupSound: false })).code, "WRITE_UNKNOWN");
    f.inject = undefined;
    return "granted";
  };
  await f.run("08:00");
  assert.equal(f.row(A).state, "claimed");
  assert.equal(f.calls.length, 0);
});

test("TC-42 sound off, rejected window, next point independent", async () => {
  const f = rig(undefined, "popup");
  await f.edit({ popupSound: false });
  f.popupResult = "failed";
  await f.run("08:00");
  assert.equal(f.row(A).reason, "REJECTED");
  f.popupResult = null;
  await f.run("08:03");
  assert.equal((await f.receipt(B)).play, false);
  assert.equal(f.row(B).popup.sound, "off");
  assert.equal(f.alarm, at("08:06"));
});

test("TC-10 unchanged minute retained, newly re-added minute ineligible, new future minute eligible", async () => {
  const f = rig(["08:00"]);
  f.now = at("08:00");
  assert.equal((await f.edit(shift(["08:00", "08:05"]))).code, "APPLIED");
  await f.worker.wake();
  assert.equal(f.data.schedules[0].minutes[0].eligibleFrom, at("07:00"));
  await f.edit({ type: "clearDate", date: day });
  await f.edit(assign(day, "late"));
  assert.equal(f.data.schedules[0].minutes[0].eligibleFrom, at("08:00"));
  await f.run("08:05");
  assert.deepEqual(f.calls.map(r => r.minute), ["08:00", "08:05"]);
});

test("TC-09,12,14 silent rest with last gap only, next day independent", async () => {
  const f = rig();
  for (let i = 18; i <= 22; i++) f.setup(assign("2026-12-" + i));
  await f.run("19:59");
  assert.equal(f.calls.length, 0);
  await f.run("20:00");
  assert.equal(f.calls[0].targetDate, "2026-12-23");
  assert.equal(f.calls[0].missingCount, 1);
  await f.run(at("20:00") + 86400000);
  assert.equal(f.calls[1].missingCount, 2);
});

test("TC-16 cross-year target and stale dataset click", async () => {
  const f = rig([]);
  f.now = Date.parse("2026-12-29T07:00:00+08:00");
  for (const d of ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]) f.setup(assign(d));
  await f.run(f.now + 13 * 3600000);
  assert.equal(f.calls[0].targetDate, "2027-01-03");
  await f.worker.clicked("business/old/missing/2026-12-29");
  assert.equal(f.target, undefined);
  const before = structuredClone(f.data);
  await f.worker.clicked("business/demo/missing/2026-12-29");
  assert.equal(f.target, "2027-01-03");
  assert.deepEqual(f.data, before);
});

test("TC-27 missed yesterday stays local with no retrospective insertion", async () => {
  const f = rig(["23:59"]);
  await f.run(at("00:00") + 86400000);
  assert.equal((await f.request({ op: "view" })).view.missed, true);
  assert.equal(f.data.records.length, 0);
  assert.equal(f.calls.length, 0);
});

test("QA-03 loss of recovery alarm never recreates it", async () => {
  const f = rig();
  f.inject = n => n.records.length ? "WRITE_FAILED" : undefined;
  await f.run("08:00");
  f.alarm = null;
  f.start();
  await f.run("08:00:30");
  assert.equal(f.alarm, at("08:03"));
  assert.equal(f.data.recoveryAt, at("08:01"));
  assert.equal(f.alarms.filter(t => t === at("08:01")).length, 1);
});

test("missing day ends during permission lookup, preview isolated, unknown permission blocks", async () => {
  const f = rig(["08:00"]);
  f.grant = "unknown";
  const before = structuredClone(f.data);
  assert.equal((await f.request({ op: "preview", mode: "popup", sound: false })).code, "accepted");
  assert.deepEqual(f.data, before);
  assert.equal(f.alarm, null);
  await f.run("08:00");
  assert.equal(f.row(A).reason, "PERMISSION_UNKNOWN");
  f.api.permission = async () => { f.now = at("00:00") + 86400000; return "granted"; };
  await f.run("23:59");
  assert.equal(f.data.records[1].reason, "DAY_ENDED");
  assert.equal(f.calls.length, 0);
});

test("pending system call does not block the other category or overwrite later edits", async () => {
  const f = rig(["20:00"]);
  const held = Promise.withResolvers();
  const both = Promise.withResolvers();
  f.api.notify = async (_, row) => {
    f.calls.push(row.key);
    if (row.kind === "checkin") return held.promise;
    both.resolve();
    return "accepted";
  };
  const run = f.run("20:00");
  await both.promise;
  assert.equal(f.row(key("20:00")).state, "claimed");
  const edit = await f.edit({ checkinMode: "popup" });
  assert.equal(edit.code, "APPLIED");
  assert.equal(edit.mayStillReceive, true);
  held.resolve("accepted");
  await run;
  assert.equal(f.data.settings.checkinMode, "popup");
  assert.deepEqual(f.calls, [key("20:00"), "missing/" + day]);
  assert.ok(f.data.records.every(r => r.channel === "system" && r.state === "accepted"));
});

test("DEF-1701 transport metadata, duplicate contexts and queued toolbar replacement", async () => {
  const origin = "chrome-extension://fixture";
  const url = origin + "/index.html";
  const sender = { id: "fixture", origin, url };
  const panel = { documentOrigin: origin, documentUrl: url, frameId: 0, contextId: "a",
    contextType: "POPUP", tabId: -1, windowId: -1, documentId: "old" };
  const event = { addListener() {} };
  let handle, contexts, grants = 0;
  connect({
    runtime: {
      id: "fixture", getURL: path => origin + "/" + path,
      getContexts: async () => contexts.shift() ?? [],
      onInstalled: event, onStartup: event, onMessage: { addListener(fn) { handle = fn; } },
    },
    windows: { onRemoved: event }, alarms: { onAlarm: event },
    notifications: { onClicked: event, async getPermissionLevel() { grants++; return "granted"; } },
  });
  const request = (change, first = [panel], second = first) => {
    contexts = [first, second];
    return new Promise(resolve => handle({ op: "permission" }, { ...sender, ...change }, resolve));
  };
  for (const fake of [{ id: "foreign" }, { origin: "null" }, { origin: undefined }, { tab: { id: 3 } },
    { frameId: 0 }, { frameId: 1 }, { url: url + "?date=2031-06-01" }, { documentId: "stale" },
    { documentLifecycle: "cached" }]) assert.equal((await request(fake)).code, "UNTRUSTED");
  for (const docs of [[], [panel, panel], [panel, { ...panel, frameId: 3 }], [{ ...panel, frameId: 9 }],
    [{ ...panel, documentOrigin: "null" }], [{ ...panel, documentUrl: url + "#fake" }],
    [{ ...panel, contextType: "SIDE_PANEL" }], [{ ...panel, tabId: 1 }], [{ ...panel, contextId: "" }]]) {
    assert.equal((await request({}, docs)).code, "UNTRUSTED");
  }
  for (const replacement of [[], [{ ...panel, contextId: "b" }], [{ ...panel, documentId: "new" }]])
    assert.equal((await request({}, [panel], replacement)).code, "UNTRUSTED");
  assert.equal(grants, 0);
  assert.equal((await request({})).code, "READY");
  assert.equal(grants, 1);
});

test("DEF-1702 view clock is the projection clock on read, commit and no-op", async () => {
  const f = rig();
  let ticks = at("07:59:59.990");
  Object.defineProperty(f, "now", { get: () => ticks++ });
  const read = await f.request({ op: "view" });
  assert.equal(read.view.asOf, at("07:59:59.990"));
  assert.equal(read.view.nextCheckinAt, at("08:00"));
  await f.worker.wake();
  ticks = at("08:30");
  f.inject = () => { ticks = at("23:59:59.999"); };
  const saved = await f.edit({ popupSound: false });
  assert.equal(saved.code, "APPLIED");
  assert.equal(saved.view.asOf, at("23:59:59.999"));
  assert.equal(saved.view.today, day);
  assert.equal(saved.view.nextCheckinAt, null);
  await f.worker.wake();
  const noChange = await f.edit({ popupSound: false });
  assert.equal(noChange.code, "UNCHANGED");
  assert.equal(noChange.view.today, "2026-12-19");
  assert.ok(noChange.view.asOf >= at("00:00") + 86400000 && noChange.view.asOf < ticks);
});
