import { inject, matrix } from "./faults.mjs";
import assert from "node:assert/strict";
import { cp, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || "playwright");
const dir = await mkdtemp(join(tmpdir(), "edge17-"));
const ext = join(dir, "extension");
await cp(new URL("../../../../dist/t17/", import.meta.url), ext, { recursive: true });
for (const name of ["alert.html", "alert.css", "clock.png"])
  await cp(new URL("../" + name, import.meta.url), join(ext, "apps/edge/worker", name));
await writeFile(join(ext, "manifest.json"), JSON.stringify({
  name: "T17 isolated checks", version: "0.0.1", manifest_version: 3,
  permissions: ["alarms", "notifications"],
  background: { service_worker: "test.js", type: "module" },
  content_security_policy: { extension_pages: "default-src 'self'; object-src 'none'; connect-src 'none'" },
}));
await writeFile(join(ext, "index.html"), "<title>Test</title>");
await writeFile(join(ext, "other.html"), "<title>Other</title>");
await writeFile(join(ext, "test.js"), `
import {connect} from "./apps/edge/worker/edge.js";
import {LocalStore} from "./apps/edge/store/index.js";
self.now = Date.parse("2026-12-18T07:00+08:00");
self.calls = [];
// Far-future timestamps exercise native registration without waiting for an OS callback.
const offset = Date.now() + 86400000 - self.now;
self.alarmChecks = 0;
self.db = new LocalStore(() => self.now);
${inject}
self.controller = connect({
  runtime, windows: chrome.windows, tabs: chrome.tabs,
  alarms: {onAlarm: chrome.alarms.onAlarm,
    get: async name => {
      const native = await chrome.alarms.get(name);
      return native && {scheduledTime:native.scheduledTime-offset};
    },
    create: async (name, scheduled) => {
      await chrome.alarms.create(name, {when:scheduled.when + offset});
      const all = await chrome.alarms.getAll();
      if (all.length !== 1 || all[0].name !== name || all[0].scheduledTime !== scheduled.when + offset)
        throw Error("alarm mismatch");
      self.alarmChecks++;
      self.alarm = {scheduledTime:scheduled.when};
    },
    clear: async name => {self.alarm = undefined; return chrome.alarms.clear(name)}},
  notifications: { onClicked: chrome.notifications.onClicked,
    getPermissionLevel: async () => "granted",
    create: async (id, data) => {self.calls.push({id,data}); return id;} }
}, () => self.now);
`);
const ctx = await chromium.launchPersistentContext(join(dir, "profile"), {
  channel: "msedge", headless: true, offline: true,
  args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext, "--disable-background-networking", "--mute-audio"],
});
const requests = [], errors = [];
ctx.on("request", r => { if (/^https?:/.test(r.url())) requests.push(r.method()); });
ctx.on("page", p => p.on("pageerror", e => errors.push(e.message)));
await ctx.addInitScript(() => {
  self.plays = 0;
  self.AudioContext = class {
    state = "running";
    async resume() {}
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } }; }
    createOscillator() {
      return { frequency: { setValueAtTime() {} }, connect: () => ({ connect() {} }),
        start: () => self.plays++, stop() {} };
    }
  };
});
const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker", { timeout: 8000 });
const base = sw.url().replace("test.js", "");
const read = () => sw.evaluate(async () => (await db.read()).snapshot);
const get = (p, m) => p.evaluate(v => chrome.runtime.sendMessage(v), m);
const day = "2026-12-18";
const key = t => "checkin/" + day + "/" + t;
const at = t => Date.parse(day + "T" + t + "+08:00");
async function until(fn, ms = 6000) {
  const end = Date.now() + ms;
  do {
    if (await fn() === true) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  } while (Date.now() < end);
  throw new Error("未等到明确结果");
}
try {
  console.log("Edge", ctx.browser().version());
  await until(async () => (await read())?.revision === 0);
  const page = await ctx.newPage();
  await page.goto(base + "index.html");
  assert.deepEqual(await page.evaluate(() => [navigator.onLine, chrome.runtime.getManifest().permissions]),
    [false, ["alarms", "notifications"]]);
  const view = await get(page, { op: "view" });
  assert.equal(view.code, "READY");
  const datasetId = view.view.datasetId;
  const msg = { type: "editSettings", datasetId, baseRevision: 0, patch: { checkinMode: "popup" } };
  const other = await ctx.newPage();
  await other.goto(base + "other.html");
  assert.equal((await get(other, msg)).code, "UNTRUSTED");
  assert.equal((await get(page, { ...msg, records: [] })).code, "INVALID_MESSAGE");
  assert.equal((await get(page, msg)).code, "APPLIED");
  assert.equal((await get(page, msg)).code, "CONFLICT");
  const apply = async (baseRevision, intent) => {
    const r = await get(page, { type: "editRoster", datasetId, baseRevision, intent });
    assert.equal(r.code, "APPLIED", JSON.stringify(r));
  };
  await apply(1, { type: "replaceShift", id: "late", name: "晚班", label: "晚", color: "orange",
    times: ["08:00", "08:03", "08:06", "09:00"].map(at => ({ at })) });
  await apply(2, { type: "assignDate", date: day, shiftId: "late" });
  const run = time => sw.evaluate(async value => { self.now = value; await controller.wake(); }, at(time));
  let popup;
  for (const [i, time] of ["08:00", "08:03", "08:06"].entries()) {
    await run(time);
    await until(async () => {
      popup = ctx.pages().find(p => p.url().includes("alert.html?dataset="));
      const row = (await read()).records.find(r => r.key === key(time));
      return !!popup && row?.popup?.sound === "played" && await popup.locator("strong").count() === i + 1;
    });
    assert.equal(await popup.evaluate(() => self.plays), i + 1);
    assert.equal(ctx.pages().filter(p => p.url().includes("alert.html")).length, 1);
    const rows = (await read()).records;
    assert.equal(new Set(rows.map(r => r.popup.sessionId)).size, 1);
    assert.equal(new Set(rows.map(r => r.popup.windowId)).size, 1);
    assert.equal(rows[i].popup.action, i ? "merged" : "created");
  }
  assert.equal(await sw.evaluate(() => self.alarm.scheduledTime), at("09:00"));
  assert.equal((await get(page, { op: "preview", mode: "popup", sound: false })).code, "BUSY");
  const wrong = await ctx.newPage();
  await wrong.goto(popup.url());
  assert.equal((await get(wrong, { op: "list" })).code, "UNTRUSTED");
  assert.equal(await wrong.evaluate(() => self.plays), 0);
  await wrong.close();
  if (process.env.OBSERVE_60 === "1") {
    const before = await read();
    for (let i = 0; i < 4; i++) {
      await new Promise(resolve => setTimeout(resolve, 15000));
      assert.deepEqual(await read(), before);
    }
    assert.deepEqual(await popup.locator("strong").allTextContents(), ["08:00", "08:03", "08:06"]);
    assert.equal(await popup.evaluate(() => self.plays), 3);
    console.log("PASS 60s persistent, 3 visible times and no replay");
  }
  const session = (await read()).records[0].popup;
  const stale = { type: "confirm", datasetId, sessionId: session.sessionId, windowId: session.windowId,
    keys: (await read()).records.map(r => r.key) };
  const untouched = await read();
  assert.equal((await get(popup, { ...stale, sessionId: "old" })).code, "STALE");
  assert.equal((await get(page, stale)).code, "UNTRUSTED");
  assert.equal((await get(popup, { ...msg, baseRevision: untouched.revision })).code, "UNTRUSTED");
  assert.deepEqual(await read(), untouched);
  await popup.reload();
  await until(async () => await popup.locator("strong").count() === 3);
  assert.equal(await popup.evaluate(() => self.plays), 0);
  await popup.locator("button").press("Enter");
  await until(async () => popup.isClosed() && (await read()).records.every(r => r.popup.dismissal === "confirmed"));
  const before = await read();
  assert.equal((await get(page, { op: "preview", mode: "popup", sound: false })).code, "accepted");
  await until(async () => ctx.pages().some(p => p.url().includes("?test=")));
  const test = ctx.pages().find(p => p.url().includes("?test="));
  assert.equal((await get(test, msg)).code, "UNTRUSTED");
  await test.close();
  assert.deepEqual(await read(), before);
  await run("09:00");
  await until(async () => (await read()).records.at(-1)?.popup?.sound === "played");
  const nextPopup = ctx.pages().find(p => p.url().includes("alert.html"));
  const open = await read();
  assert.equal((await get(nextPopup, stale)).code, "STALE");
  assert.deepEqual(await read(), open);
  await nextPopup.close();
  await until(async () => (await read()).records.at(-1)?.popup?.dismissal === "native");
  await run("20:00");
  const calls = await sw.evaluate(() => self.calls);
  assert.equal(calls.length, 1);
  assert.match(calls[0].data.message, /2026-12-19/);
  await sw.evaluate(async () => { await controller.clicked(calls[0].id); await controller.clicked(calls[0].id); });
  await until(async () => ctx.pages().filter(p => p.url().endsWith("?date=2026-12-19&kind=missing")).length === 1);
  await matrix({ sw, ctx, get, page, read, until, datasetId, at });
  await until(async () => await sw.evaluate(() => self.alarmChecks) > 10);
  const off = await get(page, { type: "editSettings", datasetId, baseRevision: (await read()).revision,
    patch: { checkinEnabled: false } });
  assert.equal(off.code, "APPLIED");
  await until(() => sw.evaluate(async () => (await chrome.alarms.getAll()).length === 0));
  console.log("Native alarm registrations", await sw.evaluate(() => self.alarmChecks));
  // Exercise both switch origins through the production adapter and actual IDB.
  const update = async patch => {
    const result = await get(page, { type: "editSettings", datasetId, baseRevision: (await read()).revision, patch });
    assert.equal(result.code, "APPLIED");
    await sw.evaluate(() => controller.wake());
    return result.settings;
  };
  for (const [i, delta] of [-1, 0, 1].entries()) {
    const date = "2027-01-0" + (i + 2);
    const clock = time => Date.parse(date + "T" + time + "+08:00");
    const set = value => sw.evaluate(value => { self.now = value; }, value);
    await set(clock("07:00"));
    await apply((await read()).revision, { type: "assignDate", date, shiftId: "late" });
    if (i === 0) await update({ checkinMode: "system" });
    for (const [type, flag, time] of [["checkin", "checkinEnabled", "08:00"], ["missing", "missingEnabled", "20:00"]]) {
      const start = clock(time) + delta;
      await set(start);
      const settings = await update({ [flag]: true });
      assert.equal(settings[type + "From"], start);
      await set(clock(time) + 1);
      await sw.evaluate(() => controller.wake());
      const key = type + "/" + date + (type === "checkin" ? "/08:00" : "");
      const row = (await read()).records.find(r => r.key === key);
      assert.equal(row?.state, delta < 0 ? "accepted" : undefined);
      await update({ [flag]: false });
    }
  }
  assert.equal(await sw.evaluate(() => self.calls.length), 3);
  console.log("PASS 6 switch edges with real IndexedDB");
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  console.log("PASS IndexedDB, source, single window, reload, preview, native, routing, no HTTP(S)");
} catch (e) {
  console.error(e.stack, await read(), await sw.evaluate(() => [controller.warning, self.alarm, self.fault, self.changes.slice(-6)]),
    await Promise.all(ctx.pages().map(async p => [p.url(), await p.locator("body").innerText({ timeout: 1000 }).catch(String)])), errors);
  throw e;
} finally { await ctx.close(); }
