import { beijingDay } from "../../../packages/core/calendar/date/index.js";
import type { ActiveMinute, LocalSnapshot, Schedule, Shift } from "../../../packages/core/contracts/index.js";
import type { RosterError } from "../../../packages/core/calendar/roster/index.js";
import { count, object, same } from "./fields.js";
import { protectsLedger } from "./ledger.js";
import { clockBehind, initialSnapshot, validSnapshot } from "./snapshot.js";

const database = "checkin-local";
const table = "snapshots";
const key = "current";
const mutable = ["shifts", "schedules", "settings", "records", "recoveryAt"] as const;
type Base = Pick<LocalSnapshot, "datasetId" | "revision">;
type Patch = Partial<Pick<LocalSnapshot, Exclude<typeof mutable[number], "recoveryAt">>>
  & { readonly recoveryAt?: number | null };
type Rejected = RosterError | { readonly code: "INVALID_STATE" | "STALE" | "INVALID_MESSAGE" };
type Change = (current: LocalSnapshot, commitAt: number) => Patch | Rejected;
export type StoreResult =
  | { readonly code: "READY" | "UNCHANGED"; readonly snapshot: LocalSnapshot }
  | { readonly code: "COMMITTED"; readonly snapshot: LocalSnapshot; readonly commitAt: number }
  | Rejected
  | { readonly code: "UNINITIALIZED" | "CORRUPT" | "UNSUPPORTED_VERSION" | "CONFLICT"
      | "WRITE_UNKNOWN" | "WRITE_FAILED" };
type Command = { type: "read" } | { type: "create"; datasetId: string }
  | { type: "change"; base: Base; derive: Change };

// Validate against the committed facts before sampling the final R4 clock.
// Only a new fact may move from the trial time to commitAt, even in the same ms.
function prepareStamp(current: LocalSnapshot, next: LocalSnapshot, start: number) {
  const changes: ((at: number) => void)[] = [];
  function origin<K extends string>(row: Record<K, number | null>, field: K, retained?: number | null) {
    if (retained != null) return row[field] === retained;
    if (row[field] !== start) return false;
    changes.push(at => { row[field] = at; });
    return true;
  }
  for (const field of ["missingFrom", "checkinFrom"] as const) {
    if (next.settings[field] === null) continue; // validSnapshot requires the switch to be off.
    if (!origin(next.settings, field, current.settings[field])) return null;
  }

  const versionKey = (s: Shift) => `${s.version}/${s.id}`;
  const history = new Map(current.shifts.map(s => [versionKey(s), s]));
  for (const shift of next.shifts) {
    const key = versionKey(shift);
    const old = history.get(key);
    if (old ? !same(old, shift) : !origin(shift, "effectiveAt")) return null;
    history.delete(key);
  }
  // Only a whole, unreferenced custom shift may disappear.
  if (history.size) {
    const kept = new Set(next.shifts.map(s => s.id));
    const referenced = new Set(current.schedules.map(s => s.shiftId));
    for (const s of history.values()) {
      if (s.kind !== "custom" || kept.has(s.id) || referenced.has(s.id)) return null;
    }
  }

  const today = beijingDay(start);
  if (typeof today !== "string") return null;
  const dates = new Map(current.schedules.map(s => [s.date, s]));
  for (const row of next.schedules) {
    const old = dates.get(row.date);
    dates.delete(row.date);
    if (row.date < today) {
      if (!same(old, row)) return null;
      continue;
    }
    const assignedAt = old?.shiftId === row.shiftId ? old.updatedAt : undefined;
    if (!origin(row, "updatedAt", assignedAt)) return null;
    if (!prepareMinutes(row, old)) return null;
  }
  for (const date of dates.keys()) if (date < today) return null;

  function prepareMinutes(row: { minutes: Schedule["minutes"] }, old: Schedule | undefined) {
    const origins = new Map(old?.minutes.map(m => [m.at, m.eligibleFrom]));
    // A reducer may reuse the same minute object on multiple dates. Stamp a private copy.
    let minutes: ActiveMinute[] | undefined;
    for (const [i, m] of row.minutes.entries()) {
      const previous = origins.get(m.at);
      if (previous !== undefined) {
        if (m.eligibleFrom !== previous) return false;
      } else {
        minutes ??= [...row.minutes];
        minutes[i] = { ...m };
        if (!origin(minutes[i], "eligibleFrom")) return false;
      }
    }
    if (minutes) row.minutes = minutes;
    return true;
  }

  const records = new Map(current.records.map(r => [r.key, r]));
  for (const row of next.records) {
    const old = records.get(row.key);
    if (same(old, row)) continue;
    if (old && same(old, { ...row, updatedAt: old.updatedAt })) return null;
    if (!origin(row, "updatedAt")) return null;
  }
  return (at: number) => { for (const change of changes) change(at); };
}

function propose(current: LocalSnapshot, derive: Change, now: number, clock: () => number): StoreResult {
  // A reducer receives a detached copy, never the object used for ledger comparison.
  const patch = derive(structuredClone(current), now);
  if (!object(patch)) return { code: "INVALID_STATE" };
  if ("code" in patch) {
    switch (patch.code) {
      case "IN_USE": case "INVALID_DATE": case "INVALID_SHIFT": case "PROTECTED":
      case "INVALID_REFERENCE": case "READ_ONLY_DATE": case "CLOCK_ERROR":
      case "INVALID_STATE": case "STALE": case "INVALID_MESSAGE": return patch;
      default: return { code: "INVALID_STATE" };
    }
  }
  if (Object.keys(patch).some(k => !mutable.some(name => k === name))) return { code: "INVALID_STATE" };
  const { recoveryAt, ...data } = patch;
  const next = { ...current, ...data };
  if (recoveryAt === null) delete next.recoveryAt;
  else if (recoveryAt !== undefined) next.recoveryAt = recoveryAt;
  const candidate = structuredClone({ ...next, revision: current.revision + 1 });
  if (!validSnapshot(candidate) || !protectsLedger(current.records, candidate.records, current.revision))
    return { code: "INVALID_STATE" };
  if (mutable.every(k => same(current[k], candidate[k]))) return { code: "UNCHANGED", snapshot: current };
  const stamp = prepareStamp(current, candidate, now);
  if (!stamp) return { code: "INVALID_STATE" };
  if (clockBehind(candidate, now)) return { code: "CLOCK_ERROR" };
  const commitAt = clock();
  if (!Number.isSafeInteger(commitAt) || commitAt < now) return { code: "CLOCK_ERROR" };
  if (Math.floor(now / 60_000) !== Math.floor(commitAt / 60_000)) return { code: "CONFLICT" };
  stamp(commitAt);
  return { code: "COMMITTED", snapshot: candidate, commitAt };
}

// Only the extension Worker owns this adapter. Neither pages nor messages supply reducers.
export class LocalStore {
  private tail = Promise.resolve();
  private isolated = false;
  constructor(private readonly clock: () => number = Date.now, private readonly timeoutMs = 10_000) {}

  read(): Promise<StoreResult> {
    return this.enqueue({ type: "read" });
  }

  // Caller verifies first install or an explicitly confirmed full reset.
  initialize(datasetId: string): Promise<StoreResult> {
    return this.enqueue({ type: "create", datasetId });
  }

  commit(base: Base, derive: Change): Promise<StoreResult> {
    return this.enqueue({ type: "change", base: { datasetId: base.datasetId, revision: base.revision }, derive });
  }

  private enqueue(command: Command): Promise<StoreResult> {
    const run = this.tail.then(async (): Promise<StoreResult> => {
      if (this.isolated && command.type !== "read") return { code: "WRITE_UNKNOWN" };
      const result = await this.transact(command);
      if (result.code === "WRITE_UNKNOWN") this.isolated = true;
      if (result.code === "READY") this.isolated = false;
      return result;
    });
    this.tail = run.then(() => undefined, () => { this.isolated = true; });
    return run;
  }

  private transact(command: Command): Promise<StoreResult> {
    return new Promise(resolve => {
      let finished = false;
      let db: IDBDatabase | undefined;
      let tx: IDBTransaction | undefined;
      let result: StoreResult | undefined;
      const finish = (value: StoreResult) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        db?.close();
        resolve(value);
      };
      const timer = setTimeout(() => {
        finish({ code: "WRITE_UNKNOWN" });
        // A transaction already committing cannot be cancelled. Re-read before reuse.
        try { tx?.abort(); } catch { /* outcome remains unknown */ }
      }, this.timeoutMs);

      let open: IDBOpenDBRequest;
      try { open = indexedDB.open(database, 1); }
      catch { finish({ code: "WRITE_UNKNOWN" }); return; }
      open.onblocked = () => finish({ code: "WRITE_UNKNOWN" });
      open.onupgradeneeded = event => {
        tx = open.transaction!;
        if (finished || command.type !== "create" || event.oldVersion !== 0) {
          result = { code: "UNINITIALIZED" };
          tx.abort();
          return;
        }
        const now = this.clock();
        const initial = initialSnapshot(command.datasetId, now);
        if (!initial) {
          result = { code: "INVALID_STATE" };
          tx.abort();
          return;
        }
        // Schema and first snapshot appear atomically, even if the Worker disappears.
        open.result.createObjectStore(table).add(initial, key);
        result = { code: "COMMITTED", snapshot: initial, commitAt: now };
      };
      open.onerror = () => {
        if (open.error?.name === "VersionError") finish({ code: "UNSUPPORTED_VERSION" });
        else if (open.error?.name === "AbortError" && result && result.code !== "COMMITTED") finish(result);
        else finish({ code: tx?.mode === "versionchange" ? "WRITE_FAILED" : "WRITE_UNKNOWN" });
      };
      open.onsuccess = () => {
        db = open.result;
        if (finished) { db.close(); return; }
        db.onversionchange = () => db?.close();
        if (result) { finish(result); return; }
        if (db.objectStoreNames.length !== 1 || !db.objectStoreNames.contains(table)) {
          finish({ code: "CORRUPT" }); return;
        }
        try {
          const active = db.transaction(table, "readwrite", { durability: "strict" });
          tx = active;
          active.onabort = () => finish({ code: command.type === "read" ? "WRITE_UNKNOWN" : "WRITE_FAILED" });
          active.oncomplete = () => finish(result ?? { code: "WRITE_UNKNOWN" });
          const store = active.objectStore(table);
          const keys = store.getAllKeys(undefined, 2);
          const read = store.get(key);
          read.onsuccess = () => {
            if (finished) return;
            const current: unknown = read.result;
            if (keys.result.length !== 1 || keys.result[0] !== key) {
              result = { code: "CORRUPT" }; return;
            }
            if (object(current) && count(current.schemaVersion) && current.schemaVersion !== 1) {
              result = { code: "UNSUPPORTED_VERSION" }; return;
            }
            if (!validSnapshot(current)) { result = { code: "CORRUPT" }; return; }
            const now = this.clock();
            if (clockBehind(current, now)) { result = { code: "CLOCK_ERROR" }; return; }
            if (command.type === "read") { result = { code: "READY", snapshot: current }; return; }
            if (command.type !== "change" || command.base.datasetId !== current.datasetId
              || command.base.revision !== current.revision) {
              result = { code: "CONFLICT" }; return;
            }
            // No await inside this transaction. Never persist a plan computed across
            // a minute boundary (includes Beijing midnight); force a fresh decision.
            const start = this.clock();
            if (start < now || !Number.isSafeInteger(start)) { result = { code: "CLOCK_ERROR" }; return; }
            result = propose(current, command.derive, start, this.clock);
            if (result.code !== "COMMITTED") return;
            store.put(result.snapshot, key);
          };
        } catch {
          finish({ code: "WRITE_UNKNOWN" });
        }
      };
    });
  }
}
