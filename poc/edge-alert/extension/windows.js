import { beijing, expiry } from "./rules.js";

export const handshakeMs = 4000;
export const active = e => ["created", "merged"].includes(e.state) && !e.closed && !e.confirmed;
const urlFor = (api, token) => api.runtime.getURL("alert.html?session=" + token);

export function settings(raw) {
  return { checkinMode: raw?.checkinMode === "popup" ? "popup" : "system",
    popupSound: raw?.popupSound !== false };
}

async function placement(api) {
  const bounds = { width: 420, height: 356, focused: true, type: "popup" };
  try {
    const w = await api.windows.getLastFocused({ windowTypes: ["normal"] });
    if ([w.left, w.top, w.width, w.height].every(Number.isFinite) && w.state !== "minimized") {
      bounds.left = Math.round(w.left + (w.width - bounds.width) / 2);
      bounds.top = Math.round(w.top + (w.height - bounds.height) / 2);
    }
  } catch {
    // 没有普通窗口时由 Edge 选屏。页面载入后按本屏工作区微调一次。
  }
  return bounds;
}

// 与业务窗口隔开 12px。放不下时选择重叠面积最小的工作区角落。
export function previewPosition(area, anchor, width = 420, height = 356) {
  const { left, top } = area;
  // 极小工作区没有足够位移时，仅收窄测试窗，保留业务窗的可见边缘。
  if (area.width - width < 96 && area.height - height < 96) {
    width = Math.min(width, Math.max(300, area.width - 96));
  }
  const right = left + Math.max(0, area.width - width);
  const bottom = top + Math.max(0, area.height - height);
  const x = Math.max(left, Math.min(right, anchor.left));
  const y = Math.max(top, Math.min(bottom, anchor.top));
  const edgeX = anchor.left + anchor.width;
  const edgeY = anchor.top + anchor.height;
  const positions = [
    [edgeX + 12, y], [anchor.left - width - 12, y],
    [x, edgeY + 12], [x, anchor.top - height - 12],
    [right, bottom], [left, top], [right, top], [left, bottom]
  ];
  let best;
  let overlap = Infinity;
  for (const [a, b] of positions) {
    if (a < left || a > right || b < top || b > bottom) continue;
    const size = Math.max(0, Math.min(edgeX, a + width) - Math.max(anchor.left, a)) *
      Math.max(0, Math.min(edgeY, b + height) - Math.max(anchor.top, b));
    if (size < overlap) {
      best = { left: a, top: b, width };
      overlap = size;
    }
    if (!size) break;
  }
  return best;
}

// 位置候选仍可能重叠。没有完整净空时优先保留业务窗口。
export function safePreview(area, anchor, width = 420, height = 356) {
  const p = previewPosition(area, anchor, width, height);
  if (p && p.width <= area.width && height <= area.height &&
      (p.left >= anchor.left + anchor.width || p.left + p.width <= anchor.left ||
       p.top >= anchor.top + anchor.height || p.top + height <= anchor.top)) return p;
  return null;
}

export async function preview(api, prefs, now, run, area) {
  if (prefs.checkinMode === "system") {
    if (await api.notifications.getPermissionLevel() !== "granted") {
      throw new Error("系统通知权限不可用。");
    }
    const key = "preview-" + crypto.randomUUID();
    const id = await api.notifications.create(key, {
      type: "basic", iconUrl: api.runtime.getURL("clock.png"),
      title: "测试 · 该打卡了！", message: "北京时间 " + beijing(now).slice(11, 16) + " · 仅预览效果"
    });
    if (id !== key) throw new Error("测试通知结果未知。");
  } else {
    const bounds = await placement(api);
    const current = run?.events?.find(active);
    let beside = false;
    if (current && area) {
      const contexts = await api.runtime.getContexts({
        windowIds: [current.windowId], documentUrls: [urlFor(api, current.session)]
      });
      if (contexts.length === 1) {
        const anchor = await api.windows.get(current.windowId);
        const pos = safePreview(area, anchor);
        if (!pos) throw new Error("屏幕空间不足，请先处理打卡提醒再预览。");
        Object.assign(bounds, pos);
        beside = true;
      }
    }
    const url = api.runtime.getURL("alert.html?preview=" + now + "&sound=" + Number(prefs.popupSound)
      + (beside ? "&beside=1" : ""));
    const win = await api.windows.create({ ...bounds, url });
    if (!Number.isInteger(win?.id)) throw new Error("测试窗口创建结果未知。");
  }
}

// 先监听页面就绪，再创建窗口。短超时只限制单次握手，不负责调度或保活。
async function open(api, event, options, now) {
  let listener;
  let timer;
  const ready = new Promise(resolve => {
    listener = (msg, sender) => {
      if (msg?.source === "hello" && sender.url === options.url && sender.tab) {
        resolve(sender.tab.windowId);
      }
    };
    api.runtime.onMessage.addListener(listener);
    timer = setTimeout(() => resolve(null), handshakeMs);
  });
  try {
    const win = await api.windows.create(options);
    if (!Number.isInteger(win?.id)) return "windowReceipt";
    event.created = now();
    event.windowId = win.id;
    if (await ready !== win.id) return "windowReady";
    return null;
  } finally {
    clearTimeout(timer);
    api.runtime.onMessage.removeListener(listener);
  }
}

export async function showPopup(api, run, event, now, sound) {
  const previous = run.events.find(active);
  let phase = "windowCheck";
  try {
    let reuse = false;
    if (previous) {
      // 仅匹配本扩展页面、随机会话和窗口 ID。绝不通过旧 ID 关闭或聚焦窗口。
      const contexts = await api.runtime.getContexts({
        windowIds: [previous.windowId], documentUrls: [urlFor(api, previous.session)]
      });
      reuse = contexts.length === 1;
      if (!reuse) {
        for (const e of run.events.filter(active)) {
          e.closed = now();
          e.closeReason = "lost";
        }
      }
    }
    const options = reuse ? null : await placement(api);
    const session = reuse ? previous.session : crypto.randomUUID();
    // 最终校验与调用记录必须共用同一毫秒，包含异步查窗耗时。
    const callTime = now();
    const reason = expiry(event, callTime);
    if (reason) {
      event.state = reason === "early" ? "failed" : "expired";
      event.reason = reason;
      return;
    }
    event.called = callTime;
    event.session = session;
    event.reused = reuse;
    if (reuse) {
      event.windowId = previous.windowId;
      event.state = "merged";
    } else {
      phase = "windowCreate";
      const problem = await open(api, event, { ...options, url: urlFor(api, event.session) }, now);
      if (problem) {
        event.state = "unknown";
        event.reason = problem;
        return;
      }
      event.state = "created";
    }
    // 快照落盘后页面通过 storage.onChanged 收到新列表，逐键报告渲染和声音。
    event.sound = sound ? "waiting" : "off";
  } catch {
    event.state = "unknown";
    event.reason = phase;
  } finally {
    event.returned = now();
  }
}

export function updateWindow(run, wake) {
  if (wake.source === "removed") {
    const pending = run.events.filter(e => active(e) && e.windowId === wake.windowId);
    for (const e of pending) {
      e.closed = wake.at;
      e.closeReason = e.rendered ? "native" : "unverified";
    }
    return { changed: pending.length > 0 };
  }
  const matches = run.events.filter(e => e.session === wake.session && e.windowId === wake.windowId);
  const current = matches.filter(active);
  if (wake.source === "confirm") {
    // 用户点击的是某个列表快照。若新点先到，保留窗口并要求核对新列表。
    if (!current.length || current.length !== wake.keys.length ||
        current.some(e => !wake.keys.includes(e.key))) return { stale: true };
    for (const e of current) e.confirmed = wake.at;
    return { changed: true, confirmed: true };
  }
  if (wake.source === "rendered") {
    const play = [];
    for (const e of current) {
      if (!wake.keys.includes(e.key)) continue;
      e.rendered ??= wake.at;
      if (e.sound === "waiting") {
        e.sound = "attempted";
        play.push(e.key);
      }
    }
    return { changed: true, play };
  }
  const event = matches.find(e => e.key === wake.key && e.sound === "attempted");
  if (!event || !["played", "blocked", "error"].includes(wake.result)) return {};
  event.sound = wake.result;
  return { changed: true };
}
