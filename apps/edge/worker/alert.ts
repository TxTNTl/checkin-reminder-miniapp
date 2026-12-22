import type { AlertView } from "./protocol.js";
import { limit } from "./queue.js";

declare const chrome: { runtime: {
  id: string;
  sendMessage(value: unknown): Promise<Reply>;
  onMessage: { addListener(fn: (message: { op?: string }, sender: { id?: string }) => void): void };
} };
type Reply = AlertView | { code: string; play?: boolean };
const button = document.querySelector("button")!;
const title = document.querySelector("h1")!;
const status = document.querySelector("[role=status]")!;
const list = document.querySelector("main")!;
const params = new URL(location.href).searchParams;
const test = params.has("test");
let current: AlertView | undefined;
let closed = false;
let confirming = false;
let generation = 0;
const seen = new Set<string>();

function notice(text: string) { status.textContent = text; }
function finish() { closed = true; window.close(); }
function show(items: readonly { minute: string; day: string }[]) {
  title.textContent = (test ? "测试 · " : "") + "该打卡了！";
  list.replaceChildren(...items.map(item => {
    const section = document.createElement("section");
    const time = document.createElement("strong");
    time.textContent = item.minute;
    section.append(item.day + " · 北京时间", time, "请及时完成考勤打卡");
    return section;
  }));
  button.textContent = items.length > 1 ? "全部知道了（" + items.length + " 条）" : "知道了";
  button.disabled = confirming;
  list.scrollTop = list.scrollHeight;
}

async function chime() {
  let audio: AudioContext | undefined;
  try {
    audio = new AudioContext();
    await limit(audio.resume(), 1200);
    if (closed || audio.state !== "running") throw new Error("blocked");
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    const start = audio.currentTime;
    oscillator.frequency.value = 660;
    oscillator.frequency.setValueAtTime(880, start + .16);
    gain.gain.setValueAtTime(.09, start);
    gain.gain.exponentialRampToValueAtTime(.001, start + .52);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start();
    oscillator.stop(start + .55);
    const ctx = audio;
    oscillator.onended = () => { void ctx.close(); };
    return "played";
  } catch {
    if (audio && audio.state !== "closed") void audio.close();
    notice("提示音受限，请检查浏览器声音设置。");
    return "blocked";
  }
}

async function send(message: object) {
  try {
    const reply = await limit(chrome.runtime.sendMessage(message), 5000);
    return typeof reply?.code === "string" ? reply : { code: "UNKNOWN" };
  }
  catch { return { code: "UNKNOWN" }; }
}

function identity({ datasetId, sessionId, windowId }: AlertView) {
  return { datasetId, sessionId, windowId };
}

async function report(view: AlertView, item: AlertView["items"][number]) {
  const { key, claimRevision } = item;
  if (seen.has(key)) return;
  seen.add(key);
  const token = JSON.stringify([view.datasetId, view.sessionId, key]);
  if (item.rendered || sessionStorage.getItem(token)) {
    if (!item.rendered) notice("渲染回执未知，未重新请求播放。");
    if (item.sound === "attempted") notice("声音回执未知，不会重播。");
    if (item.sound === "blocked") notice("提示音受限。");
    return;
  }
  sessionStorage.setItem(token, "1");
  const ref = { ...identity(view), key, claimRevision };
  const result = await send({ ...ref, type: "rendered" });
  if (closed) return;
  if (result.code !== "APPLIED" && result.code !== "UNCHANGED") {
    notice("渲染回执未知，未播放提示音。");
    return;
  }
  if (result.code === "APPLIED" && "play" in result && result.play === true && !confirming
    && current?.items.some(i => i.key === key)) {
    const sound = await chime();
    const receipt = await send({ ...ref, type: "sound", result: sound });
    if (!["APPLIED", "UNCHANGED"].includes(receipt.code)) notice("声音回执未知，不会重播。");
  }
}

async function refresh() {
  const request = ++generation;
  const view = await send({ op: "list" });
  if (closed || request !== generation) return;
  if (!("items" in view) || view.code !== "READY" || view.sessionId !== params.get("session")
    || view.datasetId !== params.get("dataset")) {
    if (current) { notice("刷新失败，保留已核实的提醒。"); return; }
    closed = true;
    title.textContent = "无法核实本次提醒";
    notice("请关闭此窗口，在设置中检查提醒方式。");
    button.disabled = false;
    button.textContent = "关闭";
    return;
  }
  if (current && (view.revision < current.revision || view.windowId !== current.windowId)) return;
  const first = !current;
  current = view;
  show(view.items);
  if (first) button.focus();
  for (const item of view.items) void report(view, item).catch(() => notice("无法记录展示状态，未重试。"));
}

button.onclick = async () => {
  if (test || closed) return finish();
  if (confirming || !current) return;
  confirming = button.disabled = true;
  const submitted = { ...identity(current), keys: current.items.map(item => item.key) };
  const reply = await send({ ...submitted, type: "confirm" });
  if (reply.code === "APPLIED") return finish();
  const check = await send({ ...submitted, type: "verifyConfirm" });
  if (check.code === "CONFIRMED") return finish();
  notice(check.code === "STALE" ? "列表已更新，请重新确认。" :
    check.code === "OPEN" ? "确认未保存，请再试。" : "确认结果未知，保留当前提醒。");
  if (check.code === "STALE") await refresh();
  confirming = button.disabled = false;
};

if (test) {
  chrome.runtime.onMessage.addListener((m, sender) => {
    if (sender.id === chrome.runtime.id && m.op === "closePreview") finish();
  });
  show([{ day: "示例", minute: "09:30" }]);
  button.focus();
  if (params.get("test") === "1" && !sessionStorage.getItem("preview")) {
    sessionStorage.setItem("preview", "1");
    void chime();
  }
} else {
  chrome.runtime.onMessage.addListener((m, sender) => {
    if (!closed && sender.id === chrome.runtime.id && m.op === "refreshAlert") void refresh();
  });
  void refresh();
}
