import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { computeReminders } from "../../../../../dist/core/reminders/index.js";

const { chromium } = await import(process.env.PLAYWRIGHT_PATH || "playwright");
const dist = new URL("../../../../../dist/t18/", import.meta.url);
const shots = new URL("screens/", dist);
await mkdir(shots, { recursive: true });
const files = {
  "/": `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <link rel="stylesheet" href="/calendar.css"><link rel="stylesheet" href="/settings.css">
    <div class="shell"><main></main></div><script type="module" src="/fixture.mjs"></script></html>`,
  "/fixture.mjs": await readFile(new URL("fixture.mjs", import.meta.url)),
  "/calendar.css": await readFile(new URL("../../calendar/style.css", import.meta.url)),
  "/settings.css": await readFile(new URL("../style.css", import.meta.url)),
  "/calendar/dom.js": await readFile(new URL("apps/edge/views/calendar/dom.js", dist)),
};
for (const name of ["index.js", "session.js"]) {
  files["/" + name] = await readFile(new URL("apps/edge/views/settings/" + name, dist));
}
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--mute-audio", "--disable-background-networking"] });
try {
  console.log(new Date().toISOString(), "Edge", browser.version(), "offline / America/Los_Angeles");
  const p = await browser.newPage({ viewport: { width: 360, height: 600 },
    locale: "zh-CN", timezoneId: "America/Los_Angeles", offline: true, serviceWorkers: "block" });
  const errors = [];
  p.on("pageerror", e => errors.push(e.message));
  p.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  p.setDefaultTimeout(3000);
  const url = "https://settings.invalid/";
  await p.route("**/*", route => {
    const request = route.request().url();
    const path = new URL(request).pathname;
    if (!request.startsWith(url) || !Object.hasOwn(files, path)) {
      errors.push(request);
      return route.abort();
    }
    return route.fulfill({ body: files[path], contentType: path === "/" ? "text/html" :
      path.endsWith(".css") ? "text/css" : "text/javascript" });
  });
  const role = (r, name) => p.getByRole(r, { name, exact: true });
  const click = name => role("button", name).click();
  const checkin = role("switch", "打卡提醒"), missing = role("switch", "排班缺失提醒");
  const sound = role("switch", "弹窗声音"), popup = role("radio", "醒目弹窗"), system = role("radio", "系统通知");
  const preview = role("button", "测试提醒效果");
  const feedback = p.locator(".st-feedback");
  const set = data => p.evaluate(data => Object.assign(window.fixture, data) && true, data);
  const state = () => p.evaluate(() => JSON.parse(JSON.stringify(window.fixture)));
  const fresh = async (width = 360) => {
    await p.setViewportSize({ width, height: 600 });
    await p.goto(url);
    await checkin.waitFor();
  };
  const shot = async name => {
    const bad = await p.evaluate(() => [...document.querySelectorAll("main, button, label, summary, p, header")]
      .filter(e => e.getClientRects().length && (e.scrollWidth > e.clientWidth + 1
        || e.getBoundingClientRect().right > innerWidth + 1
        || (e.matches("button,label,summary") && e.getBoundingClientRect().height < 44)))
      .map(e => e.outerHTML.slice(0, 90)));
    assert.deepEqual(bad, []);
    await p.screenshot({ path: fileURLToPath(new URL(name + ".png", shots)), fullPage: true });
  };
  await fresh();
  assert(await checkin.isChecked() && await missing.isChecked() && await system.isChecked() && await sound.isDisabled());
  assert.match(await missing.innerText(), /20:00.*明天起 5 天.*系统通知/s);
  assert.equal((await state()).previews.length, 0);
  await p.mouse.click(150, 26);
  await shot("normal");
  await preview.click();
  assert.match(await p.locator(".st-outcome").innerText(), /受理.*不保证/);
  const first = await state();
  assert.deepEqual(first.previews, [{ mode: "system", sound: false }]);
  assert.deepEqual(first.edits, []);
  await checkin.click();
  assert(!await checkin.isChecked() && await missing.isChecked());
  await popup.check();
  await sound.click();
  await preview.click();
  const after = await state();
  assert.deepEqual(after.previews[1], { mode: "popup", sound: false });
  assert.deepEqual(after.edits.map(e => e.patch), [{ checkinEnabled: false }, { checkinMode: "popup" }, { popupSound: false }]);
  await p.evaluate(() => window.fixture.mount());
  assert(await popup.isChecked() && !await sound.isChecked() && await missing.isChecked());
  await system.check();
  assert.equal((await state()).previews.length, 2);
  console.log("PASS TC-20/39/40 offline defaults, independent switches, remount, explicit previews only");

  await fresh();
  await set({ permission: "denied" });
  await click("检查权限");
  assert(await preview.isDisabled());
  await shot("denied");
  await click("返回月历");
  assert.equal((await state()).exits, 1);
  await popup.check();
  await preview.click();
  assert.equal((await state()).checks, 2);
  await system.check();
  await set({ permission: "unknown" });
  await click("检查权限");
  assert(await preview.isDisabled());
  await set({ permission: "granted" });
  await click("检查权限");
  assert(await preview.isEnabled());
  assert.deepEqual((await state()).previews, [{ mode: "popup", sound: true }]);
  console.log("PASS TC-17 denied, unknown, explicit recovery, back, no automatic preview or repeated grant request");

  await fresh(400);
  await set({ hold: true });
  await checkin.click();
  await checkin.click();
  await popup.check();
  await sound.click();
  await system.check();
  await popup.check();
  assert(await preview.isDisabled());
  assert.equal((await state()).edits.length, 1);
  await shot("queued");
  await p.evaluate(() => { window.fixture.hold = false; window.fixture.resume(); });
  await p.getByText("设置已保存", { exact: true }).waitFor();
  const patches = [{ checkinEnabled: false }, { checkinEnabled: true }, { checkinMode: "popup" },
    { popupSound: false }, { checkinMode: "system" }, { checkinMode: "popup" }];
  assert.deepEqual((await state()).edits, patches.map((patch, i) =>
    ({ type: "editSettings", datasetId: "demo", baseRevision: 7 + i, patch })));
  assert(await popup.isChecked() && !await sound.isChecked() && await checkin.isChecked());
  await shot("saved");
  console.log("PASS TC-20/39 six rapid switches, one in flight, exact whitelist, base revisions 7..12");

  await fresh();
  await set({ response: "WRITE_FAILED" });
  await checkin.click();
  assert(await checkin.isChecked() && await checkin.isDisabled());
  await shot("failed");
  await click("重新检查");
  await set({ response: "CONFLICT" });
  await popup.click();
  assert.match(await feedback.innerText(), /冲突/);
  assert(await system.isChecked() && !await missing.isChecked());
  assert.equal((await state()).reads, 3);
  await set({ response: "APPLIED", started: true });
  await checkin.click();
  assert.match(await feedback.innerText(), /仍可能收到/);
  assert.equal((await state()).edits[2].baseRevision, 10);
  console.log("PASS TC-20 rollback, read-only recheck, conflict auto-read without replay, in-flight warning");

  await fresh();
  await set({ response: "WRITE_UNKNOWN", hold: true });
  await checkin.click();
  await missing.click();
  await p.evaluate(() => window.fixture.resume());
  assert.match(await feedback.innerText(), /未明/);
  assert(await preview.isDisabled() && await checkin.isDisabled() && !await missing.isChecked());
  assert.match(await feedback.innerText(), /1 项后续操作未提交/);
  await shot("unknown");
  await set({ readCode: "WRITE_UNKNOWN" });
  await click("重新检查");
  assert(await missing.isDisabled());
  await set({ readCode: "READY", hold: false });
  await click("重新检查");
  assert(await checkin.isChecked() && await missing.isChecked() && await preview.isEnabled());
  assert.equal((await state()).edits.length, 1);
  for (const change of [{ response: "disconnect" }, { response: "APPLIED", stale: true }]) {
    await set(change);
    await checkin.click();
    assert(await missing.isDisabled());
    assert.match(await feedback.innerText(), /未明/);
    await click("重新检查");
  }
  console.log("PASS TC-20 unknown freezes draft and discards pending writes, disconnect, stale reply, stable recovery");

  await fresh();
  await set({ response: "UNCHANGED" });
  await checkin.click();
  assert(await checkin.isChecked());
  assert.match(await feedback.innerText(), /未变化/);
  await set({ response: "APPLIED", delayReply: true });
  await p.clock.install();
  await checkin.click();
  await p.clock.fastForward(8100);
  assert(await checkin.isDisabled());
  assert.match(await feedback.innerText(), /未明/);
  // Hold the old response past a fresh read of a later authoritative revision.
  await p.evaluate(() => {
    const f = window.fixture;
    f.view.revision = 12;
    f.view.settings.checkinEnabled = true;
    f.view.settings.missingEnabled = false;
  });
  await click("重新检查");
  await p.evaluate(() => window.fixture.release());
  assert(await checkin.isChecked() && !await missing.isChecked() && await checkin.isEnabled());
  assert.doesNotMatch(await feedback.innerText(), /已保存/);
  await set({ readCode: "CORRUPT" });
  await p.evaluate(() => window.fixture.mount());
  assert.equal(await checkin.count(), 0);
  assert.match(await feedback.innerText(), /排班暂不可用/);
  console.log("PASS TC-20 UNCHANGED, simulated 8s timeout, ignored late reply, no default settings on corrupt read");

  await fresh();
  await missing.click();
  await missing.click();
  const edits = (await state()).edits;
  assert.deepEqual(edits.map(e => e.patch), [{ missingEnabled: false }, { missingEnabled: true }]);
  const check = 1797595200000;
  for (const delta of [-1, 0, 1, 60000]) {
    // Only the fake adapter supplies the commit time. Run the actual T-10 rules.
    const settings = { ...first.view.settings, ...edits[1].patch, missingFrom: check + delta };
    const result = computeReminders({ datasetId: "demo", revision: 9, today: "2026-12-18",
      settings, days: [] }, [], check + Math.max(10, delta));
    assert.deepEqual(result.due.map(e => e.kind), delta < 0 ? ["missing"] : []);
    assert.equal(result.nextAt, check + 86400000);
  }
  const plan = { datasetId: "demo", revision: 12, today: "2026-12-18", settings: first.view.settings,
    days: [{ date: "2026-12-18", minutes: [{ at: "20:00", eligibleFrom: check - 1 }] }] };
  const due = computeReminders(plan, [], check + 300000).due;
  assert.deepEqual(due.map(item => item.kind), ["checkin", "missing"]);
  for (const { patch } of after.edits.filter(e => e.patch.checkinMode)) {
    const changed = { ...plan, settings: { ...plan.settings, ...patch } };
    assert.deepEqual(computeReminders(changed, due.map(item => item.key), check + 300000).due, []);
  }
  console.log("PASS TC-39 T-10 occupied simultaneous keys stay processed after mode switch");
  console.log("PASS TC-15 actual UI patches + injected commit + T-10, 20:00 -1/0/+1/+60000 ms");

  await fresh();
  await popup.check();
  const view = (await state()).view;
  view.warning = "ALARM_FAILED";
  view.missed = true;
  view.recent = [{ state: "unknown", channel: "popup" }, { state: "accepted", channel: "popup", sound: "blocked" }];
  await set({ view });
  await p.evaluate(() => window.fixture.mount());
  assert.match(await p.locator(".st-issues").innerText(), /待恢复.*错过.*未知.*切回系统.*声音受限/s);
  for (const [testResult, text] of [["BUSY", /已有提醒窗/], ["failed", /失败/], ["RESULT_UNKNOWN", /不会自动重试/]]) {
    await set({ testResult });
    await preview.click();
    assert.match(await p.locator(".st-outcome").innerText(), text);
  }
  assert.deepEqual((await state()).view, view);
  assert.equal((await state()).previews.length, 3);
  await shot("diagnostics");
  await system.check();
  await set({ testResult: "NO_GRANT" });
  await preview.click();
  assert(await preview.isDisabled());
  assert.match(await p.locator(".st-outcome").innerText(), /通知权限/);
  assert.equal((await state()).edits.length, 2);
  console.log("PASS TC-40/41/42 busy window, failed and unknown preview, no change to view, warning and sound diagnostics");

  await fresh();
  const press = key => p.keyboard.press(key);
  await press("Tab");
  assert(await checkin.evaluate(e => e === document.activeElement));
  await press("Space");
  await press("Tab");
  await press("Enter");
  await press("Tab");
  await press("ArrowRight");
  await press("Tab");
  assert(await sound.evaluate(e => e === document.activeElement));
  await press("Space");
  assert.equal((await state()).edits.length, 4);
  await p.emulateMedia({ forcedColors: "active" });
  await shot("keyboard");
  await p.emulateMedia({ forcedColors: "none" });
  await p.locator("summary").click();
  assert.match(await p.locator("details").innerText(), /20:00.*次日检查/);
  await shot("help");
  assert.deepEqual(errors, []);
  console.log("PASS TC-32 360/400px, 44px targets, Tab, Space, Enter, arrows, forced colors. No page errors or unexpected requests.");
} finally {
  await browser.close();
}
