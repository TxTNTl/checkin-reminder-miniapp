// 仅用 Node 内置模块和内存适配器，不会加载浏览器或发出系统通知。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { beijing, parseMinute, minute } from "./extension/rules.js";
import { alarmName, createScheduler } from "./extension/scheduler.js";

const day = "2026-12-18T";
const at = time => parseMinute(day + time);

function lab() {
  const s = {
    now: at("07:00"), level: "granted", calls: [], tabs: [], active: {},
    alarm: undefined, data: {}, write: () => {}
  };
  const api = {
    runtime: { getURL: file => "local/" + file },
    tabs: { create: async ({ url }) => s.tabs.push(url) },
    storage: { local: {
      get: async () => structuredClone(s.data),
      set: async data => {
        s.write(data.t29);
        s.data = structuredClone(data);
      },
      remove: async key => { delete s.data[key]; }
    } },
    alarms: {
      get: async () => s.alarm,
      create: async (name, { when }) => {
        assert.equal(name, alarmName);
        if (!s.drop) s.alarm = { name, scheduledTime: when };
      },
      clear: async () => { s.alarm = undefined; }
    },
    notifications: {
      getPermissionLevel: async () => {
        if (s.level === "error") throw new Error("permission");
        return s.level;
      },
      create: async (id, options) => {
        s.calls.push({ id, options, state: s.records().find(e => e.key === id)?.state });
        if (s.loseReceipt) throw new Error("no receipt");
        s.active[id] = true;
        return id;
      },
      getAll: async () => ({ ...s.active }),
      clear: async id => { delete s.active[id]; }
    }
  };
  s.restart = () => { s.send = createScheduler(api, () => s.now); };
  s.restart();
  s.add = (time, kind = "checkin") => s.send({ source: "add", kind, value: day + time });
  s.wake = (source = "alarm") => s.send({ source });
  s.records = () => s.data.t29.events;
  s.states = () => s.records().map(e => e.state);
  return s;
}

test("TC-22 北京固定偏移、日历往返与非法输入", () => {
  assert.equal(at("00:00"), Date.parse("2026-12-17T16:00Z"));
  assert.equal(at("08:00"), Date.parse("2026-12-18T00:00Z"));
  assert.equal(beijing(at("00:00") - 1), "2026-12-17T23:59:59.999");
  assert.equal(beijing(parseMinute("2028-02-29T23:59") + minute), "2028-03-01T00:00:00.000");
  for (const value of ["2026-02-29T12:00", day + "24:00", day + "08:60", day + "08:00:01", null]) {
    assert.throws(() => parseMinute(value));
  }
});

test("仅新增未来分钟，禁止重复、未知类型及非 20:00 检查", async () => {
  const s = lab();
  await s.add("08:00");
  for (const args of [["06:59"], ["07:00"], ["08:00"], ["09:00","missing"], ["09:00","test"]]) {
    await assert.rejects(s.add(...args));
  }
  assert.equal(s.records().length, 1);
});

test("TC-26/33 冷启动修复缺失或错误闹钟，相邻分钟不提前且不丢下一点", async () => {
  const s = lab();
  await s.add("08:01");
  await s.add("08:00");
  for (const bad of [undefined, { scheduledTime: 123 }]) {
    s.alarm = bad;
    s.restart();
    await s.wake("load");
    assert.equal(s.alarm.scheduledTime, at("08:00"));
  }
  s.now = at("08:00") - 1;
  await s.wake();
  assert.equal(s.calls.length, 0);
  s.now++;
  await s.wake();
  assert.equal(s.alarm.scheduledTime, at("08:01"));
  s.now += minute + 333;
  await s.wake();
  assert.equal(s.alarm, undefined);
  assert.deepEqual(s.states(), ["accepted", "accepted"]);
  assert.equal(s.records()[1].delay, 333);
  assert.equal(s.records()[1].called, s.now);
  assert.match(s.calls[1].options.message, /08:01/);
});

test("TC-24 并发回调、启动与重开 20 轮，每键只在持久认领后调用一次", async () => {
  for (let i = 0; i < 20; i++) {
    const s = lab();
    await s.add("08:00");
    s.now = at("08:00");
    await Promise.all(["load", "alarm", "startup", "inspect", "alarm"].map(s.wake));
    s.restart();
    await s.wake("startup");
    assert.deepEqual(s.calls.map(c => c.state), ["claimed"]);
  }
});

for (const [offset, count] of [[300000, 2], [600000, 2], [600001, 1], [601000, 1], [660000, 1]]) {
  test("TC-25/27 恢复偏差 " + offset + " ms，逐点判断", async () => {
    const s = lab();
    await s.add("08:00");
    await s.add("08:03");
    await s.add("09:00");
    s.now = at("08:00") + offset;
    s.alarm = undefined;
    s.restart();
    await s.wake("startup");
    await s.wake();
    assert.equal(s.calls.length, count);
    assert.deepEqual(s.states(), [count === 2 ? "accepted" : "expired", "accepted", "pending"]);
    assert.equal(s.alarm.scheduledTime, at("09:00"));
  });
}

test("TC-27 20:00 两类独立，当天检查可延迟，跨午夜两类都过期", async () => {
  for (const [time, expected] of [
    [at("20:00"), ["accepted", "accepted", "pending"]],
    [at("21:00"), ["expired", "accepted", "pending"]],
    [at("23:59") + minute, ["expired", "expired", "expired"]]
  ]) {
    const s = lab();
    await s.add("20:00");
    await s.add("20:00", "missing");
    await s.add("23:59");
    s.now = time;
    await s.wake();
    await s.wake();
    assert.deepEqual(s.states(), expected);
    assert.equal(s.calls.length, expected.filter(x => x === "accepted").length);
  }
});

test("TC-17 拒绝或查权异常不调用，恢复只影响未来", async () => {
  const s = lab();
  for (const time of ["08:00", "08:01", "08:02"]) await s.add(time);
  s.now = at("08:00");
  for (const level of ["denied", "error", "granted"]) {
    s.level = level;
    await s.wake();
    s.now += minute;
  }
  assert.deepEqual(s.states(), ["failed", "failed", "accepted"]);
  assert.equal(s.calls.length, 1);
});

test("TC-24 认领写入失败，不调用，恢复闹钟补查", async () => {
  const s = lab();
  await s.add("08:00");
  s.now = at("08:00");
  s.write = run => {
    if (run.events[0].state === "claimed") throw new Error("storage");
  };
  await assert.rejects(s.wake(), /storage/);
  assert.equal(s.calls.length, 0);
  assert.equal(s.alarm.scheduledTime, at("08:01"));
  s.write = () => {};
  s.now += minute;
  await s.wake();
  assert.equal(s.calls.length, 1);
});

test("TC-24 持续无法认领，第二轮保留未来点，无循环重试", async () => {
  const s = lab();
  await s.add("08:00");
  await s.add("09:00");
  s.now = at("08:00");
  s.write = run => {
    if (run.events[0].state === "claimed") throw new Error("storage");
  };
  await assert.rejects(s.wake());
  s.now += minute;
  await assert.rejects(s.wake());
  assert.equal(s.alarm.scheduledTime, at("09:00"));
  assert.equal(s.calls.length, 0);
});

test("TC-24 崩溃遗留认领、平台回执丢失、回写异常均不重放", async () => {
  for (const fault of ["crash", "receipt", "writeback"]) {
    const s = lab();
    await s.add("08:00");
    s.now = at("08:00");
    if (fault === "crash") Object.assign(s.records()[0], { state: "claimed", claimed: s.now });
    if (fault === "receipt") s.loseReceipt = true;
    if (fault === "writeback") {
      s.write = run => {
        if (run.events[0].state === "accepted") throw new Error("writeback");
      };
      await assert.rejects(s.wake());
      assert.equal(s.records()[0].state, "claimed");
    }
    s.restart();
    await s.wake("load");
    await s.wake("startup");
    assert.deepEqual(s.states(), ["unknown"]);
    assert.equal(s.calls.length, fault === "crash" ? 0 : 1);
  }
});

test("TC-27 认领写入期间越过边界，调用前再次拦截", async () => {
  const s = lab();
  await s.add("08:00");
  s.now = at("08:10");
  s.write = run => { if (run.events[0].state === "claimed") s.now++; };
  await s.wake();
  assert.deepEqual(s.states(), ["expired"]);
  assert.equal(s.calls.length, 0);
});

test("闹钟登记失败可见，后续界面复核重建", async () => {
  const s = lab();
  s.drop = true;
  assert.equal((await s.add("08:00")).alarm.mismatch, true);
  s.drop = false;
  assert.equal((await s.wake("inspect")).alarm.actual, at("08:00"));
});

test("通知点击只定位本地记录，清理后旧回调不复活数据", async () => {
  const s = lab();
  await s.add("08:00");
  await s.add("09:00");
  s.now = at("08:00");
  await s.wake();
  const key = s.calls[0].id;
  await s.send({ source: "click", key: "invalid" });
  await s.send({ source: "click", key });
  assert.deepEqual(s.tabs, ["local/popup.html#" + key]);
  assert.equal(s.records()[0].clicked, s.now);
  await s.wake("clear");
  await s.wake();
  assert.deepEqual([s.data, s.active, s.alarm], [{}, {}, undefined]);
});

test("损坏数据拒发，确认清理路径仍可执行", async () => {
  const s = lab();
  await s.add("08:00");
  s.records()[0].key = "invalid";
  s.now = at("08:00");
  await assert.rejects(s.wake());
  assert.equal(s.calls.length, 0);
  await s.wake("clear");
  assert.deepEqual(s.data, {});
});

test("TC-33/37 MV3 最小权限、入口和资源完整，无外链或后台轮询", async () => {
  const read = file => readFile(new URL("./extension/" + file, import.meta.url), "utf8");
  const m = JSON.parse(await read("manifest.json"));
  assert.equal(m.manifest_version, 3);
  assert.deepEqual(m.permissions.sort(), ["alarms", "notifications", "storage"]);
  for (const item of ["host_permissions", "content_scripts", "externally_connectable", "optional_permissions"]) {
    assert.equal(m[item], undefined);
  }
  assert.match(m.content_security_policy.extension_pages, /connect-src 'none'/);
  assert.ok((await read(m.icons["128"])).includes("PNG"));
  for (const file of [m.background.service_worker, m.action.default_popup, "popup.js", "popup.css", "rules.js", "scheduler.js"]) {
    assert.doesNotMatch(await read(file), /https?:|fetch\(|WebSocket|XMLHttpRequest|setInterval|setTimeout|periodInMinutes/);
  }
});
