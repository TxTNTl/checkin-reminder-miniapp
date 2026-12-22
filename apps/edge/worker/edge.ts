import { isDateKey } from "../../../packages/core/index.js";
import { LocalStore } from "../store/index.js";
import { Controller, notificationId } from "./controller.js";
import type { Platform } from "./delivery.js";
import type { Identity, Source } from "./protocol.js";
import { Queue } from "./queue.js";

interface Sender {
  id?: string; origin?: string; url?: string; documentId?: string; frameId?: number;
  tab?: { id?: number; windowId?: number };
  documentLifecycle?: string;
}
interface Context {
  contextId: string; documentOrigin: string;
  documentId: string; documentUrl: string; windowId: number; tabId: number; frameId: number; contextType: string;
}
interface Listener<T extends unknown[]> { addListener(callback: (...args: T) => void): void }
interface WindowInfo { id?: number; type?: string }
export interface Edge {
  runtime: {
    id: string;
    getURL(path: string): string;
    getContexts(filter: object): Promise<Context[]>;
    sendMessage(value: unknown): Promise<unknown>;
    onMessage: { addListener(handler: (m: unknown, sender: Sender, reply: (r: unknown) => void) => boolean): void };
    onInstalled: Listener<[{ reason: string }]>;
    onStartup: Listener<[]>;
  };
  alarms: {
    get(name: string): Promise<{ scheduledTime: number } | undefined>;
    create(name: string, options: { when: number }): Promise<void>;
    clear(name: string): Promise<boolean>;
    onAlarm: Listener<[{ name: string }]>;
  };
  notifications: {
    getPermissionLevel(): Promise<string>;
    create(id: string, options: object): Promise<string>;
    onClicked: Listener<[string]>;
  };
  windows: {
    getAll(): Promise<WindowInfo[]>;
    create(options: object): Promise<WindowInfo | undefined>;
    update(id: number, options: object): Promise<WindowInfo>;
    onRemoved: Listener<[number]>;
  };
  tabs: {
    create(options: object): Promise<unknown>;
    update(id: number, options: object): Promise<unknown>;
  };
}

const alarmName = "checkin-next";

export function connect(edge: Edge, now = Date.now) {
  const { runtime, alarms, notifications, windows, tabs } = edge;
  const home = runtime.getURL("index.html");
  const alert = runtime.getURL("apps/edge/worker/alert.html");
  const preview = alert + "?test=";
  const business = alert + "?dataset=";
  const sessions = () => runtime.getContexts({ contextTypes: ["TAB"] });
  const address = (dataset: string, session: string) =>
    business + encodeURIComponent(dataset) + "&session=" + encodeURIComponent(session);
  const origin = "chrome-extension://" + runtime.id;
  function isApp(url: string) {
    if (url === home) return true;
    if (!url.startsWith(home + "?date=")) return false;
    const [date, kind, extra] = url.slice(home.length + 6).split("&");
    return isDateKey(date) && extra === undefined
      && (kind === undefined || kind === "kind=missing" || kind === "kind=checkin");
  }

  // On Edge the toolbar and its child frames can both lack documentId,
  // frameId and tab. Never filter down to frame 0 before checking ambiguity.
  async function toolbar() {
    const contexts = await runtime.getContexts({});
    const candidates = contexts.filter(c => c.contextType === "POPUP"
      || (c.documentUrl === home && c.contextType !== "TAB"));
    const [doc] = candidates;
    if (candidates.length !== 1 || !doc || doc.contextType !== "POPUP" || doc.frameId !== 0
      || doc.tabId !== -1 || doc.documentUrl !== home || doc.documentOrigin !== origin
      || !doc.contextId || !doc.documentId) return null;
    return doc;
  }

  function sourceCheck(sender: Sender): () => Promise<Source> {
    if (sender.id !== runtime.id || sender.origin !== origin || !sender.url) return async () => null;
    if (sender.documentId !== undefined) return () => identifyDocument(sender);
    if (sender.url !== home || sender.tab !== undefined || sender.frameId !== undefined
      || sender.documentLifecycle !== undefined) return async () => null;
    // Bind at ingress, before waiting behind any pending write. A reopened
    // popup must not authorize requests queued by the previous document.
    const received = toolbar().catch(() => null);
    return async () => {
      const first = await received;
      if (!first) return null;
      const live = await toolbar();
      return live?.contextId === first.contextId && live.documentId === first.documentId ? "app" : null;
    };
  }

  async function identifyDocument(sender: Sender): Promise<Source> {
    if (!sender.documentId || !sender.url || (sender.frameId !== undefined && sender.frameId !== 0)
      || (sender.documentLifecycle !== undefined && sender.documentLifecycle !== "active")) return null;
    const docs = await runtime.getContexts({ documentIds: [sender.documentId] });
    const [doc] = docs;
    if (docs.length !== 1 || !doc || doc.documentId !== sender.documentId || doc.documentOrigin !== origin
      || doc.documentUrl !== sender.url || doc.frameId !== 0) return null;
    if (doc.contextType === "POPUP")
      return sender.url === home && !sender.tab && doc.tabId === -1 ? "app" : null;
    if (sender.frameId !== 0 || sender.tab?.id !== doc.tabId || sender.tab.windowId !== doc.windowId) return null;
    if (doc.contextType === "TAB" && isApp(sender.url)) return "app";
    if (doc.contextType !== "TAB" || !sender.url.startsWith(business)) return null;
    const params = new URL(sender.url).searchParams;
    const datasetId = params.get("dataset"), sessionId = params.get("session");
    if (!datasetId || !sessionId || sender.url !== address(datasetId, sessionId)) return null;
    const id = { datasetId, sessionId, windowId: doc.windowId };
    return await inspect(id) === "present" ? id : null;
  }

  async function inspect(id: Identity) {
    const win = (await windows.getAll()).find(w => w.id === id.windowId);
    if (!win) return "absent" as const;
    if (win.type !== "popup") return "reused" as const;
    for (let i = 0; i < 16; i++) {
      const docs = (await sessions()).filter(doc => doc.windowId === id.windowId && doc.frameId === 0);
      if (docs.some(doc => doc.documentUrl === address(id.datasetId, id.sessionId))) return "present" as const;
      if (docs.length) return "reused" as const;
      // An empty context list during creation/reload does not prove window reuse.
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error("WINDOW_INVALID");
  }

  const options = (url: string) => ({ type: "popup", width: 420, height: 380, url });
  async function notify(id: string, title: string, message: string): Promise<"accepted" | "failed" | "unknown"> {
    try {
      const response = await notifications.create(id, { type: "basic", title, message,
        iconUrl: runtime.getURL("apps/edge/worker/clock.png") });
      return response === id ? "accepted" : "unknown";
    } catch { return "failed"; }
  }

  const api: Platform = {
    async permission() {
      const value = await notifications.getPermissionLevel();
      return value === "granted" || value === "denied" ? value : "unknown";
    },
    inspect,
    async prepareWindow() {
      if ((await sessions()).some(doc => doc.documentUrl?.startsWith(preview))) {
        // Ask the preview itself to close. Never close a tab by a possibly stale number.
        await runtime.sendMessage({ op: "closePreview" }).catch(() => undefined);
      }
      return true;
    },
    async popup(datasetId, existing) {
      // Start the platform call synchronously. Never wait for page receipts here.
      try {
        if (existing) {
          const win = await windows.update(existing.windowId, { drawAttention: true });
          if (win.id !== existing.windowId) return "unknown";
          return { windowId: existing.windowId, sessionId: existing.sessionId, action: "merged" };
        }
        const sessionId = crypto.randomUUID();
        const win = await windows.create(options(address(datasetId, sessionId)));
        return win?.id === undefined ? "unknown" : { windowId: win.id, sessionId, action: "created" };
      } catch { return "failed"; }
    },
    refresh() {
      void runtime.sendMessage({ op: "refreshAlert" }).catch(() => {
        // New pages also read on load. No request to reopen or replay.
      });
    },
    notify(datasetId, row) {
      const id = notificationId(datasetId, row.key);
      return row.kind === "checkin"
        ? notify(id, row.minute + " 打卡提醒", "原计划为北京时间 " + row.minute + "，请前往考勤工具打卡。")
        : notify(id, "未来 5 天还有 " + row.missingCount + " 天未排班", "最早缺失日期为 " + row.targetDate + "，点击查看月历。");
    },
    async preview({ mode, sound }) {
      if (mode === "system") {
        if (await api.permission() !== "granted") return "NO_GRANT";
        return notify("test/" + crypto.randomUUID(), "测试 · 打卡提醒", "这是测试通知，不影响排班。");
      }
      if ((await sessions()).some(c => c.documentUrl?.startsWith(alert + "?"))) return "BUSY";
      const win = await windows.create(options(preview + Number(sound)));
      return win?.id === undefined ? "RESULT_UNKNOWN" : "accepted";
    },
    async locate(day, kind) {
      const url = home + "?date=" + day + "&kind=" + kind;
      const tab = (await sessions()).find(c => c.documentUrl === url && c.frameId === 0);
      if (!tab) {
        await tabs.create({ url });
        // Creation can resolve before the new document is present in getContexts.
        for (let i = 0; i < 20; i++) {
          if ((await sessions()).some(c => c.documentUrl === url)) return;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error("ROUTE_FAILED");
      } else {
        await tabs.update(tab.tabId, { active: true });
        await windows.update(tab.windowId, { focused: true });
      }
    },
  };

  const controller = new Controller(new Queue(new LocalStore(now)), api, {
    async get() { return (await alarms.get(alarmName))?.scheduledTime ?? null; },
    replace(when) { return when === null ? alarms.clear(alarmName) : alarms.create(alarmName, { when }); },
  }, now);
  runtime.onInstalled.addListener(info => { void controller.installed(info.reason); });
  runtime.onStartup.addListener(() => { void controller.wake(); });
  alarms.onAlarm.addListener(a => { if (a.name === alarmName) void controller.wake(); });
  notifications.onClicked.addListener(id => { void controller.clicked(id); });
  windows.onRemoved.addListener(id => { void controller.removed(id); });
  runtime.onMessage.addListener((m, sender, reply) => {
    const identify = sourceCheck(sender);
    void controller.request(m, () => identify().catch(() => null)).then(reply);
    return true;
  });
  // The initial read may precede onInstalled. It must not initialize a missing DB.
  void controller.wake(true);
  return controller;
}
