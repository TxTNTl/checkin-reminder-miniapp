import { addDays, beijingDay, isDateKey, nextFiveDays, resolveShift, toInstant } from "../../../packages/core/index.js";
import type { DateKey, EditMessage } from "../../../packages/core/index.js";
import { CalendarController } from "../views/calendar/controller.js";
import { mountSettings, type Permission, type PreviewResult } from "../views/settings/index.js";
import { mountShiftManager, type ShiftFailure, type ShiftView } from "../views/shifts/index.js";
import type { view } from "../worker/protocol.js";

type View = Extract<ReturnType<typeof view>, { datasetId: string }>;
type Edit = Exclude<EditMessage, { type: "confirmImport" }>;
type Saved = { code: "APPLIED" | "UNCHANGED"; view: View; datasetId: string; revision: number; mayStillReceive: boolean };
type Read = { code: "READY"; view: View };
type Failure = ShiftFailure | { code: "UNINITIALIZED" };
interface Runtime {
  sendMessage(m: { op: "view" }): Promise<Read | Failure>;
  sendMessage(m: Edit): Promise<Saved | Failure>;
  sendMessage(m: { op: "permission" }): Promise<{ code: "READY"; permission: Permission } | Failure>;
  sendMessage(m: { op: "preview"; mode: "system" | "popup"; sound: boolean }): Promise<{ code: PreviewResult } | Failure>;
}
declare const chrome: { runtime: Runtime; extension: { getViews(filter: { type: "popup" }): Window[] } };

const root = document.querySelector("main")!;
const notice = document.querySelector<HTMLElement>("#notice")!;
document.body.classList.toggle("toolbar", chrome.extension.getViews({ type: "popup" }).includes(window));
let current: View | undefined;
let stop = () => {};
let refreshShifts: ((next: ShiftView) => void) | undefined;
let midnight: number | undefined;

function accept(v: View, inFlight = false) {
  if (!v || !v.datasetId || !Number.isSafeInteger(v.revision) || v.revision < 0 ||
    !isDateKey(v.today) || beijingDay(v.asOf) !== v.today || !Array.isArray(v.shifts) ||
    !Array.isArray(v.schedules) || !v.settings || !Array.isArray(v.recent)) throw Error("INVALID_STATE");
  if (current && (current.datasetId !== v.datasetId || current.revision > v.revision)) throw Error("STALE");
  if (v.warning === "WRITE_UNKNOWN") throw Error("WRITE_UNKNOWN");
  current = v;
  const notes = [];
  if (v.warning) notes.push(v.warning === "ALARM_FAILED" ? "后台提醒待恢复，请重新打开月历核对。" : "提醒异常，请查看提醒设置。");
  if (v.missed) notes.push("可能错过提醒，过期不补发。");
  if (inFlight) notes.push("此前已发起的提醒仍可能收到。");
  if (!v.settings.checkinEnabled) notes.push("打卡提醒已关闭。");
  notice.textContent = notes.join(" ");
}

function failure(error: Failure): ShiftFailure {
  if (error.code === "UNINITIALIZED") {
    notice.textContent = "未找到排班库，请核对 Edge 配置。请勿清除数据。";
    return { code: "INVALID_STATE" };
  }
  return error;
}

async function read() {
  const result = await chrome.runtime.sendMessage({ op: "view" });
  if (result.code !== "READY") return failure(result);
  accept(result.view);
  return result.view;
}

async function save(message: Edit): Promise<Saved | ShiftFailure> {
  try {
    const result = await chrome.runtime.sendMessage(message);
    if (!("view" in result)) return failure(result);
    if (result.datasetId !== message.datasetId || result.view.datasetId !== result.datasetId ||
        result.revision !== result.view.revision || !(result.code === "APPLIED"
          ? result.revision > message.baseRevision
          : result.code === "UNCHANGED" && result.revision === message.baseRevision)) throw Error("WRITE_UNKNOWN");
    accept(result.view, result.mayStillReceive);
    return result;
  } catch {
    return { code: "WRITE_UNKNOWN" };
  }
}

function shifts(v: View): ShiftView {
  const days = nextFiveDays(v.today);
  if ("code" in days) throw Error(days.code);
  const assigned = new Set(v.schedules.map(s => s.date));
  const latest = new Map(v.shifts.map(s => [s.id, s]));
  return {
    datasetId: v.datasetId, revision: v.revision, today: v.today, schedules: v.schedules,
    shifts: [...latest.values()].filter(s => !s.archived), next: v.nextCheckinAt,
    gaps: days.filter(day => !assigned.has(day)),
    resolve(date) {
      const found = resolveShift(v, date, v.asOf);
      if (found && "code" in found) throw Error(found.code);
      return found;
    },
  };
}

async function reloadShifts() {
  const v = await read();
  if ("code" in v) throw Error(v.code);
  return shifts(v);
}

function scheduleRefresh(today: DateKey) {
  window.clearTimeout(midnight);
  const tomorrow = addDays(today, 1);
  if (typeof tomorrow !== "string") return;
  const at = toInstant(tomorrow, "00:00");
  if (typeof at === "number" && at > Date.now()) midnight = window.setTimeout(refresh, at - Date.now());
}

async function refresh() {
  const update = refreshShifts;
  if (document.hidden || !update) return;
  try {
    const next = await reloadShifts();
    if (update === refreshShifts) {
      update(next);
      scheduleRefresh(next.today);
    }
  } catch {
    if (update === refreshShifts) notice.textContent = "班次未能刷新，请返回月历重新核对。";
  }
}
document.addEventListener("visibilitychange", refresh);

async function back(date?: DateKey) {
  stop();
  window.clearTimeout(midnight);
  refreshShifts = undefined;
  await calendar.mount(true);
  if (date) calendar.locate("checkin", date);
}

const calendar = new CalendarController(root, {
  readStable: read,
  async submit(request) {
    const result = await save({ type: "editRoster", ...request });
    return "view" in result ? { status: result.code, view: result.view } : result;
  },
  openShifts() {
    if (!current) return;
    stop = () => {};
    refreshShifts = mountShiftManager(root, shifts(current), {
      back, newId: () => crypto.randomUUID(), reload: reloadShifts,
      async save(request) {
        const result = await save({ type: "editRoster", ...request });
        return "view" in result ? { status: result.code, view: shifts(result.view) } : result;
      },
    });
    scheduleRefresh(current.today);
  },
  openSettings() {
    stop = mountSettings(root, {
      back, edit: save,
      async read() {
        const v = await read();
        return "datasetId" in v ? { code: "READY", view: v } : v;
      },
      async permission() {
        const result = await chrome.runtime.sendMessage({ op: "permission" });
        return result.code === "READY" ? result.permission : "unknown";
      },
      async preview(request) {
        const { code } = await chrome.runtime.sendMessage({ op: "preview", ...request });
        switch (code) {
          case "accepted": case "failed": case "NO_GRANT": case "BUSY": case "RESULT_UNKNOWN": return code;
          default: return "unknown";
        }
      },
    });
  },
});

const params = new URLSearchParams(location.search);
const date = params.get("date");
const kind = params.get("kind");
const route = "?date=" + date + (kind === null ? "" : "&kind=" + kind);
if (location.hash || (location.search && (!isDateKey(date) || location.search !== route ||
    (kind !== null && kind !== "checkin" && kind !== "missing")))) {
  location.replace("index.html");
} else {
  await calendar.mount();
  if (date) calendar.locate(kind === "missing" ? "missing" : "checkin", date);
}
