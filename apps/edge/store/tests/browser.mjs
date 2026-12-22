// Optional local integration test. Playwright is external to the product.
import assert from "node:assert/strict";
import { cp, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { checkOrigins } from "./origins.mjs";
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || "playwright");
const dir = await mkdtemp(join(tmpdir(), "checkin-store-"));
const ext = join(dir, "extension");
await cp(new URL("../../../../dist/store/", import.meta.url), ext, { recursive: true });
await cp(new URL("../../../../dist/core/reminders/", import.meta.url),
  join(ext, "packages/core/reminders"), { recursive: true });
await writeFile(join(ext, "manifest.json"), JSON.stringify({
  name: "T11 isolated test", version: "0.0.1", manifest_version: 3,
  background: { service_worker: "worker.js", type: "module" },
  content_security_policy: { extension_pages: "default-src 'self'; connect-src 'none'" },
}));
await writeFile(join(ext, "test.html"), '<script type="module" src="worker.js"></script>');
await writeFile(join(ext, "worker.js"), `
import { LocalStore } from "./apps/edge/store/index.js";
import { editRoster, projectPlan, resolveShift } from "./packages/core/calendar/roster/index.js";
import { computeReminders, recheck } from "./packages/core/reminders/index.js";
const now = Date.parse("2026-12-18T08:00:00+08:00");
const store = new LocalStore(() => now);
const claim = { kind:"checkin", day:"2026-12-18", minute:"08:00",
  key:"checkin/2026-12-18/08:00", state:"claimed", revision:1,
  dueAt:now, updatedAt:now, channel:"system" };
Object.assign(globalThis, { LocalStore, store, now, claim, editRoster, projectPlan, resolveShift, computeReminders, recheck });
`);
const requests = [];
async function start(profile = "profile") {
  const context = await chromium.launchPersistentContext(join(dir, profile), {
    channel: "msedge", headless: true, offline: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--disable-background-networking"],
  });
  context.on("request", r => { if (/^https?:/.test(r.url())) requests.push(r.method()); });
  try {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker", { timeout: 8000 });
    const page = await context.newPage();
    await page.goto(worker.url().replace("worker.js", "test.html"));
    await page.waitForFunction(() => !!globalThis.store, null, { timeout: 4000 });
    assert.deepEqual(await page.evaluate(() => [navigator.onLine, chrome.runtime.getManifest().permissions ?? []]),
      [false, []]);
    return { context, worker, page };
  } catch (e) { await context.close(); throw e; }
}

const first = await start();
try {
  const { worker, page } = first;
  console.log("Edge", first.context.browser().version());
  assert.deepEqual(await worker.evaluate(async () => {
    const codes = [(await store.read()).code];
    const created = await new LocalStore(() => now - 3600000).initialize("test");
    codes.push(created.code, (await store.initialize("other")).code);
    const assign = (s, at) => {
      const roster = editRoster(s, { type:"assignDate", date:"2026-12-18", shiftId:"late" }, at);
      return { schedules: roster.schedules };
    };
    const times = [now-10, now-9, now, now-8, now-7, now-1];
    const pending = new LocalStore(() => times.shift());
    codes.push((await pending.commit(created.snapshot, assign)).code);
    const assigned = await pending.commit(created.snapshot, assign);
    codes.push(assigned.commitAt, assigned.snapshot.schedules[0].minutes[0].eligibleFrom);
    codes.push(assigned.code, (await store.commit(assigned.snapshot, () => ({}))).code);
    return codes;
  }), ["UNINITIALIZED", "COMMITTED", "CONFLICT", "CONFLICT", 1797551999999, 1797551999999, "COMMITTED", "UNCHANGED"]);
  // A page and a Worker act as distinct generations racing from revision 1.
  const append = () => store.commit({ datasetId:"test", revision:1 }, () => ({ records:[claim] }));
  const results = await Promise.all([worker.evaluate(append), page.evaluate(append)]);
  assert.deepEqual(results.map(r => r.code).sort(), ["COMMITTED","CONFLICT"]);
  assert.deepEqual(await worker.evaluate(async () => {
    const base = (await store.read()).snapshot;
    const attempts = [
      () => ({ code:"COMMITTED" }), () => ({...base}),
      () => ({ records:[] }), () => ({ records:[{...claim, revision:0}] }),
      () => ({ records:[claim, claim] }), () => ({ records:[{...claim, calledAt:now}] }),
      () => ({ schedules:[{ ...base.schedules[0], minutes:[] }] }),
      () => ({ records:[{...claim, channel:"popup", state:"accepted", calledAt:now}] }),
    ];
    const out = [];
    for (const change of attempts) out.push((await store.commit(base, change)).code);
    out.push((await store.commit({ ...base, datasetId:"old" }, () => ({}))).code);
    out.push((await new LocalStore(() => now - 1).read()).code);
    out.push((await store.commit(base, () => ({ recoveryAt:now + 60000 }))).code);
    return out;
  }), [...Array(8).fill("INVALID_STATE"), "CONFLICT","CLOCK_ERROR","COMMITTED"]);
  console.log("PASS cold create, CAS race, stale versions, ledger, rollback clock");

  // Fault injection is confined to a separate extension page in the temporary profile.
  await page.evaluate(() => {
    globalThis.raw = async (fn) => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open("checkin-local");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return new Promise((resolve, reject) => {
        const tx = db.transaction("snapshots", "readwrite");
        const os = tx.objectStore("snapshots");
        const q = os.get("current");
        q.onsuccess = () => fn(os, q.result, tx);
        tx.oncomplete = () => { db.close(); resolve("commit"); };
        tx.onabort = () => { db.close(); resolve("abort"); };
        tx.onerror = () => reject(tx.error);
      });
    };
  });
  for (const action of ["commit", "abort", "timeout"]) {
    await page.evaluate(async () => {
      globalThis.release = null;
      globalThis.held = raw((os, s, tx) => {
        os.put({ ...s, revision:s.revision+1, recoveryAt:s.recoveryAt+1 }, "current");
        const limit = performance.now() + 6000;
        const loop = () => {
          if (release === "abort" || performance.now() > limit) tx.abort();
          else if (!release) os.count().onsuccess = loop;
        };
        loop();
        globalThis.holding = true;
      });
      await new Promise(resolve => {
        const poll = () => globalThis.holding ? resolve() : setTimeout(poll, 5);
        poll();
      });
    });
    await worker.evaluate(mode => {
      const b = new LocalStore(() => now, mode === "timeout" ? 200 : 4000);
      globalThis.b = b;
      globalThis.observed = "pending";
      globalThis.outcome = b.read().then(r => { globalThis.observed = r.code; return r; });
    }, action);
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal(await worker.evaluate(() => observed), "pending");
    if (action === "timeout") {
      assert.equal((await worker.evaluate(() => outcome)).code, "WRITE_UNKNOWN");
      assert.equal(await worker.evaluate(async () =>
        (await b.commit({datasetId:"test", revision:4}, () => ({ records:[] }))).code), "WRITE_UNKNOWN");
    }
    assert.equal(await page.evaluate(mode => {
      globalThis.holding = false;
      globalThis.release = mode === "commit" ? "commit" : "abort";
      return held;
    }, action), action === "commit" ? "commit" : "abort");
    const state = await worker.evaluate(mode => mode === "timeout" ? b.read() : outcome, action);
    assert.equal(state.code, "READY");
    assert.equal(state.snapshot.revision, 4);
    assert.equal(state.snapshot.records[0].state, "claimed");
  }
  console.log("PASS outstanding writes commit/abort/timeout, read barrier and preserved claim");
  assert.deepEqual(await worker.evaluate(async () => {
    const base = (await store.read()).snapshot;
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = original.apply(this, args);
      request.onsuccess = () => this.transaction.abort();
      return request;
    };
    try {
      const r = await store.commit(base, () => ({recoveryAt:null}));
      return [r.code, (await store.read()).snapshot.revision];
    } finally { IDBObjectStore.prototype.put = original; }
  }), ["WRITE_FAILED", 4]);
  console.log("PASS abort after request success");
} finally { await first.context.close(); }

const second = await start();
try {
  const { worker, page } = second;
  const restored = (await worker.evaluate(() => store.read())).snapshot;
  assert.equal(restored.revision, 4);
  assert.equal(restored.records[0].state, "claimed");
  assert.equal(restored.schedules[0].shiftId, "late");
  console.log("PASS isolated Edge profile restart");
  const sample = await worker.evaluate(async () => {
    const s = (await store.read()).snapshot;
    const begin = performance.now();
    const write = await store.commit(s, (state, at) => {
      const original = state.schedules[0];
      const schedules = Array.from({length: 1825}, (_, i) => i === 0 ? original : {
        date:new Date(now+i*86400000).toISOString().slice(0,10), shiftId:original.shiftId,
        updatedAt:at, minutes:original.minutes.map(m => ({ at:m.at, eligibleFrom:at })),
      });
      return { schedules };
    });
    const saved = performance.now();
    const read = await store.read();
    return { write:write.code, rows:read.snapshot.schedules.length,
      origins:read.snapshot.schedules.every((row, i) => row.updatedAt === (i ? now : now-1)
        && row.minutes.every(m => m.eligibleFrom === row.updatedAt)),
      writeMs:saved-begin, readMs:performance.now()-saved,
      bytes:new TextEncoder().encode(JSON.stringify(read.snapshot)).length };
  });
  assert.equal(sample.write, "COMMITTED");
  assert.equal(sample.rows, 1825);
  assert.equal(sample.origins, true);
  console.log("PASS five-year schedule sample", sample);
  assert.deepEqual(await worker.evaluate(async () => {
    const base = (await store.read()).snapshot;
    const short = new LocalStore(() => now, 350);
    const orig = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = orig.apply(this, args);
      tx.addEventListener("complete", e => e.stopImmediatePropagation(), { once:true });
      return tx;
    };
    let unknown;
    try { unknown = await short.commit(base, () => ({ recoveryAt:null })); }
    finally { IDBDatabase.prototype.transaction = orig; }
    const blocked = await short.commit(base, () => ({}));
    const recovered = await short.read();
    return [unknown.code, blocked.code, recovered.code, recovered.snapshot.revision,
      recovered.snapshot.records[0].revision, Object.hasOwn(recovered.snapshot,"recoveryAt")];
  }), ["WRITE_UNKNOWN","WRITE_UNKNOWN","READY",6,1,false]);
  console.log("PASS lost transaction completion signal, quarantine, explicit reconciliation");

  // Terminate only this disposable extension Worker after its IDB request
  // succeeds but before the transaction finishes. A late commit must be atomic.
  await worker.evaluate(async () => {
    const original = IDBObjectStore.prototype.put;
    await new Promise((resolve,reject) => {
      const limit = performance.now()+5000;
      IDBObjectStore.prototype.put = function (...args) {
        const result = original.apply(this,args);
        result.onsuccess = () => {
          const keep = () => {
            if (performance.now() >= limit) this.transaction.abort();
            else this.count().onsuccess = keep;
          };
          keep();
          resolve();
        };
        return result;
      };
      store.commit({ datasetId:"test", revision:6 }, () => ({recoveryAt:now+90000}))
        .then(() => reject(new Error("write finished before interruption")), reject);
    });
  });
  const replacement = second.context.waitForEvent("serviceworker", {
    predicate: w => w !== worker && w.url() === worker.url(), timeout: 8000,
  });
  await page.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 30); });
  const restarted = await replacement;
  const after = await restarted.evaluate(async () => {
    const fresh = new LocalStore(() => now);
    const read = await fresh.read();
    return [read.code, read.snapshot.revision, read.snapshot.recoveryAt ?? null,
      read.snapshot.records[0].state, read.snapshot.schedules.length];
  });
  assert.deepEqual(after, after[1] === 6 ? ["READY",6,null,"claimed",1825]
    : ["READY",7,Date.parse("2026-12-18T08:01:30+08:00"),"claimed",1825]);
  console.log("PASS Worker interruption after put", after);
  const queued = await restarted.evaluate(async () => {
    const base = (await store.read()).snapshot;
    const results = await Promise.all([0,1,2].map(offset => store.commit({
      datasetId:base.datasetId, revision:base.revision+offset,
    }, (state,at) => {
      const roster = editRoster(state, { type:"cycleDate", date:"2032-01-01" }, at);
      return "code" in roster ? roster : { schedules:roster.schedules };
    })));
    return results.map(r => [r.code, r.snapshot?.schedules.at(-1).shiftId, r.snapshot?.records[0].revision]);
  });
  assert.deepEqual(queued, [["COMMITTED","day",1],["COMMITTED","late",1],["COMMITTED","rest",1]]);
  console.log("PASS ordered edit queue with occupied ledger");
  const cleanPage = await second.context.newPage();
  await cleanPage.goto(restarted.url().replace("worker.js", "test.html"));
  await cleanPage.waitForFunction(() => !!globalThis.store, null, { timeout: 4000 });
  const damage = async kind => cleanPage.evaluate(async mode => {
    const db = await new Promise(resolve => {
      const q = indexedDB.open("checkin-local");
      q.onsuccess = () => resolve(q.result);
    });
    const tx = db.transaction("snapshots", "readwrite");
    const os = tx.objectStore("snapshots");
    const get = os.get("current");
    get.onsuccess = () => {
      const s = get.result;
      if (mode === "delete") os.delete("current");
      else os.put(mode === "version" ? {...s, schemaVersion:2} :
        {...s, schemaVersion:1, records:[{...claim, key:"invalid"}]}, "current");
    };
    await new Promise((resolve,reject) => {tx.oncomplete = resolve; tx.onabort = reject;});
    db.close();
  }, kind);
  for (const [kind, code] of [["version","UNSUPPORTED_VERSION"],["ledger","CORRUPT"],["delete","CORRUPT"]]) {
    await damage(kind);
    const observed = await restarted.evaluate(async () => [
      (await store.read()).code, (await store.initialize("replacement")).code,
      (await store.commit({datasetId:"test", revision:5}, () => ({}))).code,
    ]);
    assert.deepEqual(observed, [code,code,code]);
  }
  console.log("PASS future schema, damaged ledger and missing key isolated");
} finally { await second.context.close(); }

const matrix = await start("origins");
try {
  for (const result of await matrix.worker.evaluate(checkOrigins)) console.log("PASS", result);
} finally { await matrix.context.close(); }
assert.deepEqual(requests, []);
console.log("PASS offline, empty extension permissions, HTTP(S) requests 0");
