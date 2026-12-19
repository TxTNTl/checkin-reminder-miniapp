// 只在 Playwright 新建的临时配置中注入故障，绝不连接已有浏览器。
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { mkdir, writeFile } from "node:fs/promises";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright");
const dir = fileURLToPath(new URL("./extension", import.meta.url));
const headed = process.argv.includes("--headed");
const before = process.argv.includes("--before");
const path = "previews/" + (before ? "before-020" : "022") + (headed ? "-mac" : "-headless");
await mkdir(path, { recursive: true });
const context = await chromium.launchPersistentContext("", {
  channel: "msedge", headless: !headed, viewport: null, offline: true,
  args: [...(headed ? [] : ["--screen-info={1366x768}"]), "--no-first-run", "--disable-sync", "--mute-audio", "--disable-background-networking",
    "--disable-extensions-except=" + dir, "--load-extension=" + dir]
});
context.setDefaultTimeout(11000);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const shot = async (page, name) => {
  await page.screenshot({ path: path + "/" + name + ".png", scale: "css" });
  return page.evaluate(() => ({
    text: document.body.innerText, disabled: document.querySelector("#ack").disabled,
    content: [innerWidth, innerHeight], size: [document.body.scrollWidth, document.body.scrollHeight]
  }));
};
const next = async action => {
  const [page] = await Promise.all([context.waitForEvent("page"), action()]);
  await page.waitForLoadState();
  return page;
};
const rect = page => page.evaluate(async () => {
  const { left, top, width, height } = await chrome.windows.getCurrent();
  return { left, top, width, height };
});
const dismiss = async (page, key) => {
  const done = page.waitForEvent("close");
  try {
    if (key) await page.keyboard.down(key);
    else await page.locator("#ack").click();
  } catch (error) {
    if (!page.isClosed()) throw error;
  }
  await done;
};
const http = [];
context.on("request", r => {
  if (/^https?:/.test(r.url())) http.push(r.resourceType());
});
try {
  const sw = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const url = new URL("popup.html", sw.url()).href;
  const page = await context.newPage();
  await page.goto(url);
  await page.getByText("暂无计划").waitFor();
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  const version = await page.evaluate(() => chrome.runtime.getManifest().version);
  assert.equal(version, before ? "0.2.0" : "0.2.2");
  console.log("Edge", context.browser()?.version(), version, headed ? "headed" : "headless");
  await page.locator("[value=popup]").check();
  await page.getByText("提醒设置已保存").waitFor();
  const data = () => page.evaluate(async () => ({
    snapshot: await chrome.storage.local.get(null), alarms: await chrome.alarms.getAll(),
    notifications: await chrome.notifications.getAll()
  }));
  const events = async () => (await data()).snapshot.t33.events;
  const inspect = () => page.evaluate(() => chrome.runtime.sendMessage({ source: "inspect" }));
  const preview = () => next(() => page.locator("#preview").click());
  const add = async offset => {
    await page.evaluate(async offset => {
      const { beijing, makePlan } = await import("./rules.js");
      const { t33 = { version: 1, id: "abc123def456", events: [], wakes: [] } } =
        await chrome.storage.local.get("t33");
      const due = beijing(Date.now() - offset * 60000).slice(0, 16);
      t33.events.push(makePlan("checkin", due, Date.now() - 700000));
      t33.events.sort((a,b) => a.due - b.due);
      await chrome.storage.local.set({ t33 });
    }, offset);
    return inspect();
  };
  await sw.evaluate(() => {
    const storage = chrome.storage.local;
    const set = storage.set.bind(storage);
    let failed = false;
    storage.set = async values => {
      if (!failed && values.t33?.events.some(e => e.state === "created")) {
        failed = true;
        throw new Error("DEF-3402 injected write failure");
      }
      return set(values);
    };
  });
  await add(-30); // 真实注册一个未来闹钟，验证预览前后均保留。
  const broken = await next(() => add(8));
  assert.equal((await events())[0].state, "claimed");
  if (!before) {
    const loading = await shot(broken, "waiting");
    assert.match(loading.text, /正在确认/);
    assert.doesNotMatch(loading.text, /该打卡了/);
    await pause(6600);
  }
  await inspect();
  await inspect();
  assert.equal((await events())[0].state, "unknown");
  if (before) await pause(6600);
  const failed = await shot(broken, "write-failure");
  console.log("write failure", failed);
  assert.equal(failed.disabled, before);
  assert.equal(failed.text.includes("该打卡了"), before);
  if (!before) assert.match(failed.text, /关闭窗口/);
  if (!before) {
    await sw.evaluate(() => {
      const storage = chrome.storage.local;
      const save = storage.set.bind(storage);
      let slow = true;
      storage.set = async values => {
        if (slow && values.t33?.events.some(e => e.state === "created")) {
          slow = false;
          await new Promise(resolve => setTimeout(resolve, 2200));
        }
        return save(values);
      };
    });
    await context.addInitScript(() => {
      if (!location.search.startsWith("?session=")) return;
      const send = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = async msg => {
        if (msg.source === "hello") await new Promise(resolve => setTimeout(resolve, 800));
        return send(msg);
      };
    });
  }
  const real = await next(() => add(6));
  await real.locator("time").waitFor();
  await pause(400);
  console.log("single", await shot(real, "single"));
  assert.equal((await events())[0].sound, undefined);
  const state = await data();
  assert.equal(state.alarms.length, 1);
  assert.deepEqual(state.notifications, {});
  if (!before) {
    assert.equal(state.snapshot.t33.events[1].state, "created");
    assert.equal(state.snapshot.t33.events[1].sound, "played");
    await pause(3300); // 越过原初始化超时，正常页面仍在
    assert.ok(await real.locator("time").isVisible());
  }
  const initial = await rect(real);
  const demo = await preview();
  await demo.locator("time").waitFor();
  await pause(400);
  const position = await rect(demo);
  console.log("business / preview", initial, position);
  await shot(demo, "preview");
  await shot(real, "alongside");
  const area = await demo.evaluate(() => [screen.availLeft, screen.availTop, screen.availWidth, screen.availHeight]);
  await writeFile(path + "/positions.json", JSON.stringify({ version, area, business: initial, preview: position }, null, 2) + "\n");
  assert.deepEqual(await rect(real), initial);
  if (before) assert.deepEqual(position, initial);
  else assert.notDeepEqual([position.left, position.top], [initial.left, initial.top]);
  await dismiss(demo, "Escape");
  assert.deepEqual(await data(), state);
  assert.ok(!real.isClosed());
  if (before) {
    console.log("Reproduced DEF-3402 and DEF-3403");
  } else {
    assert.ok(position.left >= area[0] && position.top >= area[1]);
    assert.ok(position.left + position.width <= area[0] + area[2]);
    assert.ok(position.top + position.height <= area[1] + area[3]);
    if (area[2] >= 1300) assert.ok(Math.abs(position.left - initial.left) >= initial.width);
    await dismiss(broken);
    assert.deepEqual(await data(), state);
    await add(4);
    await real.locator("time").nth(1).waitFor();
    console.log("multiple", await shot(real, "multiple"));
    const history = real.url();
    await dismiss(real, "Enter");
    assert.ok((await events()).slice(1, 3).every(e => e.confirmed));
    const old = await context.newPage();
    await old.goto(history);
    await old.getByRole("button", { name: "关闭窗口" }).waitFor();
    await dismiss(old, "Escape");
    const inactive = await data();
    const invalid = await context.newPage();
    await invalid.goto(new URL("alert.html", url).href);
    await invalid.getByRole("button", { name: "关闭窗口" }).waitFor();
    await dismiss(invalid);
    assert.deepEqual(await data(), inactive);

    const firstPreview = await preview();
    await firstPreview.locator("time").waitFor();
    const beforePosition = await rect(firstPreview);
    const second = await next(() => add(3));
    await second.locator("time").waitFor();
    await pause(500);
    const realRect = await rect(second);
    const moved = await rect(firstPreview);
    console.log("preview first", beforePosition, "then", moved, "business", realRect);
    assert.notDeepEqual([realRect.left, realRect.top], [moved.left, moved.top]);
    const stable = await data();
    await dismiss(firstPreview);
    assert.deepEqual(await data(), stable);
    const mismatch = await context.newPage();
    await mismatch.goto(second.url());
    await mismatch.getByRole("button", { name: "关闭窗口" }).waitFor();
    await dismiss(mismatch);
    assert.deepEqual(await data(), stable);
    await dismiss(second);
    assert.ok((await events())[3].confirmed);

    // 让一个真实创建的提醒页读取失败，在其仍打开时验证下一点另开新窗。
    await context.addInitScript(() => {
      if (!location.search.startsWith("?session=")) return;
      const storage = chrome.storage.local;
      const get = storage.get.bind(storage);
      storage.get = async key => {
        const data = await get(key);
        if (key === "t33" && data.t33.events.length === 6) throw new Error("read failure");
        return data;
      };
    });
    const failedRead = await next(() => add(2));
    await failedRead.getByRole("button", { name: "关闭窗口" }).waitFor();
    assert.equal(await failedRead.locator("time").count(), 0);
    const last = await next(() => add(1));
    await last.locator("time").waitFor();
    await pause(400);
    const end = await events();
    assert.equal(end[4].rendered, undefined);
    assert.equal(end[5].state, "created");
    assert.equal(end[0].state, "unknown");
    await dismiss(failedRead);
    assert.equal(await last.locator("time").count(), 1);
    await dismiss(last);
    assert.ok((await events())[5].confirmed);
    const unchanged = await data();
    const disconnected = await context.newPage();
    await disconnected.addInitScript(() => {
      chrome.runtime.sendMessage = async () => { throw new Error("channel closed"); };
    });
    await disconnected.goto(history);
    await disconnected.getByRole("button", { name: "关闭窗口" }).waitFor();
    await dismiss(disconnected);
    assert.deepEqual(await data(), unchanged);
    console.log("PASS delayed write / failure / next point / merge / history / preview isolation / read error");
  }
  assert.deepEqual(http, []);
} finally {
  await context.close();
}
