import type { DateKey, EditIntent, Shift } from "../../../../packages/core/contracts/index.js";
import type { RosterError } from "../../../../packages/core/calendar/roster/index.js";
import { isDateKey, isTimeKey } from "../../../../packages/core/calendar/date/index.js";
import { badge, button, el, icon, times } from "../calendar/dom.js";
import type { CalendarState } from "../calendar/index.js";
import { ShiftSession, type ShiftAdapter, type ShiftFailure, type ShiftIntent, type ShiftView } from "./session.js";

export type { ShiftAdapter, ShiftFailure, ShiftIntent, ShiftReply, ShiftView } from "./session.js";

const colors = { blue: "蓝色", orange: "橙色", slate: "灰色", green: "绿色", purple: "紫色" };
const visible = /[^\p{White_Space}\p{C}]/u;
const segments = new Intl.Segmenter("zh", { granularity: "grapheme" });
type PreviewSubmit = (intent: EditIntent) => RosterError | { code: "WRITE_FAILED" } | null;

// T-36 is synchronous and only stores its changes in memory.
export function shiftManager(root: HTMLElement, read: () => CalendarState, submit: PreviewSubmit,
  newId: () => string, back: (date?: DateKey) => void) {
  return render(root, read, submit, newId, back);
}

export function mountShiftManager(root: HTMLElement, initial: ShiftView, adapter: ShiftAdapter) {
  const session = new ShiftSession(initial, adapter);
  const refresh = render(root, () => session.view, session, () => adapter.newId(), date => adapter.back(date));
  const sessionRoot = root.firstElementChild;
  return (next: ShiftView) => {
    if (!root.contains(sessionRoot)) return;
    const previous = session.view;
    if (previous.revision === next.revision && previous.today === next.today) return;
    if (session.accept(next)) refresh();
  };
}

function references(state: CalendarState, id: string) {
  let past = 0, count = 0;
  let nearest: DateKey | undefined, last: DateKey | undefined;
  // Schedules are ordered by Beijing date, including the historical rows.
  for (const row of state.schedules) {
    if (row.shiftId !== id) continue;
    if (row.date < state.today) {
      past++;
      last = row.date;
    } else {
      count++;
      nearest ??= row.date;
    }
  }
  return { count, nearest, past, last };
}

function render(root: HTMLElement, read: () => CalendarState, port: PreviewSubmit | ShiftSession,
  newId: () => string, back: (date?: DateKey) => void) {
  const page = el("div", "shifts");
  const header = el("header");
  const exit = button("返回月历", "icon-only", () => back(), "back");
  const add = button("新增", "primary", () => edit(), "plus");
  header.append(exit, el("h1", "", "班次管理"), add);
  const content = el("div");
  const status = el("p", "shift-status");
  status.setAttribute("role", "status");
  root.replaceChildren(page);
  let refresh: () => void;

  function list(focus?: string, message = "", moveFocus = true) {
    const state = read();
    const rows = el("div", "shift-list");
    let target = focus === undefined ? add : exit;
    for (const shift of state.shifts) {
      const row = button("编辑" + shift.name, "shift-row", () => edit(shift));
      const text = el("span", "row-text");
      text.append(el("strong", "", shift.name), el("span", "time-list", times(shift)));
      row.replaceChildren(badge(shift), text, icon("edit"));
      row.setAttribute("aria-label", "编辑" + shift.name + "，" + shift.label + "，" + times(shift));
      row.dataset.id = shift.id;
      if (focus === shift.id) target = row;
      rows.append(row);
    }
    content.replaceChildren(el("p", "hint", "点按日期时，班次按下方顺序循环切换。"), rows);
    const active = new Set(state.shifts.map(s => s.id));
    const archived = new Map<string, DateKey>();
    for (const { shiftId, date } of state.schedules) {
      if (date < state.today && !active.has(shiftId)) archived.set(shiftId, date);
    }
    if (archived.size) {
      const history = el("details", "shift-history");
      history.append(el("summary", "", "已归档班次（" + archived.size + "）"));
      history.addEventListener("toggle", () => {
        if (!history.open || history.childElementCount > 1) return;
        for (const date of archived.values()) {
          const last = state.resolve(date);
          if (last) history.append(button(last.name + " · " + date + " · 查看历史排班", "text-btn", () => back(date), "right"));
        }
      });
      content.append(history);
    }
    page.replaceChildren(header, status, content);
    status.textContent = message;
    if (moveFocus) target.focus();
    refresh = () => {
      const selected = rows.querySelector<HTMLElement>(":focus");
      list(selected?.dataset.id, "", !!selected);
    };
  }

  function edit(shift?: Shift) {
    const form = el("form");
    form.noValidate = true;
    form.autocomplete = "off";
    let mode: "editing" | "pending" | "blocked" = "editing";
    const cancel = () => { if (mode === "editing") list(shift?.id); };
    const head = el("header");
    head.append(button("取消编辑", "icon-only", cancel, "back"), el("h1", "", shift ? "编辑班次" : "新增班次"));
    const fields = el("div", "fields");
    function field(title: string, value: string, placeholder: string) {
      const label = el("label", "", title);
      const input = el("input");
      input.type = "text";
      input.value = value;
      input.placeholder = placeholder;
      label.append(input);
      fields.append(label);
      return input;
    }
    const name = field("班次名称", shift?.name ?? "", "例如 早班");
    const label = field("短标识", shift?.label ?? "", "1–2 字");
    const palette = el("fieldset", "palette");
    palette.append(el("legend", "", "班次颜色"));
    let color = shift?.color ?? "green";
    for (const key of Object.keys(colors) as Shift["color"][]) {
      const option = el("label", key);
      const radio = el("input");
      radio.type = "radio";
      radio.name = "color";
      radio.setAttribute("aria-label", colors[key]);
      radio.checked = color === key;
      radio.onchange = () => { color = key; };
      option.append(radio, icon("check"), el("span", "", colors[key]));
      palette.append(option);
    }

    const timeArea = el("section", "time-area");
    const timeHead = el("div", "time-head");
    const timeRows = el("div", "time-rows");
    const timeError = el("div", "error");
    timeError.setAttribute("role", "alert");
    const empty = el("p", "hint", "已排班，不提醒");
    const addTime = button("添加时间", "text-btn", () => appendTime(""), "plus");
    timeHead.append(el("h3", "", "提醒时间"), el("small", "", "北京时间"), addTime);
    timeArea.append(timeHead, timeRows, empty, timeError);
    const inputs = () => Array.from(timeRows.querySelectorAll("input"));
    function validateTimes() {
      const rows = inputs();
      empty.hidden = rows.length > 0;
      let message = "";
      const seen = new Set<string>();
      for (const input of rows) {
        const invalid = !isTimeKey(input.value) || seen.has(input.value);
        input.setAttribute("aria-invalid", String(invalid));
        if (invalid) message = isTimeKey(input.value) ? "提醒时间重复，请修改或删除。" : "请填写有效时间，或移除空白项。";
        seen.add(input.value);
      }
      timeError.textContent = message;
      return !message;
    }

    function sortTimes() {
      if (!validateTimes()) return;
      const rows = inputs().sort((a, b) => a.value.localeCompare(b.value));
      for (const [i, input] of rows.entries()) {
        const row = input.parentElement!;
        // Reorder siblings around the active native picker without detaching it.
        if (row.contains(document.activeElement)) {
          const before = Array.from(timeRows.children).slice(i, Array.from(timeRows.children).indexOf(row));
          timeRows.append(...before);
        } else if (row !== timeRows.children[i]) timeRows.insertBefore(row, timeRows.children[i] ?? null);
        input.setAttribute("aria-label", "提醒时间 " + (i + 1));
        row.querySelector("button")!.setAttribute("aria-label", "移除时间 " + input.value);
      }
    }

    function appendTime(at: string) {
      const row = el("div", "time-row");
      const input = el("input");
      input.type = "time";
      input.value = at;
      input.setAttribute("aria-label", "提醒时间 " + (timeRows.childElementCount + 1));
      input.onchange = sortTimes;
      const remove = button("移除时间 " + at, "icon-only", () => {
        const index = inputs().indexOf(input);
        row.remove();
        sortTimes();
        (inputs()[index] ?? addTime).focus();
      }, "cross");
      row.append(input, remove);
      timeRows.append(row);
      empty.hidden = true;
      if (!at) input.focus();
    }
    shift?.times.forEach(({ at }) => appendTime(at));
    const impact = el("div", "impact");
    const error = el("div", "error");
    error.setAttribute("role", "alert");
    error.tabIndex = -1;
    const actions = el("div", "actions");
    const save = el("button", "primary", "保存班次");
    save.type = "submit";
    actions.append(button("取消", "secondary", cancel), save);
    form.append(fields, palette, shift?.kind === "rest" ? el("p", "hint", "休息类 · 不设置提醒时间") : timeArea);
    if (shift) form.append(impact);
    form.append(error, status, actions);
    const deletion = el("div", "deletion");
    const remove = button("删除班次", "danger", () => checkDelete(false));
    if (shift?.kind === "custom") form.append(deletion);
    let base = read();
    let reviewedVersion = shift?.version;

    function showImpact() {
      if (!shift) return;
      const { count, nearest, past, last } = references(base, shift.id);
      impact.replaceChildren(el("strong", "", count ? "修改将影响 " + count + " 天 · 最近 " + nearest :
        "今天及未来暂无日期使用此班次"));
      if (count && shift.kind !== "rest") impact.append(el("p", "", "新增时间已过则不补发。发送中的提醒仍可能收到。"));
      if (last) {
        const previous = base.resolve(last);
        impact.append(el("p", "", past + " 天历史排班保持原样"));
        if (previous) impact.append(button(last + " · " + previous.name + " · " + times(previous),
          "text-btn", () => back(last), "right"));
      }
      deletion.replaceChildren(remove);
      save.disabled = remove.disabled = !base.shifts.some(item => item.id === shift.id);
    }

    function fail(message: string, input?: HTMLInputElement) {
      error.textContent = message;
      input?.setAttribute("aria-invalid", "true");
      (input ?? error).focus();
    }

    function review(message: string) {
      base = read();
      showImpact();
      const current = base.shifts.find(item => item.id === shift?.id);
      if (save.disabled) return fail(message + " 该班次已移除，请取消编辑。");
      if (current && current.version !== reviewedVersion) {
        message += " 当前班次为「" + current.name + "」" + current.label + " · " + colors[current.color] +
          " · " + times(current) + "。再次保存会覆盖当前配置。";
        fail(message);
        save.disabled = remove.disabled = true;
        error.append(button("已核对，继续编辑", "text-btn", () => {
          reviewedVersion = current.version;
          save.disabled = remove.disabled = false;
          error.replaceChildren();
          name.focus();
        }));
        return;
      }
      fail(message);
    }

    refresh = () => {
      if (mode !== "editing") return;
      if (port instanceof ShiftSession) {
        review("排班已更新，草稿已保留。请核对后再操作。");
      } else {
        base = read();
        showImpact();
      }
    };

    function setMode(next: typeof mode, message = "") {
      mode = next;
      status.textContent = message;
      page.querySelectorAll<HTMLInputElement | HTMLButtonElement>("button, input").forEach(control => {
        control.disabled = mode !== "editing";
      });
      form.setAttribute("aria-busy", String(mode === "pending"));
    }

    async function recheck(message: string, result = "") {
      if (!(port instanceof ShiftSession) || mode === "pending") return;
      setMode("pending", "正在重新检查…");
      const stable = await port.recheck();
      if (!page.contains(form) || !root.contains(page)) return;
      setMode("editing");
      if (stable) review(result + "已重新读取当前排班，草稿已保留。请核对后再操作。");
      else pause(message);
    }

    function pause(message: string) {
      setMode("blocked");
      fail(message + "编辑和提醒已暂停，可能错过提醒。草稿已保留。");
      error.append(button("重新检查", "text-btn", () => void recheck(message)));
    }

    function inUse(count: number, nearest: DateKey) {
      deletion.replaceChildren(remove);
      if (!Number.isSafeInteger(count) || count < 1 || !isDateKey(nearest) || nearest < read().today) {
        return fail("班次仍在使用，引用信息不完整。请返回月历核对。");
      }
      fail("无法删除，仍有 " + count + " 天在使用，最近为 " + nearest + "。请先改排或清空。");
      error.append(button("查看最近日期", "text-btn", () => back(nearest), "right"));
    }

    function rejected(problem: ShiftFailure) {
      switch (problem.code) {
        case "WRITE_UNKNOWN": return pause("保存结果未明。");
        case "CORRUPT": case "UNSUPPORTED_VERSION": return pause("排班暂不可用。");
        case "CONFLICT": case "STALE": case "INVALID_REFERENCE":
          return void recheck("排班版本已变化。", "排班版本已变化。");
        case "WRITE_FAILED":
          if (port instanceof ShiftSession) return void recheck("保存失败，无法读取排班。", "保存失败，仍使用原计划。");
          return fail("修改未生效，草稿已保留，请重试。");
      }
      if (port instanceof ShiftSession && base !== read()) {
        return review("编辑未生效，排班已更新，请核对后再操作。");
      }
      if (problem.code === "IN_USE") return inUse(problem.referenceCount, problem.nearestDate);
      if (problem.code === "INVALID_SHIFT") return fail("班次信息无效，请检查名称、标识和时间。");
      fail("无法保存，草稿已保留。请核对排班和设备时间。");
    }

    async function commit(intent: ShiftIntent) {
      if (mode !== "editing" || save.disabled || !page.contains(form) || !root.contains(page)) return;
      error.replaceChildren();
      if (typeof port === "function") {
        const problem = port(intent);
        if (problem) return rejected(problem);
        return list(intent.id);
      }
      setMode("pending", "正在保存…");
      const reply = await port.submit(intent);
      if (!page.contains(form) || !root.contains(page)) return;
      setMode("editing");
      if ("code" in reply) return rejected(reply);
      const deleted = intent.type === "deleteShift";
      const archived = deleted && references(reply.view, intent.id).past > 0;
      list(intent.id, reply.status === "UNCHANGED" ? "班次未变化" :
        archived ? "班次已归档，历史排班已保留" : deleted ? "班次已删除" : "班次已保存");
    }

    function checkDelete(confirmed: boolean) {
      if (mode !== "editing" || save.disabled || shift?.kind !== "custom") return;
      const { count, nearest, past } = references(read(), shift.id);
      if (nearest) return inUse(count, nearest);
      if (confirmed) return void commit({ type: "deleteShift", id: shift.id });
      error.replaceChildren();
      const confirm = button("确认删除", "danger", () => checkDelete(true));
      deletion.replaceChildren(el("p", "", past ? "将归档此班次，保留 " + past + " 天历史排班。确认删除？" :
        "此班次未被使用，确认删除？"), confirm,
        button("保留", "secondary", () => { deletion.replaceChildren(remove); remove.focus(); }));
      confirm.focus();
    }

    form.onsubmit = e => {
      e.preventDefault();
      if (mode !== "editing" || save.disabled) return;
      error.replaceChildren();
      name.removeAttribute("aria-invalid");
      label.removeAttribute("aria-invalid");
      const title = name.value.trim().normalize();
      const mark = label.value.trim().normalize();
      if (!visible.test(title) || [...title].length > 12) return fail("请输入 1–12 字的班次名称。", name);
      const glyphs = Array.from(segments.segment(mark), s => s.segment);
      if (!glyphs.length || glyphs.length > 2 || !glyphs.every(g => visible.test(g))) {
        return fail("短标识需 1–2 个可见字符。", label);
      }
      for (const other of base.shifts) {
        if (other.id === shift?.id) continue;
        if (other.name === title) return fail("班次名称已存在。", name);
        if (other.label === mark) return fail("短标识已被其他班次使用。", label);
      }
      if (!validateTimes()) return timeRows.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
      sortTimes();
      const entries = inputs().map(i => i.value).filter(isTimeKey).map(at => ({ at }));
      let id: string;
      try {
        id = shift?.id ?? newId();
      } catch {
        return fail("无法生成班次编号，请重试。");
      }
      if (!shift && (typeof id !== "string" || !id || id !== id.trim().normalize() ||
        base.shifts.some(item => item.id === id) || base.schedules.some(s => s.shiftId === id))) {
        return fail("无法生成班次编号，请重试。");
      }
      void commit({ type: shift ? "replaceShift" : "createShift", id,
        name: title, label: mark, color, times: entries });
    };
    status.textContent = "";
    showImpact();
    page.replaceChildren(head, form);
    name.focus();
  }

  list("");
  return () => refresh();
}
