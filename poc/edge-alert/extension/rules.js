// R1：现代北京日期固定 UTC+08:00，绝不按设备本地时间解析表单。
export const minute = 60_000;

export function beijing(ms) {
  return new Date(ms + 8 * 60 * minute).toISOString().slice(0, 23);
}

export function parseMinute(value) {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d$/.test(value)) {
    throw new Error("请填写完整的北京日期与分钟。");
  }
  const ms = Date.parse(value + ":00+08:00");
  if (!Number.isSafeInteger(ms) || beijing(ms).slice(0, 16) !== value) {
    throw new Error("日期或时间无效。");
  }
  return ms;
}

export function makePlan(kind, value, now) {
  const due = parseMinute(value);
  const day = value.slice(0, 10);
  if (kind !== "checkin" && !(kind === "missing" && value.endsWith("T20:00"))) {
    throw new Error("检查实验仅支持北京时间 20:00。");
  }
  if (due <= now) throw new Error("请选择严格晚于当前时间的分钟。");
  const key = kind === "missing" ? "missing-" + day : "checkin-" + value;
  return { kind, key, due, added: now, state: "pending" };
}

export function expiry(plan, now) {
  if (now < plan.due) return "early";
  if (beijing(now).slice(0, 10) !== beijing(plan.due).slice(0, 10)) return "midnight";
  if (plan.kind === "checkin" && now - plan.due > 10 * minute) return "late";
  return null;
}

export function validate(run) {
  const invalid = () => { throw new Error("实验数据损坏或版本不符，已暂停。请核查后清除。"); };
  if (run?.version !== 1 || !/^[a-f0-9]{12}$/.test(run.id) ||
      !Array.isArray(run.events) || run.events.length > 64 || !Array.isArray(run.wakes)) invalid();
  const keys = new Set();
  for (const e of run.events) {
    if (!Number.isSafeInteger(e?.due) || !Number.isSafeInteger(e.added) ||
        e.due % minute !== 0 || keys.has(e.key) ||
        !["pending", "claimed", "accepted", "created", "merged", "expired", "failed", "unknown"].includes(e.state)) invalid();
    const expected = makePlan(e.kind, beijing(e.due).slice(0, 16), e.added);
    if (e.key !== expected.key || e.due !== expected.due ||
        (e.state === "pending" && (e.claimed != null || e.called != null))) invalid();
    keys.add(e.key);
  }
}
