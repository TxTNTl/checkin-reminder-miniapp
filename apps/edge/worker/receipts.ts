import type { LocalSnapshot, NotificationRecord, PopupRecord } from "../../../packages/core/index.js";
import { bound } from "./protocol.js";
import type { AlertRequest, AlertRow, Identity } from "./protocol.js";
import type { Queue } from "./queue.js";

function dismiss(r: AlertRow, at: number, how: "confirmed" | "native" | "unverified"): AlertRow {
  const p = r.popup;
  const popup: PopupRecord = how === "native"
    ? p.renderedAt !== undefined ? { ...p, dismissal: "native" } : { ...p, dismissal: "unverified" }
    : { ...p, dismissal: how };
  return { ...r, popup, updatedAt: at };
}

// Read each outcome back from the same committed snapshot (T06-R2-01).
export async function closeRows(q: Queue, s: LocalSnapshot, id: Identity, native: boolean) {
  const rows = bound(s, id).filter(r => r.popup.dismissal === "open");
  const keys = new Set(rows.map(r => r.key));
  if (!keys.size) return [];
  const { snapshot } = await q.write(s, (current, at) => ({
    records: current.records.map(r => r.popup && keys.has(r.key)
      ? dismiss(r, at, native ? "native" : "unverified") : r),
  }));
  return bound(snapshot, id).filter(r => keys.has(r.key)).map(r => ({ key: r.key, dismissal: r.popup.dismissal }));
}

export async function receive(q: Queue, s: LocalSnapshot, m: AlertRequest) {
  const rows = bound(s, m);
  const stale = { code: "STALE" };
  const base = { datasetId: s.datasetId, revision: s.revision };
  if (m.type === "confirm" || m.type === "verifyConfirm") {
    const keys = new Set(m.keys);
    if (!rows.length || rows.length !== keys.size || !rows.every(r => keys.has(r.key))) return stale;
    const open = rows.every(r => r.popup.dismissal === "open");
    if (m.type === "verifyConfirm") {
      return { ...base, code: open ? "OPEN" : rows.every(r => r.popup.dismissal === "confirmed") ? "CONFIRMED" : "STALE" };
    }
    if (!open) return stale;
    const { snapshot } = await q.write(s, (current, at) => ({
      records: current.records.map(r => r.popup && keys.has(r.key) ? dismiss(r, at, "confirmed") : r),
    }));
    return { ...base, revision: snapshot.revision, code: "APPLIED", keys: m.keys };
  }
  if (m.type !== "rendered" && m.type !== "sound") return stale;
  const row = rows.find(r => r.key === m.key && r.revision === m.claimRevision);
  if (!row || row.popup.dismissal !== "open") return stale;
  const p = row.popup;
  if (m.type === "rendered" && p.renderedAt !== undefined) return { ...base, code: "UNCHANGED", play: false };
  if (m.type === "sound") {
    if (p.sound === m.result) return { ...base, code: "UNCHANGED", sound: p.sound };
    if (p.sound !== "attempted") return { code: "INVALID_STATE" };
  }
  const play = m.type === "rendered" && p.sound === "waiting";
  const result = await q.write(s, (current, at) => {
    let popup: PopupRecord;
    if (m.type === "rendered") {
      popup = { ...p, renderedAt: at, sound: play ? "attempted" : "off", dismissal: "open" };
    } else if (p.sound === "attempted") popup = { ...p, sound: m.result };
    else return { code: "INVALID_STATE" };
    const records = current.records.map((r): NotificationRecord =>
      r.key === row.key ? { ...row, updatedAt: at, popup } : r);
    return { records };
  });
  return { ...base, revision: result.snapshot.revision, code: result.code === "COMMITTED" ? "APPLIED" : "UNCHANGED",
    ...(m.type === "rendered" ? { play: play && result.code === "COMMITTED" } : { sound: m.result }) };
}
