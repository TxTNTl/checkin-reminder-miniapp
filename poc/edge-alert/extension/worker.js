import { alarmName, createScheduler } from "./scheduler.js";

const enqueue = createScheduler(chrome, Date.now);

chrome.runtime.onInstalled.addListener(() => enqueue({ source: "install" }));
chrome.runtime.onStartup.addListener(() => enqueue({ source: "startup" }));
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === alarmName) enqueue({ source: "alarm", scheduled: alarm.scheduledTime });
});
chrome.notifications.onClicked.addListener(key => {
  if (!key.startsWith("preview-")) enqueue({ source: "click", key });
});
chrome.windows.onRemoved.addListener(windowId => enqueue({ source: "removed", windowId }));
chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !request) return false;
  const { source, session } = request;
  if (source === "hello") return false; // 由创建窗口时的短期监听器处理
  if (["confirm", "rendered", "sound"].includes(source)) {
    if (!sender.tab || typeof session !== "string" ||
        sender.url !== chrome.runtime.getURL("alert.html?session=" + session) ||
        (source !== "sound" && !Array.isArray(request.keys))) return false;
  } else if (!["inspect", "add", "clear", "configure", "preview"].includes(source)) {
    return false;
  }
  enqueue({ ...request, windowId: sender.tab?.windowId }).then(
    data => respond({ data }),
    error => respond({ error: error.message || "操作失败，请核查本地存储。" })
  );
  return true;
});

// 每次脚本重新求值都补查，覆盖仅由消息或其他事件唤起的新 Worker。
enqueue({ source: "load" });
