import { alarmName, createScheduler } from "./scheduler.js";

const enqueue = createScheduler(chrome, Date.now);

chrome.runtime.onInstalled.addListener(() => enqueue({ source: "install" }));
chrome.runtime.onStartup.addListener(() => enqueue({ source: "startup" }));
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === alarmName) enqueue({ source: "alarm", scheduled: alarm.scheduledTime });
});
chrome.notifications.onClicked.addListener(key => enqueue({ source: "click", key }));
chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !["inspect", "add", "clear"].includes(request?.source)) {
    return false;
  }
  enqueue({ source: request.source, kind: request.kind, value: request.value }).then(
    data => respond({ data }),
    error => respond({ error: error.message || "操作失败，请核查本地存储。" })
  );
  return true;
});

// 每次脚本重新求值都补查，覆盖仅由消息或其他事件唤起的新 Worker。
enqueue({ source: "load" });
