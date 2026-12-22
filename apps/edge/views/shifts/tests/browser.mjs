// Run against the isolated T-36 build only. Resolve the compiled ESM imports
// locally so the Edge context needs neither a server nor file permissions.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { computeReminders } from "../../../../../dist/t15/packages/core/reminders/index.js";

const { chromium } = await import(process.env.PLAYWRIGHT_PATH || "playwright");
const root = fileURLToPath(new URL("../../../../../dist/t15/", import.meta.url));
const evidence = resolve(root, "screens");
mkdirSync(evidence, { recursive: true });
function moduleUrl(file) {
  const content = readFileSync(file, "utf8").replace(/from "(\.\.?\/[^"]+)"/g,
    (_, path) => 'from "' + moduleUrl(resolve(dirname(file), path)) + '"');
  return "data:text/javascript;base64," + Buffer.from(content).toString("base64");
}

const browser = await chromium.launch({ channel: "msedge", headless: true });
const context = await browser.newContext({ offline: true, locale: "zh-CN", timezoneId: "America/Los_Angeles",
  viewport: { width: 400, height: 780 } });
const p = await context.newPage();
p.setDefaultTimeout(3500);
const errors = [];
p.on("pageerror", e => errors.push(e.message));
p.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
p.on("request", r => { if (!r.url().startsWith("data:")) errors.push(r.url()); });
const $ = selector => p.locator(selector);
const btn = name => p.getByRole("button", { name, exact: true });
const click = name => btn(name).click();
const edit = id => $('.shift-row[data-id="' + id + '"]').click();
const name = p.getByLabel("班次名称");
const label = p.getByLabel("短标识");
const save = () => click("保存班次");
const times = $('input[type=time]');
const feedback = () => $("form > .error").innerText();
const status = () => $(".shift-status").innerText();
const calls = () => p.evaluate(() => demo.calls);
const inject = fault => p.evaluate(f => { demo.fault = f; }, fault);
const reset = mode => p.evaluate(m => start(m), mode);
async function addTime(at) {
  await click("添加时间");
  if (at) await times.last().fill(at);
}
async function shot(file) {
  const bad = await p.evaluate(() => [...document.querySelectorAll("main, .shift-row, .time-row, .fields, button, .palette label, input:not([type=radio])")]
    .filter(e => e.offsetWidth && (e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth + 1 ||
      (e.matches("button, label, input") && (e.offsetHeight < 44 || e.offsetWidth < 44))))
    .map(e => [e.className, e.offsetWidth, e.offsetHeight]));
  assert.deepEqual(bad, []);
  await p.screenshot({ path: resolve(evidence, file + ".png"), fullPage: true });
}

try {
  console.log("Edge", browser.version(), "offline", new Date().toISOString());
  await p.setContent('<html lang="zh-CN"><body><div class="shell"><main></main></div></body></html>');
  for (const file of ["../../calendar/style.css", "../style.css"]) {
    await p.addStyleTag({ content: readFileSync(new URL(file, import.meta.url), "utf8") });
  }
  await p.evaluate(async ([shifts, memory]) => {
    const { mountShiftManager } = await import(shifts);
    const { PreviewRoster } = await import(memory);
    window.start = mode => {
      const today = "2026-12-18";
      const d = window.demo = { calls: [], reads: 0, revision: 7, now: Date.parse("2026-12-17T07:00:00+08:00") };
      const roster = new PreviewRoster(() => d.now);
      d.view = () => ({ ...roster.read(), datasetId: "demo", revision: d.revision });
      d.apply = intent => {
        const problem = roster.submit(intent);
        if (problem) throw Error(problem.code);
        d.revision++;
      };
      d.assign = (date, shiftId) => d.apply(shiftId ? { type: "assignDate", date, shiftId } : { type: "clearDate", date });
      if (mode === "history") {
        d.apply({ type: "createShift", id: "c1", name: "早班", label: "早", color: "green",
          times: [{ at: "07:30" }, { at: "18:30" }] });
        for (const date of ["2026-12-17", today, "2026-12-19"]) d.assign(date, "c1");
      }
      d.now = Date.parse("2026-12-18T12:00:00+08:00");
      if (mode === "minutes") {
        d.now = Date.parse("2026-12-18T07:00:00+08:00");
        d.assign(today, "late");
        d.now = Date.parse("2026-12-18T08:01:00+08:00");
      }
      d.mount = () => {
        d.refresh = mountShiftManager(document.querySelector("main"), d.view(), {
          back(date) { d.destination = date; },
          newId: () => roster.newId(),
          async reload() {
            d.reads++;
            if (d.unstable) throw Error("unstable");
            return d.view();
          },
          async save(request) {
            d.calls.push(structuredClone(request));
            const { intent } = request;
            const fault = d.fault;
            d.fault = null;
            if (fault === "delay") await new Promise(resolve => { d.finish = resolve; });
            else if (fault === "disconnect") throw Error("port closed");
            else if (fault === "CONFLICT") {
              d.apply({ ...intent, name: "他处修改" });
              return { code: fault };
            } else if (fault === "wrongView") {
              return { status: "APPLIED", view: { ...d.view(), datasetId: "other", revision: d.revision + 1 } };
            } else if (fault && fault !== "lost") return typeof fault === "string" ? { code: fault } : fault;
            const before = roster.read();
            const problem = roster.submit(intent);
            if (problem) return problem;
            const changed = before.shifts.length !== roster.read().shifts.length ||
              before.shifts.some((s, i) => s !== roster.read().shifts[i]);
            if (changed) d.revision++;
            if (fault === "lost") return { code: "WRITE_UNKNOWN" };
            return { status: changed ? "APPLIED" : "UNCHANGED", view: d.view() };
          },
        });
      };
      d.mount();
    };
  }, [moduleUrl(resolve(root, "apps/edge/views/shifts/index.js")), moduleUrl(resolve(root, "poc/roster-preview/memory.js"))]);

  await reset();
  assert.deepEqual(await $(".time-list").allTextContents(),
    ["09:30  ·  18:30", "08:00  ·  17:00  ·  19:00  ·  23:00", "休息类 · 不提醒"]);
  await edit("rest");
  assert.equal(await $("input[type=time], .danger, .time-area").count(), 0);
  await name.fill("调休");
  await save();
  assert.match(await $(".shift-row").last().innerText(), /休息类/);
  await edit("rest");
  await save();
  assert.match(await status(), /未变化/);
  await reset();
  await p.keyboard.press("Tab");
  await p.keyboard.press("Enter");
  assert(await name.evaluate(e => e === document.activeElement));
  for (const [title, mark] of [["", "早"], ["山".repeat(13), "早"], ["白班", "早"], ["早班", "白"],
    ["早班", "a b"], ["早班", "\u200b"], ["早班", "123"], ["\u200b", "早"]]) {
    await name.fill(title);
    await label.fill(mark);
    await save();
    assert.match(await feedback(), /名称|短标识/);
  }
  await name.fill(" 早班 ");
  await label.fill("👩‍💻早");
  await p.getByLabel("紫色").check();
  await addTime("18:00");
  await addTime("07:05");
  assert.deepEqual(await times.evaluateAll(rows => rows.map(r => r.value)), ["07:05", "18:00"]);
  await times.first().fill("07:06");
  await addTime("07:06");
  await save();
  assert.match(await $(".time-area .error").innerText(), /重复/);
  await shot("duplicate");
  await times.last().evaluate(e => { e.value = "24:00"; });
  await save();
  assert.match(await $(".time-area .error").innerText(), /有效时间/);
  assert.equal((await calls()).length, 0);
  await $(".time-row button").last().click();
  await inject("delay");
  await save();
  assert.match(await status(), /正在保存/);
  assert(await name.isDisabled());
  await $("form").evaluate(e => e.requestSubmit());
  assert.deepEqual(await calls(), [{ datasetId: "demo", baseRevision: 7, intent: {
    type: "createShift", id: "custom-1", name: "早班", label: "👩‍💻早", color: "purple",
    times: [{ at: "07:06" }, { at: "18:00" }] } }]);
  await p.evaluate(() => demo.finish());
  assert.match(await status(), /已保存/);
  await p.evaluate(() => demo.mount());
  await shot("list");
  await edit("custom-1");
  await name.fill("培训");
  await label.fill("训");
  await $(".time-row button").first().click();
  await $(".time-row button").first().click();
  await save();
  assert.match(await $(".shift-row").last().innerText(), /已排班，不提醒/);
  await edit("custom-1");
  await click("删除班次");
  await click("保留");
  await click("删除班次");
  await click("确认删除");
  assert.deepEqual((await calls()).at(-1), { datasetId: "demo", baseRevision: 9, intent: { type: "deleteShift", id: "custom-1" } });
  assert.equal(await $(".shift-row").count(), 3);
  console.log("PASS TC-01/02 defaults, rest, validation, pending, exact payloads, remount, empty, delete");

  await reset("history");
  await edit("c1");
  await name.fill("晨班");
  await label.fill("晨");
  await times.last().fill("19:00");
  assert.match(await $(".impact").innerText(), /2 天.*2026-12-18/);
  await shot("editor");
  await save();
  assert.deepEqual(await p.evaluate(() => ["2026-12-17", "2026-12-18", "2026-12-19"].map(date => {
    const s = demo.view().resolve(date);
    return [s.name, s.version, s.times[1].at];
  })), [["早班", 1, "18:30"], ["晨班", 2, "19:00"], ["晨班", 2, "19:00"]]);
  await edit("c1");
  await click("删除班次");
  assert.equal((await calls()).length, 1);
  assert.match(await feedback(), /2 天.*2026-12-18/);
  await p.setViewportSize({ width: 360, height: 600 });
  await shot("in-use-360");
  await click("查看最近日期");
  assert.equal(await p.evaluate(() => demo.destination), "2026-12-18");
  await p.evaluate(() => { demo.assign("2026-12-18"); demo.assign("2026-12-19"); demo.refresh(demo.view()); });
  await click("删除班次");
  assert.match(await $(".deletion").innerText(), /归档.*1 天/);
  await shot("archive-360");
  await click("确认删除");
  assert.match(await status(), /已归档/);
  await $("summary").click();
  await $(".shift-history button").waitFor();
  await shot("history-360");
  await $(".shift-history button").click();
  assert.equal(await p.evaluate(() => demo.destination), "2026-12-17");
  assert.equal(await p.evaluate(() => demo.view().resolve(demo.destination).name), "早班");
  assert.equal(await $(".shift-row").count(), 3);
  await click("新增");
  await name.fill("晨班");
  await label.fill("晨");
  await save();
  assert.notEqual((await calls()).at(-1).intent.id, "c1");
  for (const problem of [{ code: "IN_USE", referenceCount: 4, nearestDate: "2026-12-21" }, { code: "IN_USE" }]) {
    await edit("custom-1");
    await click("删除班次");
    await inject(problem);
    await click("确认删除");
    if (problem.referenceCount) {
      assert.match(await feedback(), /4 天.*2026-12-21/);
      await click("查看最近日期");
      assert.equal(await p.evaluate(() => demo.destination), problem.nearestDate);
    } else {
      assert.match(await feedback(), /信息不完整/);
      assert.equal(await btn("查看最近日期").count(), 0);
    }
    await click("取消");
  }
  console.log("PASS TC-03/04 history, active reference guard, archive, new ID, IN_USE and malformed response");

  await reset();
  await edit("day");
  await name.fill("白早班");
  await inject("WRITE_FAILED");
  await save();
  assert.match(await feedback(), /保存失败.*草稿已保留/);
  assert.equal(await name.inputValue(), "白早班");
  assert.equal(await p.evaluate(() => demo.view().shifts[0].name), "白班");
  await shot("failed-360");
  await inject("CONFLICT");
  await save();
  assert.match(await feedback(), /他处修改/);
  await shot("conflict-360");
  assert.equal(await p.evaluate(() => demo.reads), 2);
  assert(await btn("保存班次").isDisabled());
  await click("已核对，继续编辑");
  assert.equal(await name.inputValue(), "白早班");
  await save();
  assert.deepEqual((await calls()).map(c => c.baseRevision), [7, 7, 8]);
  assert.equal(await $(".row-text strong").first().innerText(), "白早班");
  await edit("day");
  await name.fill("日班");
  await inject("lost");
  await save();
  assert.match(await feedback(), /结果未明/);
  assert(await btn("保存班次").isDisabled());
  await shot("unknown-360");
  await p.evaluate(() => {
    demo.unstable = true;
    demo.refresh(demo.view());
    document.querySelector("form").requestSubmit();
  });
  await click("重新检查");
  assert(await name.isDisabled());
  await p.evaluate(() => { demo.unstable = false; });
  await click("重新检查");
  assert.equal(await name.inputValue(), "日班");
  assert(await name.isEnabled());
  assert.equal((await calls()).length, 4);
  await click("取消");
  assert.equal(await $(".row-text strong").first().innerText(), "日班");
  for (const fault of ["wrongView", "disconnect"]) {
    await edit("rest");
    await inject(fault);
    await save();
    assert(await name.isDisabled());
    await click("重新检查");
    await click("取消");
  }
  await edit("day");
  await inject("delay");
  await save();
  await p.evaluate(() => {
    demo.assign("2026-12-18", "day");
    demo.refresh(demo.view());
    demo.finish();
  });
  assert(await btn("保存班次").isDisabled());
  await click("重新检查");
  assert.match(await $(".impact").innerText(), /1 天/);
  await click("取消");
  await p.emulateMedia({ forcedColors: "active" });
  await edit("late");
  await p.keyboard.press("Tab");
  await p.keyboard.press("Tab");
  await p.keyboard.press("ArrowRight");
  assert(await p.getByLabel("灰色").isChecked());
  await shot("keyboard-360");
  await p.emulateMedia({ forcedColors: "none" });
  console.log("PASS TC-32 keyboard, forced colors, 360/400 px, failure, conflict, uncertain and stale replies");

  await reset("history");
  await edit("c1");
  await p.evaluate(() => {
    demo.now = Date.parse("2026-12-19T00:00:00+08:00");
    demo.refresh(demo.view());
  });
  assert.match(await $(".impact").innerText(), /1 天.*2026-12-19/);
  await click("删除班次");
  assert.match(await feedback(), /1 天.*2026-12-19/);
  assert.equal((await calls()).length, 0);
  console.log("PASS Beijing midnight while editing refreshes active references");

  await reset("minutes");
  await click("新增");
  await name.fill("组合班");
  await label.fill("组");
  await addTime("08:15");
  await addTime("08:00");
  await save();
  const result = await p.evaluate(() => {
    const date = "2026-12-18";
    demo.now += 20;
    demo.assign(date, "custom-1");
    const direct = demo.view().schedules[0].minutes;
    demo.assign(date);
    demo.now++;
    demo.assign(date, "custom-1");
    return { direct, reassigned: demo.view().schedules[0].minutes };
  });
  const start = Date.parse("2026-12-18T07:00:00+08:00");
  const changed = Date.parse("2026-12-18T08:01:00.020+08:00");
  assert.deepEqual(result.direct, [{ at: "08:00", eligibleFrom: start }, { at: "08:15", eligibleFrom: changed }]);
  assert.deepEqual(result.reassigned, [{ at: "08:00", eligibleFrom: changed + 1 }, { at: "08:15", eligibleFrom: changed + 1 }]);
  const date = "2026-12-18";
  const inspect = minutes => computeReminders({ datasetId: "demo", revision: 12, today: date, days: [{ date, minutes }],
    settings: { zone: "Asia/Shanghai", checkinEnabled: true, checkinMode: "system", popupSound: true,
      missingEnabled: true, missingAt: "20:00", checkinFrom: start, missingFrom: start } }, [], changed + 1);
  const direct = inspect(result.direct);
  const reassigned = inspect(result.reassigned);
  assert.deepEqual(direct.due.map(c => c.minute), ["08:00"]);
  assert.deepEqual(reassigned.due, []);
  assert.deepEqual(reassigned.excluded, [{ key: "checkin/2026-12-18/08:00", reason: "NOT_EFFECTIVE" }]);
  assert.equal(direct.nextCheckinAt, Date.parse("2026-12-18T08:15:00+08:00"));
  assert.equal(reassigned.nextCheckinAt, direct.nextCheckinAt);
  console.log("PASS R4 direct vs clear/reassign", JSON.stringify({ direct, reassigned, minutes: result }));
  assert.deepEqual(errors, []);
  console.log("PASS no unexpected requests or page errors", evidence);
} catch (e) {
  console.error(errors, await $("body").innerText());
  throw e;
} finally {
  await browser.close();
}
