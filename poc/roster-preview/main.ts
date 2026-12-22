import { addDays, toInstant } from "../../packages/core/calendar/date/index.js";
import { Calendar } from "../../apps/edge/views/calendar/index.js";
import { shiftManager } from "../../apps/edge/views/shifts/index.js";
import { PreviewRoster } from "./memory.js";

const root = document.querySelector("main")!;
const alert = document.querySelector<HTMLElement>("#failure")!;
const failAt = Number(new URLSearchParams(location.search).get("fail"));
let attempts = 0;
const data = new PreviewRoster(() => Date.now(), () => ++attempts === failAt);
let refreshEditor: (() => void) | undefined;
const calendar = new Calendar(data.read(), date => {
  const problem = data.submit({ type: "cycleDate", date });
  alert.textContent = problem ? "本次切换未生效，已恢复原排班。请重新点按。" : "";
  refresh();
}, () => {
  alert.textContent = "";
  refreshEditor = shiftManager(root, () => data.read(), intent => data.submit(intent), () => data.newId(), date => {
    refreshEditor = undefined;
    refresh();
    calendar.mount(root, !date);
    if (date) calendar.go(date);
  });
});

let timer: number | undefined;
function refresh() {
  window.clearTimeout(timer);
  if (document.hidden) return;
  const state = data.read();
  if (refreshEditor) refreshEditor();
  else calendar.update(state);
  // Refresh visible content only at the next displayed boundary, never poll.
  const tomorrow = addDays(state.today, 1);
  if (typeof tomorrow !== "string") throw Error(tomorrow.code);
  const midnight = toInstant(tomorrow, "00:00");
  if (typeof midnight !== "number") throw Error(midnight.code);
  const boundary = Math.min(midnight, state.next ?? midnight);
  timer = window.setTimeout(refresh, Math.max(1, boundary - Date.now()));
}
calendar.mount(root);
document.addEventListener("visibilitychange", refresh);
window.addEventListener("pageshow", refresh);
refresh();
