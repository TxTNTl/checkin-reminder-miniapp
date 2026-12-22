import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const { chromium } = await import(process.env.PLAYWRIGHT_PATH || "playwright");
const ext = resolve(process.env.EDGE_PACKAGE || "dist/edge");
const beijing = new Date(Date.now() + 28800000).toISOString();
assert.ok(!["19:58", "19:59"].includes(beijing.slice(11, 16)), "Avoid 20:00");
const target = (Number(beijing.slice(0, 4)) + 1) + "-02-01";
const profile = () => mkdtemp(join(tmpdir(), "checkin-reopen-"));

async function inspect(path, edit = false) {
  const ctx = await chromium.launchPersistentContext(path, {
    channel: "msedge", offline: true, headless: true,
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext, "--mute-audio", "--disable-background-networking"],
  });
  ctx.setDefaultTimeout(10000);
  try {
    const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
    const page = await ctx.newPage();
    await page.goto(new URL("/index.html?date=" + target + "&kind=missing", sw.url()).href);
    const day = page.locator('.day.selected[data-date="' + target + '"]');
    await day.waitFor();
    const read = () => page.evaluate(async () => (await chrome.runtime.sendMessage({ op: "view" })).view);
    const initial = await read();
    if (!edit) return initial;
    assert.equal(initial.revision, 0);
    await day.click();
    await page.locator(".save-state").getByText("已保存").waitFor();
    await page.getByRole("button", { name: "提醒设置" }).click();
    await page.locator('input[value="popup"]').check();
    const sound = page.getByRole("switch").last();
    if (await sound.getAttribute("aria-checked") === "true") await sound.click();
    await page.getByRole("button", { name: "返回月历" }).click();
    await day.waitFor();
    const saved = await read();
    assert.equal(saved.settings.popupSound, false);
    assert.equal(saved.settings.checkinMode, "popup");
    assert.equal(saved.schedules[0].date, target);
    await page.getByRole("button", { name: "提醒设置" }).click();
    const alert = ctx.waitForEvent("page");
    await page.getByRole("button", { name: "测试提醒效果" }).click();
    const popup = await alert;
    await popup.locator("h1").getByText(/测试/).waitFor();
    await popup.getByRole("button", { name: "知道了" }).click();
    const after = await read();
    assert.equal(after.revision, saved.revision);
    assert.deepEqual(after.processedKeys, []);
    return saved;
  } finally { await ctx.close(); }
}

const path = await profile();
const saved = await inspect(path, true);
const reopened = await inspect(path);
for (const key of ["datasetId", "revision", "schedules", "settings", "processedKeys"]) {
  assert.deepEqual(reopened[key], saved[key]);
}
const fresh = await inspect(await profile());
assert.notEqual(fresh.datasetId, saved.datasetId);
assert.equal(fresh.revision, 0);
assert.equal(fresh.schedules.length, 0);
console.log("PASS next-year route, popup preview, profile restart and separate profile");
