import type { DateKey, Shift } from "../../../../packages/core/contracts/index.js";

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") {
  const item = document.createElement(tag);
  item.className = cls;
  item.textContent = text;
  return item;
}

const paths = {
  calendar: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2-3v6m10-6v6M3 10h18m-13 5 3 3 5-5',
  shifts: 'm12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  left: 'm15 6-6 6 6 6', right: 'm9 6 6 6-6 6', back: 'M20 12H4m7 7-7-7 7-7',
  plus: 'M12 5v14M5 12h14', cross: 'm6 6 12 12M18 6 6 18', check: 'm5 12 5 5L20 7',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
  gap: 'M9 5h6v4H9zM8 7H5v14h14V7h-3M9 13h6m-6 4h3',
  edit: 'm4 16-1 5 5-1L21 7l-4-4zM14 6l4 4',
};
export function icon(name: keyof typeof paths) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  return svg;
}

export function button(label: string, cls: string, action: () => void, glyph?: keyof typeof paths) {
  const b = el("button", cls);
  b.type = "button";
  b.setAttribute("aria-label", label);
  if (glyph) b.append(icon(glyph));
  if (!cls.includes("icon-only")) b.append(label);
  b.onclick = action;
  return b;
}

export function badge(shift: Shift) {
  return el("span", "badge " + shift.color, shift.label);
}

export function shortDate(date: DateKey) {
  return Number(date.slice(5, 7)) + "月" + Number(date.slice(8)) + "日";
}

export function times(shift: Shift) {
  if (shift.kind === "rest") return "休息类 · 不提醒";
  return shift.times.map(t => t.at).join("  ·  ") || "已排班，不提醒";
}
