// Two real system notifications in a disposable Edge profile, only with explicit consent.
assertConsent();
function assertConsent() {
  if (process.env.LOCAL_NOTIFICATIONS !== "2") throw Error("Requires consent for two local notifications");
}
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || "playwright");
const ext = resolve(process.env.EDGE_PACKAGE || "dist/edge");
const profile = await mkdtemp(join(tmpdir(), "checkin-system-"));
const local = t => new Date(t + 28800000).toISOString().slice(0, 19);
const minute = t => local(t).slice(11, 16);
const first = Math.ceil((Date.now() + 45000) / 60000) * 60000;
const points = [first, first + 60000, first + 120000];
const date = local(first).slice(0, 10);
assert.equal(local(Date.now()).slice(0, 10), date);
assert.equal(local(points[2]).slice(0, 10), date);
assert.ok(minute(Date.now()) < "19:58" || minute(Date.now()) >= "20:00");
let ctx, home;
async function open() {
  ctx = await chromium.launchPersistentContext(profile, {
    channel: "msedge", headless: false, offline: true,
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext, "--mute-audio", "--disable-background-networking"],
  });
  ctx.setDefaultTimeout(15000);
  console.log("Edge", ctx.browser().version(), local(Date.now()));
}
try {
  await open();
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
  home = new URL("/index.html", sw.url()).href;
  const tab = await ctx.newPage();
  await tab.goto(home);
  await tab.locator(".calendar").waitFor();
  const grant = await tab.evaluate(() => chrome.notifications.getPermissionLevel());
  console.log("permission", grant);
  assert.equal(grant, "granted");
  const next = await tab.evaluate(async ({date, times}) => {
    const send = m => chrome.runtime.sendMessage(m);
    let {view} = await send({op:"view"});
    for (const change of [
      {type:"editSettings",patch:{missingEnabled:false,checkinMode:"system",popupSound:false}},
      {type:"editRoster",intent:{type:"replaceShift",id:"late",name:"晚班",label:"晚",color:"orange",times}},
      {type:"editRoster",intent:{type:"assignDate",date,shiftId:"late"}},
    ]) {
      const r = await send({...change,datasetId:view.datasetId,baseRevision:view.revision});
      if (r.code !== "APPLIED") throw Error(r.code);
      view = r.view;
    }
    return view.nextCheckinAt;
  }, {date,times:points.map(t => ({at:minute(t)}))});
  assert.equal(next, first);
  await tab.waitForFunction(async t => (await chrome.alarms.get("checkin-next"))?.scheduledTime === t, first);
  // Cancel the first point before it is due. No manual wake between the three minutes.
  const times = points.slice(1).map(t => ({at:minute(t)}));
  const result = await tab.evaluate(async times => {
    const {view} = await chrome.runtime.sendMessage({op:"view"});
    return (await chrome.runtime.sendMessage({type:"editRoster",datasetId:view.datasetId,
      baseRevision:view.revision,intent:{type:"replaceShift",id:"late",name:"晚班",label:"晚",color:"orange",times}})).code;
  }, times);
  assert.equal(result, "APPLIED");
  await tab.waitForFunction(async t => (await chrome.alarms.get("checkin-next"))?.scheduledTime === t, points[1]);
  await tab.close();
  assert.ok(Date.now() < first);
  console.log("cancelled", minute(first), "armed", times);
  await delay(points[2] + 10000 - Date.now());
  // Inspect stored receipts directly, without sending a view request or opening the calendar.
  const records = await sw.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("checkin-local");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const rows = await new Promise((resolve, reject) => {
      const req = db.transaction("snapshots").objectStore("snapshots").get("current");
      req.onsuccess = () => resolve(req.result.records);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows.map(({minute, calledAt, dueAt, state, channel}) => ({minute, lag:calledAt-dueAt, state, channel}));
  });
  console.log("observed", local(Date.now()), records);
  assert.deepEqual(records.map(r => r.minute), times.map(t => t.at));
  assert.ok(records.every(r => r.channel === "system" && r.state === "accepted" && r.lag >= 0 && r.lag < 10000));
  console.log("PASS cancellation and adjacent system API calls");
} finally { await ctx?.close(); }
