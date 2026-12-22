// Run only with an isolated profile. No notification mock, local silent popup only.
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const { chromium } = await import(process.env.PLAYWRIGHT_PATH || "playwright");
const ext = resolve(process.env.EDGE_PACKAGE || "dist/edge");
const profile = await mkdtemp(join(tmpdir(), "checkin-24-"));
const beijing = time => new Date(time + 28800000).toISOString();
const now = beijing(Date.now()).slice(11, 16);
assert.ok(now < "19:58" || now >= "20:00", "Avoid the default system notification boundary");
const ctx = await chromium.launchPersistentContext(profile, {
  channel: "msedge", headless: process.env.HEADED !== "1", offline: true,
  args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext, "--mute-audio", "--disable-background-networking"],
});
const stress = process.env.LEDGER === "1";
const errors = [];
ctx.on("page", p => p.on("pageerror", e => errors.push(e.message)));
ctx.on("request", r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
ctx.setDefaultTimeout(8000);
try {
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
  const home = new URL("/index.html", sw.url()).href;
  const page = await ctx.newPage();
  await page.goto(home);
  async function openToolbar() {
    await page.bringToFront();
    await page.waitForFunction(async () => !(await chrome.runtime.getContexts({ contextTypes: ["POPUP"] })).length);
    // Allow Edge to finish the previous native popup's close animation.
    await delay(500);
    await sw.evaluate(() => chrome.action.openPopup());
  }
  const view = async () => page.evaluate(async () => (await chrome.runtime.sendMessage({ op: "view" })).view);
  const button = name => page.getByRole("button", { name, exact: true });
  const back = () => button("返回月历").click();
  const today = page.locator('[aria-current="date"]');
  await today.waitFor();
  const v = await view();
  assert.equal(v.revision, 0);
  assert.equal(await page.evaluate(() => document.querySelector(".toolbar") === null), true);
  console.log("Edge", ctx.browser().version(), "fresh", v.today);
  await button("提醒设置").click();
  const switches = page.getByRole("switch");
  await switches.nth(1).click();
  await page.locator('input[value="popup"]').check();
  if (await switches.last().getAttribute("aria-checked") === "true") await switches.last().click();
  await back();
  const settings = (await view()).settings;
  assert.equal(settings.missingEnabled, false);
  assert.equal(settings.popupSound, false);
  assert.equal(settings.checkinMode, "popup");
  if (stress) {
    // Only in this fresh disposable profile. Simulate five years of prior accepted keys.
    await page.evaluate(async today => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("checkin-local");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = db.transaction("snapshots", "readwrite");
      const table = tx.objectStore("snapshots");
      const get = table.get("current");
      get.onsuccess = () => {
        const s = get.result;
        const start = Date.parse(today + "T00:00Z") - 1825 * 86400000;
        for (let i = 0; i < 1825; i++) {
          const day = new Date(start + i * 86400000).toISOString().slice(0, 10);
          for (const minute of ["08:00", "12:00", "14:00", "18:00", "20:00"]) {
            const dueAt = Date.parse(day + "T" + minute + "+08:00");
            s.records.push({ key: "checkin/" + day + "/" + minute, day, minute, kind: "checkin",
              dueAt, calledAt: dueAt, updatedAt: dueAt, revision: s.revision++, state: "accepted", channel: "system" });
          }
        }
        table.put(s, "current");
      };
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      db.close();
    }, v.today);
    await page.reload();
    await today.waitFor();
    assert.equal((await view()).processedKeys.length, 9125);
  }
  await page.setViewportSize({ width: 360, height: 600 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const start = Date.now();
  await today.evaluate(el => { for (let n = 0; n < 4; n++) el.click(); });
  await page.locator(".save-state").getByText("已保存").waitFor();
  assert.equal((await view()).schedules.length, 0);
  console.log("PASS four taps ms", Date.now() - start, "large ledger", stress);
  await openToolbar();
  const toolbar = async selector => page.waitForFunction(s =>
    chrome.extension.getViews({ type: "popup" })[0]?.document.querySelector(s), selector);
  await toolbar(".calendar");
  const size = await page.evaluate(() => {
    const win = chrome.extension.getViews({ type: "popup" })[0];
    const doc = win.document;
    doc.querySelector('[aria-current="date"]').click();
    return [win.innerWidth, win.innerHeight, doc.documentElement.scrollWidth];
  });
  assert.ok(size[0] >= 350 && size[2] <= size[0], JSON.stringify(size));
  await page.waitForFunction(() => chrome.extension.getViews({ type: "popup" })[0]?.document
    .querySelector(".save-state")?.textContent === "已保存");
  await page.evaluate(() => chrome.extension.getViews({ type: "popup" })[0].close());
  await page.reload();
  await today.waitFor();
  assert.equal((await view()).schedules[0].shiftId, "day");
  await openToolbar();
  await toolbar(".calendar");
  const independent = ctx.waitForEvent("page");
  await page.evaluate(() => chrome.extension.getViews({ type: "popup" })[0].document.querySelector("footer a").click());
  const tab = await independent;
  await tab.locator(".calendar").waitFor();
  assert.equal(tab.url(), home);
  assert.equal(await tab.locator(".toolbar").count(), 0);
  await tab.close();
  await page.bringToFront();
  await page.evaluate(() => chrome.extension.getViews({ type: "popup" })[0]?.close());
  console.log("PASS toggle, rapid taps, toolbar size and save", size);
  await button("班次管理").click();
  await page.locator(".shift-row").first().click();
  const due = Math.ceil((Date.now() + 65000) / 60000) * 60000;
  const minute = beijing(due).slice(11, 16);
  assert.equal(beijing(due).slice(0, 10), v.today, "Run before Beijing midnight");
  await page.locator(".time-row button").last().click();
  await page.locator('input[type="time"]').first().fill(minute);
  await button("保存班次").click();
  await back();
  await today.waitFor();
  const after = await view();
  assert.equal(after.nextCheckinAt, due);
  const route = home + "?date=" + v.today;
  await page.goto(route + "&kind=missing");
  await page.locator(".location-note").getByText(/该日已有排班/).waitFor();
  await page.goto(route + "&kind=checkin");
  await today.waitFor();
  assert.equal(await page.locator(".location-note").count(), 0);
  assert.equal((await view()).revision, after.revision);
  await page.goto(route + "&kind=bad", { waitUntil: "commit" });
  await page.waitForURL(home);
  await today.waitFor();
  console.log("PASS shift, typed routes, no edit. Due", minute);
  // Close while the panel still shows an optimistic edit. Re-read, never replay.
  await openToolbar();
  await toolbar(".calendar");
  await page.evaluate(() => {
    const win = chrome.extension.getViews({ type: "popup" })[0];
    win.document.querySelector('.day:not(.past):not([aria-current="date"])')?.click();
    win.close();
  });
  await page.reload();
  await today.waitFor();
  const stable = await view();
  assert.ok([0, 1].includes(stable.revision - after.revision));
  assert.equal(stable.schedules.length, 1 + stable.revision - after.revision);
  console.log("PASS immediate close, applied edits", stable.revision - after.revision);
  if (process.env.NATURAL === "1") {
    const alert = ctx.waitForEvent("page", { timeout: 165000 });
    if (stress) {
      await delay(Math.max(0, due - Date.now() - 500));
      await page.evaluate(() => {
        const next = document.querySelector('.day:not(.past):not([aria-current="date"])');
        if (!next) throw Error("Need a future date this month");
        for (let i = 0; i < 4; i++) next.click();
      });
    } else await page.close();
    const popup = await alert;
    await popup.getByText(minute, { exact: false }).first().waitFor();
    const late = Date.now() - due;
    assert.ok(late >= 0 && late < 60000);
    await Promise.all([popup.waitForEvent("close"), popup.getByRole("button", { name: "知道了" }).click()]);
    const reopened = await ctx.newPage();
    await reopened.goto(home);
    await reopened.locator(".calendar").waitFor();
    const snapshot = await reopened.evaluate(async () => (await chrome.runtime.sendMessage({ op: "view" })).view);
    assert.equal(snapshot.processedKeys.length, stress ? 9126 : 1);
    assert.equal(snapshot.recent[0].dismissal, "confirmed");
    assert.equal(snapshot.recent[0].channel, "popup");
    console.log("PASS natural silent popup, display delay ms", late, "receipt", snapshot.recent[0].dismissal);
  }
  assert.deepEqual(errors, []);
  console.log("PASS no HTTP(S), no page errors");
} finally {
  await ctx.close();
}
