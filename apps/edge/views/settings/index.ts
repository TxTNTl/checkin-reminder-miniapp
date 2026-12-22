import { button, el, icon } from "../calendar/dom.js";
import { bounded, SettingsSession } from "./session.js";
import type { Permission, PreviewResult, SettingsPorts, SettingsView } from "./session.js";
export type { Permission, PreviewResult, SettingsPorts, SettingsView } from "./session.js";

const permissionHelp = "请检查 Edge 扩展的通知权限，在 Windows「设置 → 系统 → 通知」或 macOS「系统设置 → 通知」中允许 Microsoft Edge，并检查勿扰或专注模式。恢复后只提醒未来事件。";
const popupHelp = "可切回系统通知，仅影响后续打卡。";
const previewText: Record<PreviewResult, string> = {
  accepted: "测试请求已受理，不保证实际看到或听到。",
  failed: "测试请求失败，请检查所选提醒方式。",
  unknown: "测试结果未知，不会自动重试。",
  RESULT_UNKNOWN: "测试结果未知，不会自动重试。",
  NO_GRANT: "无法确认通知权限，请检查权限后再测试。",
  BUSY: "已有提醒窗，请先查看该窗口，再测试效果。",
};

function diagnostics(view: SettingsView) {
  const notes = new Set<string>();
  if (view.warning === "ALARM_FAILED") notes.add("后台提醒待恢复，请重新打开月历核对。");
  else if (view.warning === "WINDOW_INVALID") notes.add("提醒窗口不可用。" + popupHelp);
  else if (view.warning === "RESULT_UNKNOWN") notes.add("提醒结果未知，不会重发。");
  else if (view.warning) notes.add("后台提醒异常，请重新打开月历核对。");
  if (view.missed) notes.add("可能错过提醒，请查看月历。过期提醒不会补发。");
  for (const row of view.recent) {
    const popup = row.channel === "popup";
    if (row.state === "unknown" || row.state === "claimed") {
      notes.add((popup ? "弹窗" : "通知") + "结果未知，不会重发。" + (popup ? popupHelp : ""));
    } else if (row.state === "failed") {
      if (popup) notes.add("提醒窗口未能打开。" + popupHelp);
      else if (row.reason === "NO_GRANT" || row.reason === "PERMISSION_UNKNOWN") {
        notes.add("曾因通知权限不足或无法核实而跳过提醒，请检查权限。");
      } else notes.add("系统通知请求失败，请检查系统通知设置。");
    }
    if (row.sound === "blocked") notes.add("弹窗声音受限，请检查静音和播放权限。仍可查看弹窗。");
    if (row.sound === "attempted") notes.add("弹窗声音结果未确认，不会补播。");
  }
  return [...notes].join("\n");
}

export function mountSettings(root: HTMLElement, ports: SettingsPorts) {
  const session = new SettingsSession(ports, render);
  const page = el("div", "settings");
  const header = el("header");
  const back = button("返回月历", "icon-only", () => ports.back(), "back");
  header.append(back, el("h1", "", "提醒设置"), el("span", "st-note", "北京时间"));
  const controls = el("div");
  const feedback = el("p", "st-feedback");
  feedback.setAttribute("role", "status");
  const reload = button("重新检查", "st-reload", async () => {
    await session.reload();
    if (page.isConnected && document.activeElement === document.body) {
      (session.locked ? reload : checkin.row).focus();
    }
  });

  function toggle(key: "checkinEnabled" | "missingEnabled" | "popupSound", label: string,
    hint: string, glyph?: "clock" | "gap") {
    const row = button(label, "st-toggle", () => session.toggle(key));
    row.setAttribute("role", "switch");
    const copy = el("span", "st-copy");
    const detail = el("span", "st-note", hint);
    detail.id = "st-" + key;
    row.setAttribute("aria-describedby", detail.id);
    copy.append(el("strong", "", label), detail);
    const state = el("span", "st-state");
    row.replaceChildren(copy, state, el("span", "st-track"));
    if (glyph) {
      const tile = el("span", "st-tile");
      tile.append(icon(glyph));
      row.prepend(tile);
    }
    return { row, detail, update(on: boolean, disabled: boolean) {
      row.setAttribute("aria-checked", String(on));
      state.textContent = on ? "开" : "关";
      row.disabled = disabled;
    } };
  }

  const checkin = toggle("checkinEnabled", "打卡提醒", "按当天班次的每个时间点提醒", "clock");
  const missing = toggle("missingEnabled", "排班缺失提醒", "每天 20:00 检查明天起 5 天", "gap");
  missing.detail.append(el("span", "", "有缺口时仅发一条系统通知"));
  const modes = el("fieldset", "st-modes");
  modes.append(el("legend", "", "打卡提醒方式"));
  function radio(mode: "system" | "popup", label: string) {
    const option = el("label");
    const input = el("input");
    input.type = "radio";
    input.name = "st-checkin-mode";
    input.value = mode;
    input.onchange = () => session.select(mode);
    input.onkeydown = event => {
      if (event.key === "Enter") {
        event.preventDefault();
        if (!event.repeat) input.click();
      }
    };
    option.append(input, label);
    modes.append(option);
    return input;
  }
  const system = radio("system", "系统通知");
  const popup = radio("popup", "醒目弹窗");
  const sound = toggle("popupSound", "弹窗声音", "");
  controls.append(checkin.row, missing.row, modes, sound.row);

  const status = el("section", "st-status");
  const statusLine = el("div", "st-line");
  const permissionLabel = el("strong");
  permissionLabel.setAttribute("role", "status");
  const inspect = button("检查权限", "st-inspect", () => void checkPermission());
  const advice = el("p", "st-note");
  statusLine.append(permissionLabel, inspect);
  const recent = el("p", "st-note");
  status.append(statusLine, advice, recent);
  const issues = el("p", "st-issues");
  issues.setAttribute("role", "status");
  const test = button("测试提醒效果", "st-test", () => void preview());
  const outcome = el("p", "st-outcome");
  outcome.setAttribute("role", "status");
  const limits = el("p", "st-note st-limits",
    "请保持设备清醒，保留当前配置的 Edge 窗口，并允许通知、关闭勿扰或专注模式。关窗、退出或休眠可能延迟或错过提醒。Windows 后台可靠性仍在验证。");
  const help = el("details");
  help.append(el("summary", "", "没有收到提醒？"),
    el("p", "", permissionHelp),
    el("p", "", "关闭打卡提醒不会清除排班或关闭缺失检查。缺失提醒须在北京时间 20:00 前保存开启，整点或以后开启从次日检查。"),
    el("p", "", "打卡仅在北京当天迟到不超过 10 分钟时可补发，缺失检查可补到当天结束。切换方式不会重发历史提醒。"),
    el("p", "", "弹窗可合并多个打卡点，关闭只结束展示，不代表完成打卡。窗口或声音受限时可改用系统通知。"));
  page.append(header, controls, feedback, reload, status, issues, test, outcome, limits, help);
  root.replaceChildren(page);

  let permission: Permission = "unknown";
  let checking = false;
  let testing = false;
  let previewVersion = 0;
  function render() {
    const { draft, locked, reading, saving, view } = session;
    back.disabled = saving;
    controls.hidden = !draft;
    if (draft) {
      const isPopup = draft.checkinMode === "popup";
      checkin.update(draft.checkinEnabled, locked);
      missing.update(draft.missingEnabled, locked);
      modes.disabled = locked;
      system.checked = !isPopup;
      popup.checked = isPopup;
      sound.update(isPopup && draft.popupSound, locked || !isPopup);
      sound.detail.textContent = isPopup ? "播放可能受系统限制" : "仅醒目弹窗可选，通知声音由系统管理";
      if (saving) {
        previewVersion++;
        outcome.textContent = "";
      }
    }
    feedback.textContent = session.message;
    feedback.classList.toggle("st-error", locked && !reading);
    reload.hidden = !locked || reading;
    inspect.disabled = checking || testing;
    permissionLabel.textContent = "通知权限 · " + (checking ? "检查中…" :
      permission === "granted" ? "已允许" : permission === "denied" ? "已拒绝" : "未核实");
    status.classList.toggle("st-warn", !checking && permission !== "granted");
    advice.textContent = checking || permission === "granted"
      ? "系统受理不保证实际看到，请留意专注模式。"
      : "仍可排班。系统通知暂不可用。" + permissionHelp;
    const latest = view?.recent[0];
    recent.textContent = latest?.state === "accepted"
      ? "最近一次" + (latest.channel === "popup" ? "弹窗" : "系统通知") + "请求已受理，实际展示情况未知。" : "";
    issues.textContent = view ? diagnostics(view) : "";
    test.disabled = locked || saving || testing || (draft?.checkinMode === "system" && (checking || permission !== "granted"));
    test.textContent = testing ? "正在请求测试…" : "测试提醒效果";
  }

  async function checkPermission() {
    outcome.textContent = "";
    checking = true;
    render();
    const result = await bounded(() => ports.permission());
    permission = result === "granted" || result === "denied" ? result : "unknown";
    checking = false;
    render();
  }

  async function preview() {
    if (test.disabled || !session.view) return;
    const { checkinMode: mode, popupSound } = session.view.settings;
    const current = previewVersion;
    testing = true;
    outcome.textContent = "";
    render();
    const result = await bounded(() => ports.preview({ mode, sound: mode === "popup" && popupSound }));
    testing = false;
    if (current === previewVersion && !session.locked) {
      const code = result && Object.hasOwn(previewText, result) ? result : "unknown";
      if (code === "NO_GRANT") permission = "unknown";
      outcome.textContent = previewText[code] + (mode === "popup" && ["failed", "unknown", "RESULT_UNKNOWN"].includes(code)
        ? popupHelp : "");
    }
    render();
  }

  void session.reload();
  void checkPermission();
  back.focus();
  return () => {
    session.dispose();
    page.remove();
  };
}
