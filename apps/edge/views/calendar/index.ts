import type { DateKey, Schedule, Shift } from "../../../../packages/core/contracts/index.js";
import { addDays, beijingDay, isDateKey, monthGrid, monthStart } from "../../../../packages/core/calendar/date/index.js";
import { badge, button, el, icon, shortDate, times } from "./dom.js";

export interface CalendarState {
  readonly today: DateKey;
  readonly shifts: readonly Shift[];
  readonly schedules: readonly Schedule[];
  readonly next: number | null;
  readonly gaps: readonly DateKey[];
  resolve(date: DateKey): Shift | null;
}

const clock = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const weekdays = "一二三四五六日";

function nextText({ today, next }: CalendarState) {
  if (next === null) return "暂无打卡计划";
  const date = beijingDay(next);
  if (typeof date !== "string") throw Error(date.code);
  const prefix = date === today ? "今天" : date === addDays(today, 1) ? "明天" :
    date.slice(0, 4) === today.slice(0, 4) ? shortDate(date) : date;
  return prefix + " " + clock.format(next);
}

interface Feedback {
  readonly status?: string;
  readonly warning?: string;
  readonly locked?: boolean;
  readonly recheck?: () => void;
  readonly pending?: ReadonlyMap<DateKey, Shift | null>;
}

export class Calendar {
  private readonly status = el("span", "save-state");
  private readonly warning = el("div", "calendar-warning");
  private readonly settings?: HTMLButtonElement;
  private feedback: Feedback = {};
  private location: "invalid" | "missing" | undefined;
  private readonly title = el("h2");
  private readonly grid = el("div", "month-grid");
  private readonly legend = el("div", "legend");
  private readonly detail = el("section", "detail");
  private readonly summary = el("div", "summary");
  private readonly manage: HTMLButtonElement;
  private readonly page = el("div", "calendar");
  private readonly cells = new Map<DateKey, HTMLButtonElement>();
  private month = "";
  private selected: DateKey;

  constructor(private state: CalendarState, private readonly cycle: (date: DateKey) => void,
    openShifts: () => void, openSettings?: () => void) {
    this.selected = state.today;
    const header = el("header");
    const brand = el("span", "brand");
    brand.append(icon("calendar"));
    this.manage = button("班次管理", "manage", openShifts, "shifts");
    header.append(brand, el("h1", "", "打卡提醒助手"), this.manage);
    if (openSettings) {
      this.settings = button("提醒设置", "manage", openSettings);
      header.append(this.settings);
    }
    this.status.setAttribute("role", "status");
    this.warning.setAttribute("role", "alert");
    const nav = el("nav");
    nav.setAttribute("aria-label", "月份导航");
    this.title.setAttribute("aria-live", "polite");
    nav.append(this.title, this.status, button("今天", "today-btn", () => this.go(this.state.today)),
      button("上个月", "icon-only", () => this.turn(-1), "left"),
      button("下个月", "icon-only", () => this.turn(1), "right"));
    const days = el("div", "weekdays");
    for (const day of weekdays) days.append(el("span", "", day));
    this.detail.setAttribute("aria-live", "polite");
    this.grid.setAttribute("role", "group");
    this.grid.setAttribute("aria-label", "月历，方向键移动，回车或空格切换班次");
    this.page.append(header, this.summary, nav, days, this.grid, this.warning, this.detail, this.legend);
  }

  mount(root: HTMLElement, back = false) {
    root.replaceChildren(this.page);
    this.update(this.state, this.feedback);
    if (back) this.manage.focus();
  }

  private turn(delta: number) {
    const next = monthStart(+this.selected.slice(0, 4), +this.selected.slice(5, 7), delta);
    if (typeof next === "string") this.go(next, false);
  }

  go(date: DateKey, focus = true) {
    this.location = undefined;
    this.selected = isDateKey(date) ? date : this.state.today;
    this.drawMonth();
    this.describe();
    if (focus) this.cells.get(this.selected)?.focus();
  }

  locate(kind: "checkin" | "missing", target: unknown) {
    const valid = isDateKey(target);
    this.go(valid ? target : this.state.today);
    this.location = !valid ? "invalid" : kind === "missing" ? "missing" : undefined;
    this.describe();
  }

  update(state: CalendarState, feedback: Feedback = {}) {
    this.feedback = feedback;
    this.status.textContent = feedback.status ?? "";
    // A retryable failure must not move the next click onto a different date.
    const anchor = feedback.recheck ? this.summary : this.grid;
    if (anchor.nextSibling !== this.warning) anchor.after(this.warning);
    this.warning.textContent = feedback.warning ?? "";
    if (feedback.recheck) this.warning.append(button("重新检查", "recheck", feedback.recheck));
    this.manage.disabled = !!feedback.locked || !!feedback.pending?.size;
    if (this.settings) this.settings.disabled = this.manage.disabled;
    if (state.today !== this.state.today) this.location = undefined;
    const moveFocus = this.grid.contains(document.activeElement) && this.selected === this.state.today
      && state.today !== this.state.today;
    if (this.selected === this.state.today) this.selected = state.today;
    this.state = state;
    this.drawMonth();
    this.describe();
    if (moveFocus) this.cells.get(this.selected)?.focus();
    this.legend.replaceChildren();
    for (const shift of state.shifts) {
      const entry = el("span");
      entry.append(badge(shift), shift.name);
      this.legend.append(entry);
    }
    const unset = el("span");
    unset.append(el("span", "badge empty", "—"), "未设置");
    this.legend.append(unset);

    const next = el("div", "summary-row next-checkin");
    const value = nextText(state);
    next.append(icon("clock"), "下一次打卡 · 北京时间", el("strong", value.includes("-") ? "distant" : "", value));
    const gap = state.gaps[0];
    const row = gap ? button("定位最早缺口 " + gap, "summary-row icon-only", () => this.go(gap)) :
      el("div", "summary-row");
    row.append(icon("gap"), "未来 5 天", el("strong", "", gap ?
      state.gaps.length + " 天未排 · 最早 " + gap.slice(5).replace("-", "/") : "已全部排班"));
    if (gap) {
      row.setAttribute("aria-label", "未来 5 天有 " + state.gaps.length + " 天未排，定位 " + gap);
      row.append(icon("right"));
    }
    // Preserve keyboard focus if a visible clock boundary updates the summary.
    const focused = this.summary.contains(document.activeElement);
    this.summary.replaceChildren(next, row);
    if (focused) {
      if (gap) row.focus();
      else this.cells.get(this.selected)?.focus();
    }
  }

  private displayed(date: DateKey) {
    const pending = this.feedback.pending;
    return pending?.has(date) ? pending.get(date) : this.state.resolve(date);
  }

  private drawMonth() {
    const month = this.selected.slice(0, 7);
    if (this.month !== month) {
      const year = +month.slice(0, 4);
      const number = +month.slice(5);
      const grid = monthGrid(year, number, this.state.today);
      if ("code" in grid) throw Error(grid.code);
      this.title.textContent = year + "年" + number + "月";
      this.month = month;
      this.cells.clear();
      this.grid.replaceChildren();
      for (const date of grid.cells) {
        if (!date) {
          this.grid.append(el("span"));
          continue;
        }
        const b = button(date, "day", () => {
          this.location = undefined;
          this.selected = date;
          if (date < this.state.today || this.feedback.locked) this.go(date);
          else this.cycle(date);
        });
        b.dataset.date = date;
        b.onkeydown = e => {
          const arrows: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
          const delta = arrows[e.key];
          if (delta) {
            e.preventDefault();
            const target = addDays(date, delta);
            if (typeof target === "string") this.go(target);
          } else if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
        };
        this.cells.set(date, b);
        this.grid.append(b);
      }
    }
    for (const [date, b] of this.cells) {
      const shift = this.displayed(date);
      const past = date < this.state.today;
      const today = date === this.state.today;
      const pending = this.feedback.pending?.has(date);
      b.classList.toggle("pending", !!pending);
      b.classList.toggle("past", past);
      b.classList.toggle("selected", date === this.selected);
      b.setAttribute("aria-current", today ? "date" : "false");
      b.tabIndex = date === this.selected ? 0 : -1;
      b.setAttribute("aria-label", [date, today ? "今天" : "", shift?.name ?? "未设置",
        pending ? (this.feedback.locked ? "未核实" : "待保存") : "",
        past || this.feedback.locked ? "只读" : "点击切换班次"].filter(Boolean).join("，"));
      b.replaceChildren(el("b", "", String(+date.slice(8))), shift ? badge(shift) : el("span", "dash", "—"));
    }
  }

  private describe() {
    const date = this.selected;
    const shift = this.displayed(date);
    const past = date < this.state.today;
    const weekday = weekdays[Array.from(this.grid.children).indexOf(this.cells.get(date)!) % 7];
    const label = shortDate(date) + " 周" + weekday + (past ? " · 只读" : date === this.state.today ? " · 今天" : "");
    this.detail.replaceChildren(el("div", "caption", label), el("h3", "", shift?.name ?? "未设置"),
      el("div", "time-list", shift ? times(shift) : past ? "过去的日期仅可查看" :
        this.feedback.locked ? "只读" : "点日期切换班次"));
    if (this.location === "invalid") {
      this.detail.append(el("div", "location-note", "日期无效，已回到今天"));
    } else if (this.location === "missing" && this.state.resolve(date)) {
      const gaps = this.state.gaps.map(shortDate).join("、");
      this.detail.append(el("div", "location-note",
        "该日已有排班。" + (gaps ? "仍未排班：" + gaps : "未来 5 天已全部排班")));
    }
  }
}
