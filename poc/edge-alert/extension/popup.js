import { beijing, minute, parseMinute } from "./rules.js";

const el = id => document.getElementById(id);
const stamp = ms => ms == null ? "—" : beijing(ms).replace("T", " ");
const states = {
  created: "已创建窗口", merged: "已合并到窗口", pending: "待执行", accepted: "已受理", failed: "失败", expired: "已过期",
  claimed: "结果未知", unknown: "结果未知"
};
const reasons = {
  windowCheck: "无法核实旧窗口", windowCreate: "窗口创建调用失败",
  windowReceipt: "窗口编号未知", windowReady: "窗口页面未确认就绪",
  midnight: "已跨北京日", late: "超过 10 分钟", denied: "扩展通知被拒绝",
  permission: "无法核实通知权限", receipt: "未取得可靠回执",
  interrupted: "认领后中断，可能漏发", early: "时钟回拨"
};
const sources = {
  load: "Worker 载入", install: "安装或更新", startup: "配置文件启动",
  alarm: "闹钟", inspect: "界面复核", add: "添加", click: "通知点击"
};
const permissions = { granted: "已允许", denied: "已拒绝", unknown: "未知" };
const time = el("time");
const date = el("date");
const kind = el("kind");
const message = el("message");

function setInput(ms) {
  const value = beijing(ms);
  date.value = value.slice(0, 10);
  time.value = value.slice(11, 16);
}

function entry(parent, lines) {
  const block = document.createElement("div");
  block.className = "entry";
  block.textContent = lines.join("\n");
  parent.append(block);
}

const modes = [...document.querySelectorAll('input[name="mode"]')];
const sounds = { off: "已关闭", waiting: "未回执", attempted: "播放结果未知", played: "已开始播放",
  blocked: "浏览器限制播放", error: "播放失败" };

let savedPrefs;
function renderPrefs(prefs) {
  savedPrefs = prefs;
  for (const mode of modes) mode.checked = prefs.checkinMode === mode.value;
  el("sound").checked = prefs.popupSound;
  el("sound").disabled = prefs.checkinMode !== "popup";
}

function render({ run, permission, alarm, prefs }) {
  renderPrefs(prefs);
  el("now").textContent = stamp(Date.now()).slice(0, 19);
  el("permission").textContent = permissions[permission] || "未知";
  el("alarm").textContent = alarm.actual == null ? (alarm.mismatch ? "未确认" : "无") : stamp(alarm.actual);
  el("warning").textContent = alarm.mismatch
    ? "后台提醒待恢复，请刷新复核。预期唤醒 " + stamp(alarm.expected) : "";
  const events = run?.events ?? [];
  const problem = events.find(e => e.mode === "popup" &&
    (e.state === "unknown" || e.closeReason === "unverified" || (["created", "merged"].includes(e.state) && !e.rendered) ||
     ["attempted", "error", "blocked"].includes(e.sound)));
  el("issues").textContent = problem
    ? stamp(problem.due).slice(0, 16) + " · " + (reasons[problem.reason] ||
      (problem.closeReason === "unverified" ? "关闭前未确认渲染" :
        !problem.rendered ? "尚未收到渲染回执" : sounds[problem.sound])) +
      "。可切回系统通知，已处理的点不会重发。" : "";
  el("count").textContent = "实验记录 · " + events.length + " / 64";
  el("run").textContent = run ? "轮次 " + run.id + " · 已受理不代表系统展示" : "暂无计划";
  const open = new Set([...document.querySelectorAll("#events details[open]")].map(item => item.id));
  el("events").replaceChildren();
  for (const e of events) {
    const detail = document.createElement("details");
    detail.id = e.key;
    const summary = document.createElement("summary");
    summary.textContent = (e.kind === "checkin" ? "打卡 " : "检查 ") + stamp(e.due).slice(0, 16);
    const state = document.createElement("span");
    state.textContent = e.confirmed ? "用户已确认" : e.closed ? "窗口已关闭" : states[e.state];
    summary.prepend(state);
    detail.append(summary);
    const lines = ["计划 " + stamp(e.due) + " · " + e.due + " ms", "添加 " + stamp(e.added)];
    if (e.executed != null) {
      lines.push(sources[e.source] + " · Worker " + e.worker,
        "回调 " + stamp(e.callback), "执行 " + stamp(e.executed) + " · 延迟 " + e.delay + " ms",
        "权限 " + (permissions[e.permission] || "未检查"), "认领 " + stamp(e.claimed),
        "调用 " + stamp(e.called) + (e.called == null ? "" : " · 延迟 " + (e.called - e.due) + " ms"),
        "返回 " + stamp(e.returned),
        "点击 " + stamp(e.clicked) + (e.openFailed ? " · 打开失败" : ""));
      lines.push("渠道 " + (e.mode === "popup" ? "醒目弹窗" : "系统通知"));
      if (e.mode === "popup") {
        lines.push("窗口 " + (e.reused ? "复用" : e.created ? "已创建" : "未确认创建") +
          " · " + stamp(e.created), "页面渲染 " + stamp(e.rendered),
          "声音 " + (sounds[e.sound] ?? "未尝试"), "用户确认 " + stamp(e.confirmed),
          "关闭 " + stamp(e.closed) + (e.closeReason === "lost" ? "（复核时窗口已失效）" :
            e.closeReason === "unverified" ? "（渲染未知）" : ""));
      }
      if (e.reason) lines.push(reasons[e.reason] + "，不重发");
    }
    entry(detail, lines);
    el("events").append(detail);
    detail.open = open.has(e.key) || location.hash === "#" + e.key;
    if (location.hash === "#" + e.key) summary.focus();
  }
  el("wakes").replaceChildren();
  for (const w of run?.wakes ?? []) {
    const lines = [stamp(w.at) + " · " + sources[w.source] + " · " + w.worker];
    if (w.scheduled != null) lines.push("触发闹钟原定 " + stamp(w.scheduled));
    const first = w.guard ?? w.alarm;
    if (first) lines.push("登记前 " + (first.before === undefined ? "未知" : stamp(first.before)));
    if (w.guard) lines.push("处理时登记 " + stamp(w.guard.actual) + (w.guard.mismatch ? "（异常）" : ""));
    if (w.alarm) lines.push("预期 " + stamp(w.alarm.expected) + " → 实际 " + stamp(w.alarm.actual)
      + (w.alarm.mismatch ? "（异常）" : ""));
    else lines.push("处理未完成");
    entry(el("wakes"), lines);
  }
}

async function send(request) {
  const buttons = document.querySelectorAll("button");
  for (const b of buttons) b.disabled = true;
  el("methods").disabled = true;
  message.className = "";
  message.textContent = "正在核查…";
  try {
    const response = await chrome.runtime.sendMessage(request);
    if (response?.error) throw new Error(response.error);
    if (request.source === "configure" || request.source === "preview") {
      renderPrefs(response.data.prefs);
      message.textContent = request.source === "preview" ? "已调用测试提醒" : "提醒设置已保存";
      return;
    }
    render(response.data);
    if (request.source === "add" && request.kind === "checkin") {
      setInput(parseMinute(request.value) + minute);
    }
    message.textContent = { add: "计划已保存", clear: "本轮已清除", inspect: "已复核，时间为本次快照" }[request.source];
  } catch (error) {
    if (request.source === "configure" && savedPrefs) renderPrefs(savedPrefs);
    message.className = "error";
    message.textContent = error.message + (request.source === "preview" ? "" : " 请刷新确认最新状态。");
  } finally {
    el("methods").disabled = false;
    for (const b of buttons) b.disabled = false;
  }
}

for (const mode of modes) mode.onchange = () => send({ source: "configure", checkinMode: mode.value });
el("sound").onchange = () => send({ source: "configure", popupSound: el("sound").checked });
el("preview").onclick = () => send({
  source: "preview",
  area: { left: screen.availLeft, top: screen.availTop, width: screen.availWidth, height: screen.availHeight }
});
el("version").textContent = "T-33 · v" + chrome.runtime.getManifest().version;
setInput(Date.now() + 3 * minute);
kind.onchange = () => {
  time.disabled = kind.value === "missing";
  if (time.disabled) time.value = "20:00";
};
el("plan").onsubmit = event => {
  event.preventDefault();
  send({ source: "add", kind: kind.value, value: date.value + "T" + time.value });
};
el("inspect").onclick = () => send({ source: "inspect" });
el("clear").onclick = () => {
  if (confirm("删除本轮全部计划、日志和防重记录？已交给系统的通知可能仍会展示。")) {
    send({ source: "clear" });
  }
};
send({ source: "inspect" });
