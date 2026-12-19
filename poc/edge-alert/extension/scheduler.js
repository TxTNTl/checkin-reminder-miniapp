import { preview, settings, showPopup, updateWindow } from "./windows.js";
import { beijing, expiry, makePlan, minute, validate } from "./rules.js";

export const alarmName = "t33-next";
const storeKey = "t33";
const randomId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 12);

export function createScheduler(api, now) {
  const worker = randomId();
  const storage = api.storage.local;
  const save = run => storage.set({ [storeKey]: run });

  async function permission() {
    try {
      return await api.notifications.getPermissionLevel();
    } catch {
      return "unknown";
    }
  }

  // Alarm 只负责唤醒。登记后读回实际值，保留平台调整或登记失败的证据。
  async function arm(when) {
    try {
      const current = await api.alarms.get(alarmName);
      if (when == null) {
        if (current) await api.alarms.clear(alarmName);
      } else if (current?.scheduledTime !== when) {
        await api.alarms.create(alarmName, { when });
      }
      const actual = (await api.alarms.get(alarmName))?.scheduledTime ?? null;
      return { before: current?.scheduledTime ?? null, expected: when, actual, mismatch: actual !== when };
    } catch {
      return { expected: when, actual: null, mismatch: true };
    }
  }

  async function dispatch(run, event, wake, prefs) {
    event.mode = event.kind === "missing" ? "system" : prefs.checkinMode;
    event.executed = now();
    event.delay = event.executed - event.due;
    event.source = wake.source;
    event.worker = worker;
    event.callback = wake.at;
    let reason = expiry(event, event.executed);
    if (!reason && event.mode === "system") {
      event.permission = await permission();
      reason = expiry(event, now());
    }
    if (reason === "early") throw new Error("设备时间回拨，请校时后复核。");
    if (reason || (event.mode === "system" && event.permission !== "granted")) {
      event.state = reason ? "expired" : "failed";
      event.reason = reason || (event.permission === "denied" ? "denied" : "permission");
      return save(run);
    }

    event.state = "claimed";
    event.claimed = now();
    await save(run); // 写失败立即中止本轮，下一次只信任重新读取的状态。
    if (event.mode === "popup") {
      await showPopup(api, run, event, now, prefs.popupSound);
      return save(run);
    }
    const options = {
      type: "basic",
      iconUrl: api.runtime.getURL("clock.png"),
      title: event.kind === "missing" ? "实验 · 缺失检查" : "实验 · 打卡提醒",
      message: "原计划 " + beijing(event.due).slice(0, 16).replace("T", " ") + "（北京时间）"
    };
    const callTime = now();
    reason = expiry(event, callTime);
    if (reason) {
      event.state = reason === "early" ? "failed" : "expired";
      event.reason = reason;
    } else {
      event.called = callTime;
      try {
        const id = await api.notifications.create(event.key, options);
        event.state = id === event.key ? "accepted" : "unknown";
        if (event.state === "unknown") event.reason = "receipt";
      } catch {
        // 无法从异常证明平台未受理，保守封存该键。
        event.state = "unknown";
        event.reason = "receipt";
      }
      event.returned = now();
    }
    await save(run);
  }

  async function clear() {
    // 先停止计划，再尝试撤下本扩展仍可枚举的通知。清理也能处理损坏快照。
    await storage.remove(storeKey);
    const alarm = await arm(null);
    try {
      const active = await api.notifications.getAll();
      for (const key of Object.keys(active)) await api.notifications.clear(key);
    } catch {
      throw new Error("计划已删除，请检查系统通知中心并再次清理。");
    }
    if (alarm.mismatch) throw new Error("计划已删除，闹钟清理未确认，请再试。");
  }

  async function process(wake) {
    if (wake.source === "clear") await clear();
    const snapshot = await storage.get([storeKey, "preferences"]);
    const prefs = settings(snapshot.preferences);
    if (wake.source === "configure") {
      if (["system", "popup"].includes(wake.checkinMode)) prefs.checkinMode = wake.checkinMode;
      if (typeof wake.popupSound === "boolean") prefs.popupSound = wake.popupSound;
      await storage.set({ preferences: prefs });
      return { prefs };
    }
    if (wake.source === "preview") {
      await preview(api, prefs, now(), snapshot[storeKey], wake.area);
      return { prefs };
    }
    const stored = snapshot[storeKey];
    const run = stored === undefined
      ? { version: 1, id: randomId(), events: [], wakes: [] }
      : stored;
    validate(run);
    if (["removed", "confirm", "rendered", "sound"].includes(wake.source)) {
      const result = updateWindow(run, wake);
      if (result.changed) await save(run);
      return result;
    }
    if (wake.source === "add") {
      const plan = makePlan(wake.kind, wake.value, now());
      if (run.events.some(e => e.key === plan.key)) throw new Error("该计划已存在。");
      if (run.events.length >= 64) throw new Error("本轮已满 64 条，请记录结果后清除。");
      run.events.push(plan);
      run.events.sort((a, b) => a.due - b.due);
      await save(run);
    }
    if (!run.events.length) return { prefs, permission: await permission(), alarm: await arm(null) };

    const log = { source: wake.source, at: wake.at, worker, scheduled: wake.scheduled ?? null };
    run.wakes.unshift(log);
    run.wakes.length = Math.min(run.wakes.length, 48);
    for (const e of run.events) {
      if (e.state === "claimed") {
        e.state = "unknown";
        e.reason = "interrupted";
      }
    }
    if (wake.source === "click") {
      const event = run.events.find(e => e.key === wake.key && e.claimed != null);
      if (event) {
        event.clicked = wake.at;
        await save(run);
        try {
          await api.tabs.create({ url: api.runtime.getURL("popup.html#" + event.key) });
        } catch {
          event.openFailed = true;
        }
      }
    }

    const pending = () => run.events.filter(e => e.state === "pending");
    const start = now();
    if (pending().some(e => e.due <= start)) {
      // 首次处理前登记一次恢复机会。持续故障时保留下一未来点，不周期重试。
      const future = pending().find(e => e.due > start)?.due ?? null;
      const guard = run.recovering ? future : Math.min(start + minute, future ?? Infinity);
      run.recovering = true;
      try {
        await save(run);
      } catch (error) {
        // 不能持久化恢复标记时仍保护下一计划，避免故障下反复唤醒。
        await arm(future);
        throw error;
      }
      log.guard = await arm(guard);
      for (const e of pending()) {
        if (e.due > now()) break;
        await dispatch(run, e, log, prefs);
      }
    }
    run.recovering = false;
    log.alarm = await arm(pending()[0]?.due ?? null);
    await save(run);
    return { run, prefs, alarm: log.alarm, permission: await permission() };
  }

  // 一个 Worker 一个写队列，捕获事件进入时间，避免冷启、闹钟和界面并发认领。
  let tail = Promise.resolve();
  return request => {
    const wake = { ...request, at: now() };
    const result = tail.then(() => process(wake));
    tail = result.catch(() => console.warn("T-33 实验操作未完成，请在实验页核查。"));
    return result;
  };
}
