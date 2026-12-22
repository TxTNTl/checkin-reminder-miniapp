// Real elapsed time, no system clock changes or personal Edge profiles.
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || "playwright");
const ext = resolve(process.env.EDGE_PACKAGE || "dist/edge");
const profile = await mkdtemp(join(tmpdir(), "checkin-recovery-"));
const local = t => new Date(t + 28800000).toISOString().slice(0, 19);
const minute = t => local(t).slice(11, 16);
const first = Math.ceil((Date.now() + 45000) / 60000) * 60000;
const points = [first, first + 360000, first + 720000];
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
async function read() {
  const tab = await ctx.newPage();
  await tab.goto(home);
  await tab.locator(".calendar").waitFor();
  const view = await tab.evaluate(async () => (await chrome.runtime.sendMessage({op:"view"})).view);
  await tab.close();
  return view;
}
async function confirm(when, timeout) {
  const isAlert = p => p.url().includes("/worker/alert.html?dataset=");
  const end = Date.now() + timeout;
  let win;
  while (!(win = ctx.pages().find(isAlert)) && Date.now() < end) await delay(100);
  assert.ok(win, "No automatic popup for " + minute(when));
  await win.locator("strong").getByText(minute(when), {exact:true}).waitFor();
  assert.equal(await win.locator("strong").count(), 1);
  const late = Date.now() - when;
  console.log("popup", minute(when), "observed delay ms", late);
  assert.ok(late >= 0 && late <= 600000);
  await Promise.all([win.waitForEvent("close"), win.getByRole("button", {name:"知道了"}).click()]);
}
try {
  await open();
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
  home = new URL("/index.html", sw.url()).href;
  const tab = await ctx.newPage();
  await tab.goto(home);
  await tab.locator(".calendar").waitFor();
  const next = await tab.evaluate(async ({date, times}) => {
    const send = m => chrome.runtime.sendMessage(m);
    let {view} = await send({op:"view"});
    for (const change of [
      {type:"editSettings",patch:{missingEnabled:false,checkinMode:"popup",popupSound:false}},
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
  await ctx.close();
  assert.ok(Date.now() < first);
  console.log("closed", local(Date.now()), "points", points.map(minute), "restart", minute(first + 660000));
  await delay(first + 660000 - Date.now());
  await open();
  await confirm(points[1], 20000);
  const v = await read();
  assert.equal(v.missed, true);
  assert.equal(v.nextCheckinAt, points[2]);
  assert.deepEqual(v.processedKeys, ["checkin/" + date + "/" + minute(points[1])]);
  await confirm(points[2], 90000);
  await ctx.close();
  await open();
  await delay(5000);
  const final = await read();
  assert.deepEqual(final.processedKeys, points.slice(1).map(t => "checkin/" + date + "/" + minute(t)));
  assert.ok(final.recent.every(r => r.dismissal === "confirmed"));
  assert.ok(!ctx.pages().some(p => p.url().includes("alert.html")));
  console.log("PASS expired, caught up, next natural alarm, confirmed, no replay", final.processedKeys);
} finally { await ctx?.close(); }
