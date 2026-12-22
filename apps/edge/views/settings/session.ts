import type { EditMessage, ErrorCode, NotificationRecord, Settings } from "../../../../packages/core/contracts/index.js";

type Edit = Extract<EditMessage, { type: "editSettings" }>;
type Patch = Edit["patch"];
type Values = Pick<Settings, keyof Patch>;
export type Permission = "granted" | "denied" | "unknown";
export type PreviewResult = "accepted" | "failed" | "unknown" | "RESULT_UNKNOWN" | "NO_GRANT" | "BUSY";
type Failure = { readonly code: ErrorCode | "UNINITIALIZED" };

export interface SettingsView {
  readonly datasetId: string;
  readonly revision: number;
  readonly settings: Values;
  readonly warning: string | null;
  readonly missed: boolean;
  readonly recent: readonly {
    readonly state: NotificationRecord["state"];
    readonly channel?: Settings["checkinMode"] | undefined;
    readonly reason?: string | undefined;
    readonly sound?: string | undefined;
  }[];
}

export interface SettingsPorts {
  read(): Promise<{ code: "READY"; view: SettingsView } | Failure>;
  edit(message: Edit): Promise<Failure | {
    code: "APPLIED" | "UNCHANGED";
    datasetId: string;
    revision: number;
    view: SettingsView;
    mayStillReceive: boolean;
  }>;
  permission(): Promise<Permission>;
  preview(request: { mode: Settings["checkinMode"]; sound: boolean }): Promise<PreviewResult>;
  back(): void;
}

// Losing the reply does not cancel a write. Only a later stable read can unlock it.
export async function bounded<T>(operation: () => Promise<T>): Promise<T | undefined> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      operation(),
      new Promise<undefined>(resolve => { timer = window.setTimeout(resolve, 8000); }),
    ]);
  } catch {
    return undefined;
  } finally {
    window.clearTimeout(timer);
  }
}

function sameSettings(a: Values, b: Values) {
  return a.checkinEnabled === b.checkinEnabled && a.missingEnabled === b.missingEnabled
    && a.checkinMode === b.checkinMode && a.popupSound === b.popupSound;
}

function valid(view: SettingsView, previous?: SettingsView) {
  const s = view?.settings;
  return typeof view?.datasetId === "string" && view.datasetId.trim() !== ""
    && Number.isSafeInteger(view.revision) && view.revision >= 0
    && typeof s?.checkinEnabled === "boolean" && typeof s.missingEnabled === "boolean"
    && typeof s.popupSound === "boolean" && (s.checkinMode === "system" || s.checkinMode === "popup")
    && Array.isArray(view.recent) && view.recent.every(row => typeof row?.state === "string")
    && typeof view.missed === "boolean" && (view.warning === null || typeof view.warning === "string")
    && (!previous || (view.datasetId === previous.datasetId && view.revision >= previous.revision
      && (view.revision !== previous.revision || sameSettings(s, previous.settings))));
}

const unknown = "保存结果未明，编辑和提醒已暂停，可能错过提醒。当前选择尚未核实，请重新检查。";
const blocked: Partial<Record<Failure["code"], string>> = {
  WRITE_UNKNOWN: unknown,
  INVALID_MESSAGE: "请求未通过校验，请重新打开设置。",
  UNTRUSTED: "无法验证页面来源，请从扩展重新打开。",
  INVALID_STATE: "设置状态异常，请重新检查。",
  WRITE_FAILED: "保存失败，仍使用原计划。请重新检查后再修改。",
  CORRUPT: "排班暂不可用，提醒已暂停核验。请保留原数据，检查有效副本。",
  UNINITIALIZED: "未找到排班数据。请核对 Edge 配置，勿清除数据。",
  UNSUPPORTED_VERSION: "数据版本不兼容，请使用匹配的扩展版本。",
  CLOCK_ERROR: "无法核对时间，请检查设备时钟。",
  STALE: "数据来源已变化，请重新打开设置。",
};

export class SettingsSession {
  view?: SettingsView;
  draft?: Values;
  message = "";
  locked = true;
  reading = false;
  private queue: Patch[] = [];
  private uncertain = false;
  private discarded = 0;
  private disposed = false;
  private inFlightReminder = false;

  constructor(private readonly ports: SettingsPorts, private readonly render: () => void) {}

  get saving() { return this.queue.length > 0; }
  dispose() { this.disposed = true; }

  async reload(conflict = false) {
    if (this.reading || this.saving || this.disposed) return;
    this.locked = this.reading = true;
    this.message = conflict ? "设置已变化，正在读取最新设置…" : "正在核对设置…";
    this.render();
    const result = await bounded(() => this.ports.read());
    if (this.disposed) return;
    this.reading = false;
    if (result?.code === "READY" && valid(result.view, this.view) && result.view.warning !== "WRITE_UNKNOWN") {
      this.view = result.view;
      this.draft = result.view.settings;
      this.uncertain = false;
      this.discarded = 0;
      this.locked = false;
      this.message = conflict ? "设置有冲突，已更新。请核对后重新选择。" : "";
    } else {
      if (result?.code === "WRITE_UNKNOWN" || (result?.code === "READY" && result.view?.warning === "WRITE_UNKNOWN")) {
        this.uncertain = true;
      }
      this.message = this.uncertain ? this.unknownMessage()
        : (result && result.code !== "READY" && blocked[result.code]) || "无法核实当前设置，请重新检查或重新打开设置。";
    }
    this.render();
  }

  toggle(key: "checkinEnabled" | "missingEnabled" | "popupSound") {
    const s = this.draft;
    if (!s || (key === "popupSound" && s.checkinMode !== "popup")) return;
    if (key === "checkinEnabled") this.enqueue({ checkinEnabled: !s.checkinEnabled });
    if (key === "missingEnabled") this.enqueue({ missingEnabled: !s.missingEnabled });
    if (key === "popupSound") this.enqueue({ popupSound: !s.popupSound });
  }

  select(checkinMode: Values["checkinMode"]) {
    if (checkinMode !== this.draft?.checkinMode) this.enqueue({ checkinMode });
  }

  private enqueue(patch: Patch) {
    if (!this.draft || this.locked || this.disposed) return;
    this.draft = { ...this.draft, ...patch };
    this.queue.push(patch);
    this.message = "正在保存，原设置仍可能生效…";
    this.render();
    if (this.queue.length === 1) void this.flush();
  }

  private unknownMessage() {
    return unknown + (this.discarded ? "另有 " + this.discarded + " 项后续操作未提交。" : "");
  }

  private async flush() {
    // Preserve off/on transitions even when the last value matches the first.
    while (this.queue[0] && this.view && !this.disposed) {
      const { datasetId, revision: baseRevision } = this.view;
      const patch = this.queue[0];
      const result = await bounded(() => this.ports.edit({ type: "editSettings", datasetId, baseRevision, patch }));
      if (this.disposed) return;
      if ((result?.code === "APPLIED" || result?.code === "UNCHANGED")
        && result.datasetId === datasetId && valid(result.view, this.view)
        && result.view.warning !== "WRITE_UNKNOWN" && result.view.revision === result.revision
        && (result.code === "APPLIED" ? result.revision === baseRevision + 1 : result.revision === baseRevision)) {
        this.view = result.view;
        this.inFlightReminder ||= result.mayStillReceive;
        this.queue.shift();
        if (!this.saving) {
          this.draft = result.view.settings;
          this.message = result.code === "APPLIED" ? "设置已保存" : "设置未变化";
          if (this.inFlightReminder) this.message += "，之前发起的提醒仍可能收到。";
          this.inFlightReminder = false;
        }
        this.render();
        continue;
      }
      this.discarded = this.queue.length - 1;
      this.inFlightReminder = false;
      this.queue = [];
      this.locked = true;
      const code = result?.code;
      if (code === "CONFLICT") {
        await this.reload(true);
        return;
      }
      // Treat missing, malformed and unrecognized replies as uncertain.
      const knownFailure = code && code !== "APPLIED" && code !== "UNCHANGED"
        && code !== "WRITE_UNKNOWN" && Object.hasOwn(blocked, code) ? blocked[code] : undefined;
      this.uncertain = !knownFailure;
      if (knownFailure) this.draft = this.view.settings;
      this.message = knownFailure ?? this.unknownMessage();
      this.render();
    }
  }
}
