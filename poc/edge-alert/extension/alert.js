import { beijing, expiry, validate } from "./rules.js";
import { playChime } from "./chime.js";
import { active, handshakeMs, safePreview } from "./windows.js";

const el = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const session = params.get("session");
const preview = params.has("preview");
const ack = el("ack");
const points = el("points");
let keys = [];
let windowId;
let closing = false;
let confirming = false;
let confirmedByChange = false;
let revision = 0;
let latest;
let waitTimer;
const state = () => document.body.dataset.state;
const layout = new BroadcastChannel("t33-window-geometry");

function unavailable() {
  if (closing || state() === "error") return;
  clearTimeout(waitTimer);
  document.body.dataset.state = "error";
  layout.close();
  chrome.storage.onChanged.removeListener(onSnapshot);
  el("statusTitle").textContent = "提醒信息暂时无法读取";
  el("statusHint").textContent = "请关闭窗口并查看扩展中的提醒记录。";
  keys = [];
  points.replaceChildren();
  ack.textContent = "关闭窗口";
  ack.disabled = false;
  // 错误页不再匹配业务窗口的会话 URL，后续新点不能合并到这里。
  history.replaceState(null, "", "alert.html?invalid=1");
}

function announcePosition() {
  if (!preview && state() === "ready") {
    layout.postMessage({ left: screenX, top: screenY, width: outerWidth, height: outerHeight });
  }
}

// 仅传递窗口几何信息。即使先开预览，也只有预览页移动自身。
layout.onmessage = ({ data }) => {
  if (data === "locate") return announcePosition();
  if (!preview || state() !== "ready") return;
  const area = { left: screen.availLeft, top: screen.availTop,
    width: screen.availWidth, height: screen.availHeight };
  const pos = safePreview(area, data, outerWidth, outerHeight);
  if (!pos) return window.close();
  if (pos.width < outerWidth) window.resizeTo(pos.width, outerHeight);
  window.moveTo(pos.left, pos.top);
};

function notice(text) { el("notice").textContent = text; }

// 仅约束本次请求。超时不重试，不接受迟到的播放许可。
async function bounded(request) {
  let timer;
  try {
    return await Promise.race([request, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("回执超时")), handshakeMs);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

async function report(source, fields = {}) {
  const response = await bounded(chrome.runtime.sendMessage({ source, session, ...fields }));
  if (!response?.data) throw new Error("无法写入窗口记录");
  return response.data;
}

function centerOnce() {
  const { availLeft, availTop, availWidth, availHeight } = screen;
  if (![availLeft, availTop, availWidth, availHeight].every(Number.isFinite)) return;
  window.moveTo(Math.round(availLeft + Math.max(0, availWidth - outerWidth) / 2),
    Math.round(availTop + Math.max(0, availHeight - outerHeight) / 2));
}

function render(events) {
  const multiple = events.length > 1;
  document.body.classList.toggle("multiple", multiple);
  points.replaceChildren();
  points.tabIndex = multiple ? 0 : -1;
  const crossDay = new Set(events.map(e => beijing(e.due).slice(0, 10))).size > 1;
  for (const e of events) {
    const row = document.createElement("div");
    row.className = "point";
    const time = document.createElement("time");
    time.dateTime = new Date(e.due).toISOString();
    time.textContent = beijing(e.due).slice(crossDay ? 5 : 11, 16).replace("T", " ");
    row.append(time);
    const sec = Math.floor((e.called - e.due) / 1000);
    if (sec >= 1) {
      const delay = document.createElement("div");
      delay.className = "delay";
      const label = document.createElement("span");
      label.textContent = "原计划 ";
      const elapsed = (sec >= 60 ? Math.floor(sec / 60) + " 分钟 " : "") +
        (sec % 60 ? sec % 60 + " 秒" : "");
      delay.append(label, "已延迟 " + elapsed);
      row.append(delay);
    } else if (multiple) {
      const label = document.createElement("span");
      label.textContent = "计划时间";
      row.append(label);
    }
    points.append(row);
  }
  el("zone").textContent = (multiple ? events.length + " 条待确认 · " : "") + "北京时间";
  el("hint").textContent = multiple ? "请及时完成考勤打卡 · 确认将关闭全部提醒" : "请及时完成考勤打卡";
  keys = events.map(e => e.key);
  clearTimeout(waitTimer);
  document.body.dataset.state = "ready";
  ack.disabled = confirming;
  if (multiple) points.scrollTop = points.scrollHeight;
}

async function sound(key) {
  let result = "error";
  try {
    result = await playChime(new Audio("chime.wav"));
  } catch {
    // 音频对象本身也可能无法创建，仍尝试上报失败。
  }
  if (result !== "played") notice(result === "blocked" ? "浏览器限制了自动播放" : "提示音播放失败");
  if (preview) return;
  try {
    if (!(await report("sound", { key, result })).changed) throw new Error("未记录");
  } catch {
    notice(result === "blocked" ? "播放受限，声音回执未知" : "声音回执未知，不会重播");
  }
}

// 显示已完成。辅助回执只影响诊断和声音，不得将页面判为失效。
async function receipts(added) {
  try {
    const fresh = [];
    for (const e of added) {
      const token = session + "/" + e.key;
      if (e.rendered || sessionStorage.getItem(token)) {
        if (!e.rendered) notice("渲染回执未知，未播放提示音");
        else if (e.sound === "attempted") notice("声音回执未知，不会重播");
        continue;
      }
      // 同窗重载也不重试未收到回复的键。此标记不授予播放权。
      sessionStorage.setItem(token, "sent");
      fresh.push(e.key);
    }
    if (!fresh.length) return;
    const { play } = await report("rendered", { keys: fresh });
    if (!Array.isArray(play)) throw new Error("缺少许可");
    for (const key of fresh) {
      if (closing || confirmedByChange || state() !== "ready" || !keys.includes(key)) return;
      if (play.includes(key)) await sound(key);
    }
  } catch {
    notice("渲染回执未知，未播放提示音");
  }
}

function sync(run) {
  if (closing || state() === "error") return;
  if (!run) return unavailable();
  validate(run);
  const matches = run.events.filter(e => e.session === session && e.windowId === windowId);
  const events = matches.filter(active);
  if (!events.length) {
    if (keys.length && keys.every(key => matches.some(e => e.key === key && e.confirmed))) {
      // 等待确认应答时可能先收到已落盘的变更，复核读取失败也不能复活它。
      if (confirming) confirmedByChange = true;
      else window.close();
      return;
    }
    // hello 先于 created 写回。仅在存在尚未写回的认领时等待存储事件。
    if (state() === "waiting" && !matches.length &&
        run.events.some(e => e.mode === "popup" && e.state === "claimed")) return;
    return unavailable();
  }
  // 核实原调用时刻，不因已显示的提醒跨日或超时而关闭它。
  if (events.some(e => e.mode !== "popup" || e.kind !== "checkin" ||
      !Number.isSafeInteger(e.called) || expiry(e, e.called))) return unavailable();
  if (events.length === keys.length && events.every(e => keys.includes(e.key))) return;
  const first = state() === "waiting";
  const added = events.filter(e => !keys.includes(e.key));
  render(events);
  if (first) announcePosition();
  void receipts(added);
}

let reading = true;
function onSnapshot(changes, area) {
  if (area !== "local" || !changes.t33 || state() === "error") return;
  if (!changes.t33.newValue && state() === "ready") return window.close();
  latest = changes.t33;
  revision++;
  if (!reading) {
    try { sync(latest.newValue); } catch { unavailable(); }
  }
}

async function reviewConfirmation() {
  const seen = revision;
  let snapshot;
  try {
    snapshot = (await bounded(chrome.storage.local.get("t33"))).t33;
  } catch {
    if (confirmedByChange) return window.close();
    notice("确认结果未知，请重试或按 Esc 关闭");
    return;
  }
  // 复核只读，绝不拿更新后的键集合自动再确认。
  try {
    confirming = false;
    sync(seen === revision ? snapshot : latest.newValue);
    if (state() === "ready") notice("请核对当前提醒，再次确认");
  } catch {
    unavailable();
  }
}

ack.onclick = async () => {
  if (preview || state() === "error") return window.close();
  if (state() !== "ready" || confirming) return;
  const submitted = keys;
  confirming = true;
  ack.disabled = true;
  try {
    const result = await report("confirm", { keys: submitted });
    if (result.confirmed && keys === submitted) {
      closing = true;
      window.close();
    } else {
      await reviewConfirmation();
    }
  } catch {
    await reviewConfirmation();
  } finally {
    confirming = false;
    ack.disabled = false;
  }
};
document.addEventListener("keydown", event => {
  if (event.key === "Escape") window.close();
  if (event.key === "Enter" && event.target === document.body && !event.repeat) ack.click();
});

async function start() {
  if (!preview && !session) return unavailable();
  if (!preview) waitTimer = setTimeout(unavailable, handshakeMs + 2000);
  const current = await chrome.windows.getCurrent();
  if (state() === "error") return;
  if (current.type === "popup" && !params.has("beside")) centerOnce();
  if (preview) {
    document.title = "测试预览 · 打卡提醒助手";
    el("badge").hidden = false;
    const due = Number(params.get("preview"));
    render([{ key: "preview", due, called: due }]);
    layout.postMessage("locate");
    if (params.get("sound") === "1" && !sessionStorage.played) {
      sessionStorage.played = "yes";
      await sound("preview");
    }
    return;
  }
  windowId = current.id;
  chrome.storage.onChanged.addListener(onSnapshot);
  await chrome.runtime.sendMessage({ source: "hello", session });
  const initial = await chrome.storage.local.get("t33");
  reading = false;
  sync(latest ? latest.newValue : initial.t33);
}
start().catch(unavailable);
