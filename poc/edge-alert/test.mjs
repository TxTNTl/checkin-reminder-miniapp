// 仅用 Node 内置模块和内存适配器，不会加载浏览器或发出系统通知。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { beijing, parseMinute, minute, expiry } from "./extension/rules.js";
import { alarmName, createScheduler } from "./extension/scheduler.js";

import { playChime } from "./extension/chime.js";
import { previewPosition, showPopup } from "./extension/windows.js";

const day = "2026-12-18T";
const at = time => parseMinute(day + time);

function lab() {
  const s = {
    now: at("07:00"), level: "granted", calls: [], tabs: [], active: {},
    windows: new Map(), opened: [], listeners: new Set(), alarm: undefined, data: {}, write: () => {}
  };
  const api = {
    runtime: {
      getURL: file => "local/" + file,
      getContexts: async ({ windowIds, documentUrls }) => {
        if (s.contextError) throw new Error("context");
        return documentUrls.includes(s.windows.get(windowIds[0])) ? [{}] : [];
      },
      onMessage: {
        addListener: fn => s.listeners.add(fn), removeListener: fn => s.listeners.delete(fn)
      }
    },
    windows: {
      getLastFocused: async () => ({ width: 1200, height: 800, left: -1200, top: 0 }),
      create: async options => {
        s.opened.push({ ...options, states: s.data.t33?.events.map(e => e.state) });
        if (s.openError) throw new Error("create error");
        if (s.noReceipt) return undefined;
        const id = s.opened.length;
        s.windows.set(id, options.url);
        for (const fn of s.listeners) fn({ source: "hello" }, { url: options.url, tab: { windowId: id } });
        return { id };
      }
    },
    tabs: { create: async ({ url }) => s.tabs.push(url) },
    storage: { local: {
      get: async () => structuredClone(s.data),
      set: async data => {
        if (data.t33) s.write(data.t33);
        Object.assign(s.data, structuredClone(data));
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
        s.calls.push({ id, options, state: s.data.t33?.events.find(e => e.key === id)?.state });
        if (s.loseReceipt) throw new Error("no receipt");
        s.active[id] = true;
        return id;
      },
      getAll: async () => ({ ...s.active }),
      clear: async id => { delete s.active[id]; }
    }
  };
  s.api = api;
  s.popup = (popupSound = true) => s.send({ source: "configure", checkinMode: "popup", popupSound });
  s.report = (source, event, extra = {}) => s.send({ source, session: event.session,
    windowId: event.windowId, keys: [event.key], ...extra });
  s.restart = () => { s.send = createScheduler(api, () => s.now); };
  s.restart();
  s.add = (time, kind = "checkin") => s.send({ source: "add", kind, value: day + time });
  s.wake = (source = "alarm") => s.send({ source });
  s.records = () => s.data.t33.events;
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

test("TC-39 默认、非法设置、持久化、切换不重发，检查固定使用系统", async () => {
  const s = lab();
  const defaults = { checkinMode: "system", popupSound: true };
  assert.deepEqual((await s.wake("inspect")).prefs, defaults);
  s.data.preferences = { checkinMode: "xx", popupSound: "0" };
  assert.deepEqual((await s.wake("inspect")).prefs, defaults);
  await s.add("08:00");
  await s.add("20:00");
  await s.add("20:00", "missing");
  s.now = at("08:00");
  await s.wake();
  await s.popup(false);
  s.restart();
  assert.deepEqual((await s.wake("load")).prefs, { checkinMode: "popup", popupSound: false });
  s.now = at("20:05");
  await s.wake();
  await s.send({ source: "configure", checkinMode: "system" });
  await s.wake();
  assert.deepEqual(s.states(), ["accepted", "created", "accepted"]);
  assert.deepEqual(s.records().map(e => e.mode), ["system", "popup", "system"]);
  assert.equal(s.records()[1].delay, 300000);
  assert.equal(s.records()[1].sound, "off");
  assert.equal(s.opened.length, 1);
  assert.equal(s.opened[0].states[1], "claimed");
  assert.equal(s.calls.length, 2);
});

test("TC-39 弹窗不依赖通知授权，过期仍静默", async () => {
  const s = lab();
  s.level = "denied";
  await s.popup();
  await s.add("08:00");
  await s.add("08:05");
  s.now = at("08:11");
  await s.wake();
  assert.deepEqual(s.states(), ["expired", "created"]);
  assert.equal(s.calls.length, 0);
});

test("TC-40 原生关闭不算确认，后续新点独立开窗，不影响下一闹钟", async () => {
  const s = lab();
  await s.popup();
  await s.add("08:00");
  await s.add("08:01");
  s.now = at("08:00");
  await s.wake();
  const e = s.records()[0];
  await s.report("rendered", e);
  s.windows.delete(e.windowId);
  await s.report("removed", e);
  assert.equal(s.records()[0].closeReason, "native");
  assert.equal(s.records()[0].confirmed, undefined);
  assert.equal(s.alarm.scheduledTime, at("08:01"));
  s.now += minute;
  await s.wake();
  assert.deepEqual(s.states(), ["created", "created"]);
  assert.notEqual(s.records()[1].session, e.session);
});

test("TC-41 Worker 重建、重复及并发入口只合并一次，旧确认不覆盖新点", async () => {
  const s = lab();
  await s.popup();
  await s.add("08:00");
  await s.add("08:01");
  s.now = at("08:00");
  await s.wake();
  const e = s.records()[0];
  s.restart();
  s.now += minute;
  const [, stale] = await Promise.all([s.wake("load"), s.report("confirm", e), s.wake()]);
  assert.ok(stale.stale);
  assert.equal(s.opened.length, 1);
  assert.deepEqual(s.states(), ["created", "merged"]);
  assert.equal(s.records()[1].windowId, e.windowId);
  assert.ok(s.records().every(event => !event.confirmed));
  const reply = await s.report("confirm", e, { keys: s.records().map(event => event.key) });
  assert.ok(reply.confirmed);
  await s.wake();
  assert.ok(s.records().every(event => event.confirmed === s.now));
  assert.equal(s.opened.length, 1);
});

test("TC-41 先确认再到点，新窗不受旧回调影响，失效窗口号不误用", async () => {
  const s = lab();
  await s.popup();
  for (const t of ["08:00", "08:01", "08:02"]) await s.add(t);
  s.now = at("08:00");
  await s.wake();
  const e = s.records()[0];
  s.now += minute;
  await Promise.all([s.report("confirm", e), s.wake()]);
  await s.report("removed", e);
  assert.equal(s.records()[1].closed, undefined);
  const id = s.records()[1].windowId;
  s.windows.set(id, "unrelated");
  s.now += minute;
  await s.wake();
  assert.equal(s.windows.get(id), "unrelated");
  assert.equal(s.opened.length, 3);
  assert.equal(s.records()[1].closeReason, "lost");
  assert.equal(s.records()[2].state, "created");
});

test("TC-42 播放仅许可一次，自动播放被拦或媒体出错仍保留窗口", async () => {
  const s = lab();
  await s.popup();
  await s.add("08:00");
  s.now = at("08:00");
  await s.wake();
  const e = s.records()[0];
  assert.deepEqual((await s.report("rendered", e)).play, [e.key]);
  s.restart();
  assert.deepEqual((await s.report("rendered", e)).play, []);
  const blocked = await playChime({ play: async () => { throw new DOMException("", "NotAllowedError"); } });
  assert.equal(blocked, "blocked");
  assert.equal(await playChime({ play: async () => { throw new Error(); } }), "error");
  assert.equal(await playChime({ play: async () => {} }), "played");
  await s.report("sound", e, { key: e.key, result: blocked });
  assert.equal(s.records()[0].sound, "blocked");
  assert.equal(s.records()[0].state, "created");
  assert.equal(s.calls.length, 0);
});

test("TC-42 预览不写业务数据、占键、替换窗口或改动调度", async () => {
  const s = lab();
  await s.wake("preview");
  assert.match(s.calls[0].id, /^preview-/);
  assert.equal(s.data.t33, undefined);
  await s.popup();
  await s.add("08:00");
  await s.add("08:01");
  s.now = at("08:00");
  await s.wake();
  const before = structuredClone([s.data, s.alarm]);
  await s.wake("preview");
  assert.deepEqual([s.data, s.alarm], before);
  assert.match(s.opened[1].url, /preview=/);
  assert.equal(s.windows.size, 2);
  assert.equal(s.opened[0].left, -810);
  assert.equal(s.opened[0].top, 222);
});

test("TC-42 创建异常、无回执和窗口核查失败，记录未知且不回退或重试", async () => {
  for (const failure of ["openError", "noReceipt", "contextError"]) {
    const s = lab();
    await s.popup();
    if (failure === "contextError") await s.add("07:59");
    await s.add("08:00");
    s[failure] = true;
    s.now = at("08:00");
    await s.wake();
    s.restart();
    await s.wake("load");
    assert.equal(s.records().at(-1).state, "unknown");
    assert.ok(s.records().at(-1).reason.startsWith("window"));
    assert.equal(s.calls.length, 0);
    assert.equal(s.opened.length, 1);
  }
});

test("TC-42 运行目录资源本地自足，无网络、页面注入、周期计时或跨窗口关闭", async () => {
  const read = file => readFile(new URL("./extension/" + file, import.meta.url), "utf8");
  for (const file of ["alert.html", "alert.css", "alert.js", "chime.js", "windows.js"]) {
    assert.doesNotMatch(await read(file), /https?:|fetch\(|WebSocket|XMLHttpRequest|setInterval|windows\.remove|\.\.\//);
  }
  assert.equal((await read("chime.wav")).slice(0, 4), "RIFF");
  assert.match(await read("bell.svg"), /<svg/);
  assert.equal(JSON.parse(await read("manifest.json")).version, "0.2.2");
});

// 直接调用实际渠道，避免调度器的前置检查掩盖最后两次读钟之间的竞态。
for (const reuse of [false, true]) {
  const path = reuse ? "合并" : "创建";
  for (const [label, time, offset, reason, advance = 0] of [
    ["提前", "08:00", -1, "early"],
    ["准点", "08:00", 0, null],
    ["599999 ms", "08:00", 599999, null],
    ["600000 ms", "08:00", 600000, null],
    ["600001 ms", "08:00", 600001, "late"],
    ["当日最后毫秒", "23:59", 59999, null],
    ["午夜整", "23:59", 60000, "midnight"],
    ["次日", "23:59", 60001, "midnight"],
    ["QA 双读跨 10 分钟", "08:00", 600000, null, 1],
    ["QA 双读跨午夜", "23:59", 59999, null, 1],
    ["异步准备跨 10 分钟", "08:00", 600000, "late", "async"],
    ["异步准备跨午夜", "23:59", 59999, "midnight", "async"]
  ]) {
    test("DEF-3401 " + path + " · " + label, async () => {
      const s = lab();
      const previous = { state: "created", windowId: 7, session: "old", due: at("07:59") };
      const original = structuredClone(previous);
      const e = { kind: "checkin", due: at(time), state: "claimed" };
      const run = { events: reuse ? [previous, e] : [e] };
      let clock = e.due + offset;
      const ready = async value => {
        await Promise.resolve();
        if (advance === "async") clock++;
        return value;
      };
      s.api.runtime.getContexts = () => ready([{}]);
      s.api.windows.getLastFocused = () => ready({});
      const now = () => advance === 1 ? clock++ : clock;
      await showPopup(s.api, run, e, now, true);
      assert.deepEqual(previous, original);
      assert.equal(s.calls.length, 0);
      assert.equal(s.opened.length, !reason && !reuse ? 1 : 0);
      if (reason) {
        assert.equal(e.state, reason === "early" ? "failed" : "expired");
        assert.equal(e.reason, reason);
        for (const key of ["called", "windowId", "sound"]) assert.equal(e[key], undefined);
      } else {
        assert.equal(e.state, reuse ? "merged" : "created");
        assert.equal(expiry(e, e.called), null);
        assert.equal(e.called, e.due + offset);
      }
    });
  }
}

for (const reuse of [false, true]) {
  test("DEF-3401 过期不占窗口、不响铃，保留下一闹钟及后续有效点 " + (reuse ? "合并" : "新建"), async () => {
    const s = lab();
    await s.popup();
    if (reuse) await s.add("07:59");
    await s.add("08:00");
    await s.add("08:11");
    if (reuse) {
      s.now = at("07:59");
      await s.wake();
      await s.report("rendered", s.records()[0]);
    }
    const first = structuredClone(s.records()[0]);
    const obj = reuse ? s.api.runtime : s.api.windows;
    const key = reuse ? "getContexts" : "getLastFocused";
    const lookup = obj[key];
    obj[key] = async args => {
      const result = await lookup(args);
      s.now++;
      return result;
    };
    s.now = at("08:10");
    await s.wake();
    const expired = s.records().at(-2);
    assert.equal(expired.state, "expired");
    assert.equal(expired.reason, "late");
    assert.equal(expired.sound, undefined);
    assert.equal(expired.session, undefined);
    assert.equal(expired.called, undefined);
    assert.equal(s.opened.length, Number(reuse));
    assert.equal(s.alarm.scheduledTime, at("08:11"));
    s.now = at("08:11");
    await s.wake();
    assert.equal(s.records().at(-1).state, reuse ? "merged" : "created");
    assert.equal(s.opened.length, 1);
    assert.equal(s.calls.length, 0);
    if (reuse) assert.deepEqual(s.records()[0], first);
  });
}

test("DEF-3402 首次 created 写失败后保留认领，复核不重发，后续计划正常", async () => {
  const s = lab();
  await s.popup();
  await s.add("08:00");
  await s.add("08:02");
  let fail = true;
  s.write = run => {
    if (fail && run.events[0].state === "created") {
      fail = false;
      throw new Error("created write");
    }
  };
  s.now = at("08:00");
  await assert.rejects(s.wake(), /created write/);
  const first = s.records()[0];
  assert.equal(first.state, "claimed");
  assert.equal(first.session, undefined);
  assert.equal(s.opened.length, 1);
  assert.equal(s.alarm.scheduledTime, at("08:01"));
  s.restart();
  await Promise.all([s.wake("load"), s.wake("inspect"), s.wake("inspect")]);
  assert.deepEqual(s.states(), ["unknown", "pending"]);
  assert.equal(s.records()[0].reason, "interrupted");
  assert.equal(s.opened.length, 1);
  assert.equal(s.alarm.scheduledTime, at("08:02"));
  s.now += 2 * minute;
  await s.wake();
  assert.deepEqual(s.states(), ["unknown", "created"]);
  const second = structuredClone(s.records()[1]);
  await s.send({ source: "removed", windowId: 1 });
  assert.deepEqual(s.records()[1], second);
  assert.equal(s.calls.length, 0);
  assert.equal(s.opened.length, 2);
});

test("DEF-3403 左右、垂直及负坐标工作区，预览避让并保留 12px", () => {
  for (const [left, top, width, height, x, y, targetX, targetY] of [
    [0,39,1710,995,645,359,1077,359], [-1600,0,1600,900,-440,170,-872,170],
    [0,0,700,1000,100,100,100,468], [0,0,700,1000,100,600,100,232]
  ]) {
    const anchor = { left: x, top: y, width: 420, height: 356 };
    const pos = previewPosition({ left, top, width, height }, anchor);
    assert.deepEqual(pos, { left: targetX, top: targetY, width: 420 });
  }
});

test("DEF-3403 窄屏及仅容单窗的工作区有界错位，不移动原窗", () => {
  for (const [width, height] of [[800, 600], [420, 356], [480, 380]]) {
    const anchor = { left: (width - 420) / 2, top: (height - 356) / 2, width: 420, height: 356 };
    const original = structuredClone(anchor);
    const p = previewPosition({ left: 0, top: 0, width, height }, anchor);
    assert.deepEqual(anchor, original);
    assert.ok(p.left >= 0 && p.top >= 0 && p.left + p.width <= width && p.top + 356 <= height);
    assert.notDeepEqual([p.left, p.top], [anchor.left, anchor.top]);
  }
});

test("DEF-3403 创建预览时已错位，业务计划、偏好、闹钟和窗口均未改写", async () => {
  const s = lab();
  await s.popup();
  await s.add("08:00");
  await s.add("09:00");
  const area = { left: 0, top: 39, width: 1710, height: 995 };
  const preview = () => s.send({ source: "preview", area });
  await preview();
  assert.doesNotMatch(s.opened[0].url, /beside/);
  s.now = at("08:00");
  await s.wake();
  const original = structuredClone([s.data, s.alarm, s.opened[1]]);
  s.api.windows.get = async id => {
    assert.equal(id, 2);
    return { left: 645, top: 359, width: 420, height: 356 };
  };
  await preview();
  assert.equal(s.opened[2].left, 1077);
  assert.match(s.opened[2].url, /beside=1/);
  await s.send({ source: "removed", windowId: 3 });
  assert.deepEqual([s.data, s.alarm, s.opened[1]], original);
});

// 在真实调度队列的输入、落盘、返回三个边界注入单故障。
// DOM、播放调用和跨页竞态由 receipt-test.mjs 在 Edge 中另验。
for (const point of [1, 2]) for (const stage of ["rendered", "sound"]) {
  for (const kind of ["drop", "write", "lost"]) {
    test("DEF-3404 第 " + point + " 点 " + stage + " / " + kind, async () => {
      const s = lab();
      const silent = point === 1 && stage === "rendered" && kind === "write";
      const result = point === 2 && stage === "sound" && kind === "drop" ? "blocked" : "played";
      await s.popup(!silent);
      for (const t of ["08:00", "08:01", "08:02", "08:30"]) await s.add(t);
      let hit = 0;
      const played = [];
      for (let i = 0; i < 3; i++) {
        s.now = at("08:00") + i * minute;
        await s.wake();
        const e = s.records()[i];
        const report = async (source, fields) => {
          const fault = i + 1 === point && source === stage;
          if (!fault) return s.report(source, e, fields);
          if (kind === "drop") { hit++; return; }
          if (kind === "write") {
            s.write = run => {
              const target = run.events[i];
              assert.equal(target.key, e.key);
              assert.ok(target.rendered);
              assert.equal(target.sound, source === "sound" ? result : silent ? "off" : "attempted");
              hit++;
              throw new Error("refused");
            };
            await assert.rejects(s.report(source, e, fields), /refused/);
            s.write = () => {};
            return;
          }
          assert.equal((await s.report(source, e, fields)).changed, true);
          hit++; // 已经落盘，调用方收不到返回值
        };
        const reply = await report("rendered");
        if (reply?.play.includes(e.key)) {
          assert.equal(s.records()[i].sound, "attempted");
          played.push(e.key);
          await report("sound", { key: e.key, result });
        }
        const saved = structuredClone(s.records());
        s.restart();
        await Promise.all([s.wake("load"), s.wake("inspect"), s.wake()]);
        assert.deepEqual(s.records(), saved);
        assert.equal(s.alarm.scheduledTime, s.records()[i + 1].due);
      }
      assert.equal(hit, 1);
      const fault = s.records()[point-1];
      assert.equal(!!fault.rendered, stage === "sound" || kind === "lost");
      assert.equal(fault.sound, silent ? "off" : stage === "sound" && kind === "lost" ?
        result : stage === "rendered" && kind !== "lost" ? "waiting" : "attempted");
      assert.equal(played.length, silent ? 0 : stage === "rendered" ? 2 : 3);
      assert.equal(new Set(played).size, played.length);
      assert.deepEqual(s.states(), ["created", "merged", "merged", "pending"]);
      assert.equal(s.opened.length, 1);
      assert.equal(s.calls.length, 0);
      assert.equal(s.alarm.scheduledTime, at("08:30"));
      const keys = s.records().slice(0,3).map(e => e.key);
      assert.ok((await s.report("confirm", fault, { keys })).confirmed);
      assert.equal((await s.report("confirm", fault, { keys })).stale, true);
    });
  }
}

for (const [width, height] of [[800, 600], [420, 356]]) {
  test("DEF-3403 无净空时暂停预览，保留原窗与闹钟 " + width, async () => {
    const s = lab();
    await s.popup();
    await s.add("08:00");
    await s.add("08:30");
    s.now = at("08:00");
    await s.wake();
    const saved = structuredClone([s.data, s.opened, s.alarm]);
    s.api.windows.get = async () => ({
      left: (width - 420) / 2, top: (height - 356) / 2, width: 420, height: 356
    });
    const area = { left: 0, top: 0, width, height };
    await assert.rejects(s.send({ source: "preview", area }), /先处理打卡提醒/);
    assert.deepEqual([s.data, s.opened, s.alarm], saved);
    assert.ok((await s.report("confirm", s.records()[0])).confirmed);
  });
}
