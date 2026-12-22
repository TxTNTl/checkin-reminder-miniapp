import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || "playwright");
const out = new URL("../../../../../dist/calendar-test/", import.meta.url);
const shots = new URL("screens/", out);
await mkdir(shots, { recursive: true });
const css = await readFile(new URL("../style.css", import.meta.url), "utf8");
const browser = await chromium.launch({ channel: "msedge", headless: true });
console.log("Edge", browser.version());
const context = await browser.newContext({ offline: true, timezoneId: "America/Los_Angeles",
  locale: "zh-CN", viewport: { width: 360, height: 600 } });
const errors = [];
const page = await context.newPage();
page.on("pageerror", e => errors.push(e.message));
page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
page.setDefaultTimeout(3500);
const origin = "https://calendar.invalid";
await context.route("**/*", async route => {
  const url = new URL(route.request().url());
  if (url.origin === origin) {
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body:
      `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>${css}</style>
      <div class="shell"><main></main></div></html>` });
    if (url.pathname === "/fixture.mjs") return route.fulfill({ path: fileURLToPath(new URL("./fixture.mjs", import.meta.url)),
      contentType: "text/javascript" });
    if (/^\/(apps|packages)\/[\w/-]+\.js$/.test(url.pathname)) {
      return route.fulfill({ path: fileURLToPath(new URL(url.pathname.slice(1), out)), contentType: "text/javascript" });
    }
  }
  errors.push(url.href);
  return route.abort();
});
const $ = selector => page.locator(selector);
const date = day => $(`[data-date="${day}"]`);
const click = name => page.getByRole("button", { name, exact: true }).click();
const focused = async day => assert.equal(await page.evaluate(() => document.activeElement.dataset.date), day);
const shot = async name => {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.screenshot({ path: fileURLToPath(new URL(name + ".png", shots)) });
};
const day = "2026-08-01";
const start = async (today = day, options = {}, time = "07:00:00") => {
  await page.clock.setFixedTime(new Date(today + "T" + time + "+08:00"));
  await page.goto(origin);
  await page.evaluate(async options => (await import("/fixture.mjs")).start(options), options);
};
const calls = () => page.evaluate(() => test.calls);
const hold = () => page.evaluate(() => { test.hold = true; });
const release = mode => page.evaluate(mode => test.release(mode), mode);
const text = selector => $(selector).innerText();
async function layout(width, height) {
  await page.setViewportSize({ width, height });
  const metrics = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("button")];
    const boxes = buttons.map(b => b.getBoundingClientRect());
    return {
      minWidth: Math.min(...boxes.map(b => b.width)), minHeight: Math.min(...boxes.map(b => b.height)),
      nextBottom: document.querySelector(".next-checkin").getBoundingClientRect().bottom,
      gridBottom: document.querySelector(".month-grid").getBoundingClientRect().bottom,
      overflow: document.documentElement.scrollWidth - innerWidth,
      clipped: buttons.filter(b => b.scrollWidth > b.clientWidth || b.scrollHeight > b.clientHeight).length,
    };
  });
  console.log(width, height, metrics);
  assert(metrics.minHeight >= 44 && metrics.minWidth >= 44 && metrics.nextBottom <= height);
  assert.equal(metrics.overflow + metrics.clipped, 0);
  if (height >= 600) assert(metrics.gridBottom <= height);
}
try {
  await start(day, { custom: true, assigned: {
    "2026-08-01": "day", "2026-08-02": "late", "2026-08-03": "rest", "2026-08-04": "c1",
    "2026-08-06": "c2", "2026-08-07": "day", "2026-08-08": "late", "2026-08-09": "rest",
  } });
  assert.equal(await $(".month-grid > *").count(), 42);
  assert.equal(await $(".month-grid > *").nth(5).getAttribute("data-date"), day);
  assert.equal(await $(".day").count(), 31);
  assert.match(await text(".summary"), /今天 09:30/);
  assert.match(await text(".summary"), /1 天未排.*08\/05/);
  for (const width of [360, 400, 980]) {
    await layout(width, width === 980 ? 840 : 600);
    await shot("six-" + width);
  }
  await layout(360, 320);
  await shot("short");
  await page.setViewportSize({ width: 360, height: 600 });
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.ariaLabel), "班次管理");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.ariaLabel), "提醒设置");
  await click("今天");
  await page.keyboard.press("ArrowRight");
  await focused("2026-08-02");
  await page.emulateMedia({ forcedColors: "active" });
  await layout(360, 600);
  await shot("keyboard");
  await page.emulateMedia({ forcedColors: "none" });
  assert.match(await date("2026-08-02").getAttribute("aria-label"), /2026-08-02，晚班，点击切换班次/);
  await page.keyboard.press("ArrowDown");
  await focused("2026-08-09");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowLeft");
  await focused(day);
  assert.deepEqual(await calls(), []);
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.keyboard.press("Space");
  assert.equal((await calls()).length, 2);
  assert.equal(await text(".detail h3"), "休息");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await focused(day);
  console.log("PASS TC-06/32 layout, forced colors, focus and keyboard");
  await start("2026-08-02", { custom: true });
  await date(day).click();
  assert.match(await text(".detail"), /只读/);
  for (const name of ["白班", "晚班", "休息", "早班", "培训", "未设置"]) {
    await date("2026-08-02").click();
    assert.equal(await text(".detail h3"), name);
  }
  assert.equal((await calls()).length, 6);
  assert.match(await text(".summary"), /暂无打卡计划/);
  await click("班次管理");
  assert.equal(await page.evaluate(() => test.opened), "shifts");
  await click("提醒设置");
  assert.equal(await page.evaluate(() => test.opened), "settings");
  console.log("PASS TC-05 past read-only, custom cycle and navigation callbacks");

  await start();
  await hold();
  const box = await date(day).boundingBox();
  await page.mouse.click(box.x + 10, box.y + 10, { clickCount: 3 });
  assert.equal(await text(".detail h3"), "休息");
  assert.equal(await text(".save-state"), "待保存");
  assert.equal((await calls()).length, 1);
  await shot("pending");
  await release("APPLIED");
  assert.equal(await text(".detail h3"), "休息");
  assert.match(await text(".summary"), /今天 09:30/);
  await release("APPLIED");
  assert.equal(await text(".detail h3"), "休息");
  await release("APPLIED");
  assert.equal(await text(".save-state"), "已保存");
  assert.deepEqual(await calls(), [7, 8, 9].map(baseRevision => ({
    datasetId: "example", baseRevision, intent: { type: "cycleDate", date: day },
  })));
  assert.equal((await date(day).boundingBox()).y, box.y);
  await date(day).click();
  await release("UNCHANGED");
  assert.equal(await text(".detail h3"), "休息");
  await date(day).click();
  await date("2026-08-02").click();
  await release("WRITE_FAILED");
  assert.equal(await date(day).locator(".badge").innerText(), "休");
  assert.equal(await text(".detail h3"), "未设置");
  assert.match(await text(".calendar-warning"), /保存失败/);
  assert.equal((await calls()).length, 5);
  assert.equal((await date(day).boundingBox()).y, box.y);
  await shot("rollback");
  await date(day).click();
  await page.evaluate(day => test.apply({ type: "assignDate", date: day, shiftId: "late" }), day);
  await release("CONFLICT");
  assert.match(await text(".calendar-warning"), /版本已变化/);
  assert.equal(await text(".detail h3"), "晚班");
  assert.equal(await page.evaluate(() => test.reads), 3);
  await date(day).click();
  assert.equal((await calls()).at(-1).baseRevision, 11);
  await release("APPLIED");
  await start();
  await hold();
  await date(day).click();
  await date(day).click();
  await date("2026-08-02").click();
  await release("APPLIED");
  await release("WRITE_FAILED");
  assert.equal(await date(day).locator(".badge").innerText(), "白");
  assert.equal(await text(".detail h3"), "未设置");
  assert.equal((await calls()).length, 2);
  assert.match(await text(".next-checkin"), /今天 09:30/);
  console.log("PASS TC-07 serial click, authoritative responses, rollback and conflict reread");

  await start();
  await page.evaluate(() => { test.holdRead = true; window.firstRead = calendar.refresh(); });
  await page.evaluate(async day => {
    test.apply({ type: "cycleDate", date: day });
    test.holdRead = false;
    await calendar.refresh();
    test.releaseRead();
    await window.firstRead;
  }, day);
  assert.equal(await text(".detail h3"), "白班");
  for (const mode of ["WRITE_UNKNOWN", "disconnect", "stale", "foreign"]) {
    await start();
    await hold();
    await date(day).click();
    await date(day).click();
    await release(mode);
    assert.match(await text(".calendar-warning"), /未明/);
    assert.equal(await text(".detail h3"), "晚班");
    assert(await $(".manage").first().isDisabled());
    await date(day).click();
    assert.equal((await calls()).length, 1);
    if (mode === "WRITE_UNKNOWN") {
      await shot("unknown");
      await page.evaluate(() => { test.readError = "WRITE_UNKNOWN"; });
      await click("重新检查");
      assert.match(await text(".calendar-warning"), /未明/);
      await page.evaluate(day => { test.readError = null; test.apply({ type: "cycleDate", date: day }); }, day);
      await click("重新检查");
      assert.equal(await text(".detail h3"), "白班");
      assert.equal((await calls()).length, 1);
      await date(day).click();
      assert.equal((await calls()).at(-1).baseRevision, 8);
      await release("APPLIED");
    }
  }
  await start(day, { readError: "CORRUPT" });
  assert.equal(await $(".day").count(), 0);
  assert.match(await text("main"), /排班暂不可用/);
  console.log("PASS TC-07/28 reversed reads, unknown, stale and wrong dataset, explicit stable recovery");

  for (const [today, target, days] of [
    ["2026-04-28", "2026-05-02", ["2026-04-29", "2026-04-30", "2026-05-01"]],
    ["2026-12-29", "2027-01-03", ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]],
  ]) {
    await start(today, { assigned: Object.fromEntries(days.map(d => [d, "rest"])) });
    await $("button.summary-row").click();
    await focused(target);
    await click("上个月");
    await click("下个月");
    await click("今天");
    await focused(today);
    await page.evaluate(target => calendar.locate("missing", target), target);
    await focused(target);
    await shot("route-" + target);
    await page.evaluate(date => calendar.locate("checkin", date), days[0]);
    await focused(days[0]);
    await page.evaluate(date => calendar.locate("missing", date), days[0]);
    assert.match(await text(".detail"), /该日已有排班/);
    await page.evaluate(() => calendar.locate("missing", "2027-02-29"));
    await focused(today);
    assert.deepEqual(await calls(), []);
  }
  console.log("PASS TC-16 month and year routes, filled and invalid targets, zero edits");

  await start("2026-12-18", { assigned: { "2026-12-18": "rest", "2026-12-19": "day" } }, "18:00:00");
  assert.match(await text(".next-checkin"), /明天 09:30/);
  await start(day, { assigned: { "2027-12-31": "day" } });
  assert.match(await text(".next-checkin"), /2027-12-31 09:30/);
  assert.equal((await $(".next-checkin").boundingBox()).height, 44);
  await start(day, { assigned: Object.fromEntries([2, 3, 4, 5, 6].map(n => ["2026-08-0" + n, "rest"])) });
  assert.match(await text(".summary"), /已全部排班/);
  await date("2026-08-04").click();
  assert.match(await text(".summary"), /1 天未排.*08\/04/);
  console.log("PASS TC-13/16 nextCheckinAt vs check, complete window and reopened gap");
  await page.goto("about:blank");
  await page.clock.install({ time: new Date("2026-12-31T23:59:20+08:00") });
  await page.goto(origin);
  await page.evaluate(async () => (await import("/fixture.mjs")).start());
  await click("今天");
  await page.clock.fastForward(45000);
  await focused("2027-01-01");
  assert.equal(await $(".day[aria-current=date]").getAttribute("data-date"), "2027-01-01");
  await hold();
  await date("2027-01-01").click();
  await page.clock.fastForward(15100);
  assert.match(await text(".calendar-warning"), /未明/);
  await release("APPLIED");
  assert.match(await text(".calendar-warning"), /未明/);
  await click("重新检查");
  assert.equal(await text(".detail h3"), "白班");
  assert.equal((await calls()).length, 1);
  await page.clock.fastForward(9 * 3600000 + 30 * 60000);
  assert.match(await text(".next-checkin"), /今天 18:30/);
  assert.deepEqual(errors, []);
  console.log("PASS TC-06/07 Beijing midnight, timeout and late success, no page errors");
} finally {
  await browser.close();
}
