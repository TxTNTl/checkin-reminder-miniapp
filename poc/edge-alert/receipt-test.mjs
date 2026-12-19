// 仅连接本脚本创建的隔离 Edge。故障包装只驻留在测试进程，扩展不带测试入口。
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { setTimeout as pause } from "node:timers/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { mkdir, writeFile } from "node:fs/promises";
import { beijing, minute, makePlan } from "./extension/rules.js";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright");
const dir = fileURLToPath(new URL("./extension", import.meta.url));
const headed = process.argv.includes("--headed");
const before = process.argv.includes("--before");
const screenSize = process.argv.find(a => a.startsWith("--screen="))?.split("=")[1];
const name = screenSize ?? (headed ? "mac" : "headless");
const out = "evidence/022/" + (before ? "before-" : "") + name;
// 每次从独立空目录复跑，拒绝覆盖历史证据。
await mkdir("evidence/022", { recursive: true });
await mkdir(out);
const c = await chromium.launchPersistentContext("", {
  channel: "msedge", headless: !headed, viewport: null, offline: true,
  args: ["--no-first-run", "--disable-sync", "--mute-audio", "--disable-background-networking",
    "--disable-extensions-except=" + dir, "--load-extension=" + dir,
    ...(!headed ? ["--screen-info={" + (screenSize ?? "1366x768") + "}"] : [])]
});
c.setDefaultTimeout(6500);
const log = { edge: c.browser().version(), name, cases: [], controls: [], closures: [], changes: [], checks: [], errors: [] };
c.on("request", r => { if (/^https?:/.test(r.url())) log.errors.push("network"); });
c.on("page", p => p.on("pageerror", e => log.errors.push(e.message)));
const next = async action => {
  const [p] = await Promise.all([c.waitForEvent("page"), action()]);
  await p.waitForLoadState();
  return p;
};
const shot = (p, id) => p.screenshot({ path: out + "/" + id + ".png", scale: "css" });
let current = { id: "setup" };
let page, read, sw;
const view = p => p.evaluate(async () => ({
  session: new URLSearchParams(location.search).get("session"),
  windowId: (await chrome.windows.getCurrent()).id,
  instants: [...document.querySelectorAll("time")].map(t => t.dateTime),
  state: document.body.dataset.state, times: [...document.querySelectorAll("time")].map(t => t.textContent),
  notice: document.querySelector("#notice").textContent, enabled: !document.querySelector("#ack").disabled,
  plays: window.probe.plays, hit: window.probe.hit, read: window.probe.read,
  reachable: document.querySelector("#ack").getBoundingClientRect().bottom <= innerHeight
}));
// Playwright 在本环境可能将异步谓词的 Promise 本身当成真值。
// 在 Node 端逐次等待真实读数，只有显式 true 才放行，超时包含最后一次差值。
async function until(label, sample, accept, timeout = 6500) {
  const check = { id: current.id, label, reads: 0, passed: false };
  log.checks.push(check);
  let timer, last;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(label + " 超时 " + JSON.stringify({ expected: current.expected, last }))), timeout);
  });
  try {
    for (;;) {
      last = await Promise.race([sample(), deadline]);
      check.reads++;
      if (await Promise.race([accept(last), deadline]) === true) {
        check.passed = true;
        return last;
      }
      await Promise.race([pause(20), deadline]);
    }
  } finally {
    clearTimeout(timer);
  }
}

const clickAndClose = async p => {
  await Promise.all([p.waitForEvent("close"), p.evaluate(() => document.querySelector("#ack").click())]);
};
try {
  sw = c.serviceWorkers()[0] ?? await c.waitForEvent("serviceworker");
  page = await c.newPage();
  await page.exposeFunction("recordChange", entry => log.changes.push({ id: current.id, ...entry }));
  await page.addInitScript(() => {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.t33) return;
      const run = changes.t33.newValue;
      window.recordChange({ at: Date.now(), run: run?.id, events: run?.events.map(e => ({
        key: e.key, state: e.state, rendered: !!e.rendered, sound: e.sound,
        confirmed: !!e.confirmed, closed: e.closeReason
      })) ?? [] });
    });
  });
  await page.goto(new URL("popup.html", sw.url()).href);
  await page.getByText("暂无计划").waitFor();
  log.version = await page.evaluate(() => chrome.runtime.getManifest().version);
  assert.equal(log.version, before ? "0.2.1" : "0.2.2");
  log.area = await page.evaluate(() => [screen.availWidth, screen.availHeight]);
  console.log(log.version, log.name, log.area);
  const send = async (source, fields = {}) => {
    const res = await page.evaluate(m => chrome.runtime.sendMessage(m), { source, ...fields });
    assert.ok(res.data, res.error);
    return res.data;
  };
  read = () => page.evaluate(async () => ({
    ...await chrome.storage.local.get(["t33", "preferences"]),
    alarms: (await chrome.alarms.getAll()).map(a => a.scheduledTime),
    notifications: await chrome.notifications.getAll()
  }));
  await sw.evaluate(() => {
    const storage = chrome.storage.local;
    const set = storage.set.bind(storage);
    // 按正常 add 消息进入现有写队列。仅在隔离 Worker 首次保存新计划时，
    // 将该占位键替换为回溯点。后续认领、保存、回执均由同一个队列处理。
    chrome.runtime.onMessage.addListener((msg, sender) => {
      if (msg.source === "confirm") {
        self.fault.submissions.push({ session: msg.session, windowId: sender.tab.windowId, keys: msg.keys });
      }
      const gate = self.gate;
      if (gate && msg.source === "add" && msg.value === gate.third) gate.queued = true;
    });
    storage.set = async values => {
      const f = self.fault;
      const events = values.t33?.events;
      const slot = events?.find(e => e.state === "pending" && f?.slots[e.key]);
      if (slot) {
        const plan = f.slots[slot.key];
        if (events.some(e => e.key === plan.key)) throw Error("回溯键重复 " + plan.key);
        Object.assign(slot, plan);
        events.sort((a,b) => a.due - b.due);
      }
      const gate = self.gate;
      if (gate && !gate.held && events?.some(e => e.key === gate.second && e.sound === "played")) {
        gate.held = true;
        gate.snapshot = events.map(e => e.key);
        await new Promise(resolve => { gate.release = resolve; });
      }
      const e = values.t33?.events.find(e => e.key === f?.key);
      if (e && f.kind === "write" && !f.reject &&
          ((f.stage === "rendered" && e.rendered) || (f.stage === "confirm" && e.confirmed) ||
           (f.stage === "sound" && ["played","blocked"].includes(e.sound)))) {
        f.reject = [e.key, e.state, !!e.rendered, e.sound, !!e.confirmed];
        throw new Error("injected " + f.stage);
      }
      return set(values);
    };
  });
  await c.addInitScript(() => {
    if (!location.search.startsWith("?session=")) return;
    const trace = window.probe = { plays: 0, read: 0 };
    const storage = chrome.storage.local;
    const get = storage.get.bind(storage);
    const cfg = get("probe").then(x => x.probe);
    storage.get = async key => {
      if (trace.hit && key === "t33") {
        trace.read++;
        const f = await cfg;
        if (f.stage === "confirm") await storage.set({ review: f.label });
        if ((await cfg).readFail) throw new Error("injected read");
      }
      return get(key);
    };
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = async function () {
      trace.plays++;
      if ((await cfg).blocked) throw new DOMException("blocked", "NotAllowedError");
      return play.call(this);
    };
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async msg => {
      const f = await cfg;
      if (trace.hit || msg.source !== f.stage ||
          !(msg.keys?.includes(f.key) || msg.key === f.key)) return send(msg);
      trace.hit = { stage: msg.source, key: f.key, result: msg.result,
        submitted: msg.keys, times: [...document.querySelectorAll("time")].map(t => t.textContent) };
      if (f.kind === "drop") throw new Error("injected drop");
      if (f.kind === "hold") await new Promise(resolve => { trace.release = resolve; });
      const res = await send(msg);
      trace.hit.reply = res?.error ?? res?.data;
      if (f.kind === "delay") {
        await new Promise(resolve => { trace.release = resolve; });
        trace.released = true;
      }
      if (f.kind === "lost") throw new Error("injected lost");
      return res;
    };
  });
  let plans, values, fault;
  const add = async i => {
    current.target = plans[i].key;
    current.expected = i ? visible(i).map(expectedPoint) : { key: current.target, state: "pending" };
    const data = await send("add", { kind: "checkin", value: values[i] });
    assert.ok(data.run.events.some(e => e.key === plans[i].key), "Worker 未保存 " + plans[i].key);
  };
  const reset = async (id, f) => {
    await send("clear");
    const base = Math.floor(Date.now() / minute) * minute;
    plans = [30, -6, -5, -4, -3].map(n =>
      makePlan("checkin", beijing(base + n * minute).slice(0,16), base - 8 * minute));
    if (beijing(base).slice(0,10) !== beijing(plans[1].due).slice(0,10)) throw Error("请避开北京午夜后前六分钟");
    // 未来闹钟原样添加，四个回溯点使用各自唯一、合法的未来占位分钟。
    values = [30, 11, 12, 13, 14].map(n => beijing(base + n * minute).slice(0,16));
    const slots = Object.fromEntries(plans.slice(1).map((plan,i) => ["checkin-" + values[i+1], plan]));
    f.key = plans[f.point ?? 1].key;
    fault = f;
    current = { id, target: f.key, fault: f, future: plans[0].key, expected: "pending" };
    await sw.evaluate(config => { self.fault = config; self.gate = null; }, { ...f, slots, submissions: [] });
    await page.evaluate(probe => chrome.storage.local.set({ probe }), f);
    await send("configure", { checkinMode: "popup", popupSound: !f.silent });
    await add(0);
    await stable(0);
  };
  const stable = async n => {
    const data = await read();
    assert.deepEqual(data.alarms, [plans[0].due]);
    assert.deepEqual(data.notifications, {});
    const events = data.t33.events;
    assert.deepEqual(events.map(e => e.key), [...plans.slice(1,n+1), plans[0]].map(p => p.key));
    const future = events.find(e => e.key === plans[0].key);
    assert.equal(future.state, "pending");
    assert.ok(!future.closed && !future.confirmed && !future.claimed);
    return events.slice(0,n);
  };
  const visible = n => n === 4 ? [plans[4]] : plans.slice(1,n+1);
  function expectedPoint(plan, i) {
    const target = plan.key === fault.key;
    const renderedFault = target && fault.stage === "rendered";
    const unreported = renderedFault && ["drop","write"].includes(fault.kind);
    const unknownSound = target && fault.stage === "sound" && ["drop","write"].includes(fault.kind);
    const sound = fault.silent ? "off" : unreported ? "waiting" :
      renderedFault || unknownSound ? "attempted" : fault.blocked ? "blocked" : "played";
    return { key: plan.key, state: i ? "merged" : "created", rendered: !unreported, sound,
      plays: !fault.silent && !renderedFault };
  }

  async function settled(p, n, { enabled = true, timeout } = {}) {
    const list = visible(n);
    const expected = list.map(expectedPoint);
    current.target = list.at(-1).key;
    current.expected = { expected, enabled, next: plans[0].due };
    const { data, ui } = await until("settled " + current.target, async () => ({
      data: await read(), ui: await view(p)
    }), ({ data, ui }) => {
      const events = data.t33?.events ?? [];
      return ui.state === "ready" && ui.enabled === enabled && ui.reachable &&
        !!ui.session && Number.isInteger(ui.windowId) &&
        isDeepStrictEqual(ui.instants, list.map(e => new Date(e.due).toISOString())) &&
        isDeepStrictEqual(ui.times, list.map(e => e.key.slice(-5))) &&
        ui.plays === expected.filter(e => e.plays).length &&
        isDeepStrictEqual(data.alarms, [plans[0].due]) &&
        expected.every(want => {
          const e = events.find(e => e.key === want.key);
          return e && e.windowId === ui.windowId && e.session === ui.session &&
            e.mode === "popup" && e.state === want.state && !e.closed && !e.confirmed &&
            !!e.rendered === want.rendered && e.sound === want.sound;
        });
    }, timeout);
    await stable(n);
    current.ui = ui;
    current.submitted = expected.map(e => e.key);
    return { events: data.t33.events, ui };
  }

  async function verifyClosed(n, native = false) {
    const keys = visible(n).map(e => e.key);
    assert.deepEqual(current.submitted, keys);
    current.expected = { keys, close: native ? "native / unverified" : "confirmed" };
    await until("close " + keys.join(","), read, data => {
      const events = data.t33?.events ?? [];
      return keys.every(key => {
        const e = events.find(e => e.key === key);
        if (!e || e.session !== current.ui.session || e.windowId !== current.ui.windowId) return false;
        return native ? !!e.closed && !e.confirmed && e.closeReason === (e.rendered ? "native" : "unverified") :
          !!e.confirmed && !e.closed && !e.closeReason;
      });
    });
    const all = await stable(n);
    const submitted = all.filter(e => e.session === current.ui.session && e.windowId === current.ui.windowId);
    assert.deepEqual(submitted.map(e => e.key), keys);
    const requests = await sw.evaluate(() => self.fault.submissions);
    const sameWindow = requests.filter(r => r.session === current.ui.session && r.windowId === current.ui.windowId);
    if (native) assert.deepEqual(sameWindow, []);
    else assert.deepEqual(sameWindow.at(-1)?.keys, keys);
    log.closures.push({ id: current.id, keys, requests: sameWindow,
      states: submitted.map(e => e.confirmed ? "confirmed" : e.closeReason) });
    assert.equal(contexts(), 0);
    return submitted;
  }

  async function dismiss(p, n, native = false) {
    const ui = await view(p);
    assert.deepEqual(ui.instants, visible(n).map(e => new Date(e.due).toISOString()));
    assert.equal(ui.session, current.ui.session);
    assert.equal(ui.windowId, current.ui.windowId);
    current.ui = ui;
    if (native) await p.close();
    else await clickAndClose(p);
    return verifyClosed(n, native);
  }
  const times = n => plans.slice(1,n+1).map(e => e.key.slice(-5));
  const matrix = async (point, stage, kind, silent = false, blocked = false) => {
    const id = [point,stage,kind].join("-");
    await reset(id, { point, stage, kind, silent, blocked });
    const p = await next(() => add(1));
    if (point === 2) {
      await settled(p,1);
      assert.deepEqual((await view(p)).times, times(1));
      await add(2);
    }
    await p.waitForFunction(() => window.probe.hit &&
      (document.body.dataset.state === "error" || /回执/.test(document.querySelector("#notice").textContent)));
    const ui = await view(p);
    current.ui = ui;
    const reject = await sw.evaluate(() => self.fault.reject);
    const events = await stable(point);
    const disk = events.map(e => [e.key, e.state, !!e.rendered, e.sound]);
    const row = { id, silent, blocked, ui, reject, disk, next: plans[0].key };
    log.cases.push(row);
    console.log(id, ui.state, ui.times, ui.notice, disk.at(-1), ui.plays);
    await shot(p,id);
    assert.equal(ui.hit.stage,stage);
    assert.equal(ui.hit.key,plans[point].key);
    assert.deepEqual(ui.hit.times, times(point));
    assert.equal(!!reject, kind === "write");
    if (kind === "write") assert.equal(ui.hit.reply, "injected " + stage);
    if (kind === "lost") assert.equal(ui.hit.reply.changed, true);
    if (kind === "drop") assert.equal(ui.hit.reply, undefined);
    const result = blocked ? "blocked" : "played";
    if (stage === "sound") assert.equal(ui.hit.result, result);
    assert.equal(!!events.at(-1).rendered, stage === "sound" || kind === "lost");
    assert.equal(events.at(-1).sound, silent ? "off" : stage === "sound" && kind === "lost" ?
      result : stage === "rendered" && kind !== "lost" ? "waiting" : "attempted");
    assert.equal(ui.plays, silent ? 0 : point - Number(stage === "rendered"));
    if (before) await p.close();
    assert.equal(ui.state,"ready");
    assert.deepEqual(ui.times,times(point));
    assert.match(ui.notice, stage === "rendered" ? /渲染回执/ : /声音回执/);
    assert.ok(ui.enabled && ui.reachable);
    await settled(p,point);
    await Promise.all([send("inspect"), send("inspect")]);
    for (let n = point+1; n <= 3; n++) { await add(n); await settled(p,n); }
    const merged = await stable(3);
    const after = await view(p);
    assert.deepEqual(after.times, times(3));
    assert.equal(after.plays, silent ? 0 : 3 - Number(stage === "rendered"));
    assert.deepEqual(merged.slice(0,point),events);
    assert.ok(merged.every(e => e.windowId === events[0].windowId && e.session === events[0].session && !e.closed && !e.confirmed));
    assert.deepEqual(merged.map(e => e.state), ["created","merged","merged"]);
    row.third = { times: after.times, plays: after.plays };
    const end = await dismiss(p,3,kind === "write");
    row.end = end.map(e => e.confirmed ? "confirmed" : e.closeReason);
    assert.ok(end.every(e => kind === "write" ? e.closed && !e.confirmed : e.confirmed));
    const fresh = await next(() => add(4));
    await settled(fresh,4);
    assert.equal((await stable(4))[3].state, "created");
    assert.deepEqual((await view(fresh)).times, times(4).slice(-1));
    await dismiss(fresh,4);
    assert.deepEqual((await stable(4)).slice(0,3),end);
  };
  if (before) {
    const failures = [];
    for (const args of [[2,"sound","write"],[1,"rendered","write",true],[2,"sound","drop",false,true]]) {
      try { await matrix(...args); } catch (e) {
        if (e.actual !== "error" || e.expected !== "ready") throw e;
        failures.push(e.message);
      }
    }
    assert.deepEqual(failures, []);
  } else if (!screenSize) {
    for (const point of [1,2]) for (const stage of ["rendered","sound"]) {
      for (const kind of ["drop","write","lost"]) {
        await matrix(point,stage,kind,point === 1 && stage === "rendered" && kind === "write",
          point === 2 && stage === "sound" && kind === "drop");
      }
    }
  }
  if (!before && !screenSize) {
    for (const kind of ["drop","write","lost","readFail","hold","lostReadFail"]) {
      const lost = kind.startsWith("lost");
      await reset("confirm-" + kind, { stage: "confirm", label: kind, kind: lost ? "lost" : kind === "readFail" ? "drop" : kind,
        readFail: /readfail/i.test(kind) });
      const p = await next(() => add(1));
      await settled(p,1);
      await p.evaluate(() => document.querySelector("#ack").click());
      if (kind === "hold") {
        await p.waitForFunction(() => window.probe.release);
        await add(2);
        await settled(p,2,{ enabled: false });
        assert.equal((await view(p)).enabled,false);
        await p.evaluate(() => window.probe.release());
      }
      const n = kind === "hold" ? 2 : 1;
      const row = { id: "confirm-" + kind };
      if (!lost) {
        await p.waitForFunction(() => window.probe.read && !document.querySelector("#ack").disabled);
        row.ui = await view(p);
        assert.deepEqual(row.ui.times,times(n));
        assert.match(row.ui.notice, kind === "readFail" ? /结果未知/ : /核对/);
        assert.equal(row.ui.read,1);
        assert.deepEqual(row.ui.hit.submitted,[plans[1].key]);
        assert.ok((await stable(n)).every(e => !e.confirmed));
        if (kind === "hold") assert.ok(row.ui.hit.reply.stale);
        if (kind === "write") assert.equal(row.ui.hit.reply,"injected confirm");
        await shot(p,row.id);
        await dismiss(p,n);
      } else {
        if (!p.isClosed()) await p.waitForEvent("close");
        await verifyClosed(n);
        row.review = await page.evaluate(async () => (await chrome.storage.local.get("review")).review);
        assert.equal(row.review,kind);
      }
      assert.ok((await stable(n)).every(e => e.confirmed));
      await send("inspect");
      assert.equal(contexts(),0);
      log.cases.push(row);
    }
    for (const stage of ["rendered","sound"]) {
      await reset(stage + "-timeout-then-reply", { stage, kind: "delay" });
      const p = await next(() => add(1));
      await p.waitForFunction(() => window.probe.release);
      await settled(p,1);
      for (const i of [2,3]) { await add(i); await settled(p,i); }
      await p.getByText(/回执未知/).waitFor();
      await p.evaluate(() => window.probe.release());
      await send("inspect");
      await settled(p,3);
      assert.equal(await p.evaluate(() => window.probe.released),true);
      const ui = await view(p);
      assert.deepEqual(ui.times,times(3));
      assert.equal(ui.plays,stage === "sound" ? 3 : 2);
      assert.equal((await stable(3))[0].sound,stage === "sound" ? "played" : "attempted");
      log.cases.push({ id: stage + "-timeout-then-reply", ui });
      await dismiss(p,3);
    }
    await reset("reload-no-retry", { stage: "rendered", kind: "drop" });
    const p = await next(() => add(1));
    await p.getByText(/渲染回执/).waitFor();
    await settled(p,1);
    await p.reload();
    await p.getByText(/渲染回执/).waitFor();
    assert.equal((await view(p)).plays,0);
    assert.equal((await view(p)).hit,undefined);
    await add(2);
    await settled(p,2);
    assert.equal((await view(p)).plays,1);
    assert.equal((await stable(2))[0].sound,"waiting");
    log.cases.push({ id:"reload-no-retry", ui:await view(p) });
    await dismiss(p,2);
    console.log("PASS confirm/read/race, late replies, reload");
  }

  // 两个独立对照均固定第二点已读旧快照、尚未提交 played 的时刻。
  // 只有收到第三点 add 并证明 settled 仍未满足后才放行，不靠调度运气。
  async function interleave(kind) {
    const id = kind === "write" ? "controlled-A" : "controlled-B";
    await reset(id, { stage: "sound", kind });
    const p = await next(() => add(1));
    if (kind === "write") await p.getByText(/声音回执未知/).waitFor();
    else await p.waitForFunction(() => !!window.probe.release);
    const first = await settled(p,1);
    assert.equal(first.ui.hit.stage, "sound");
    assert.equal(first.ui.hit.key, plans[1].key);
    assert.equal(first.ui.hit.result, "played");
    if (kind === "write") assert.equal(first.ui.hit.reply, "injected sound");
    else assert.equal(first.ui.hit.reply.changed,true);
    await sw.evaluate(gate => { self.gate = gate; }, { second: plans[2].key, third: values[3] });
    await add(2);
    const gateState = () => sw.evaluate(() => {
      const { held, queued, snapshot } = self.gate;
      return { held, queued, snapshot };
    });
    await until("第二点保存挂起", gateState, gate => gate.held === true);
    const row = { id, first: first.ui.hit };
    const third = add(3).then(() => null, error => error);
    try {
      row.gate = await until("第三点 add 已到达", gateState, gate => gate.queued === true);
      assert.deepEqual(row.gate.snapshot, [plans[1].key,plans[2].key,plans[0].key]);
      // 负向测试必须见到实际未满足的读数和指定超时，其他错误一律失败。
      await assert.rejects(settled(p,2,{timeout: 250}), error => {
        const check = log.checks.at(-1);
        assert.ok(check.reads > 0 && !check.passed);
        assert.ok(error.message.startsWith(check.label + " 超时"));
        check.expectedTimeout = true;
        row.blockedReads = check.reads;
        return true;
      });
      const second = (await stable(2)).find(e => e.key === plans[2].key);
      assert.equal(second.sound, "attempted");
      row.beforeRelease = { second: second.sound, ui: await view(p) };
      assert.deepEqual(row.beforeRelease.ui.times,times(2));
      assert.equal(row.beforeRelease.ui.plays,2);
    } finally {
      await sw.evaluate(() => self.gate.release());
      const addError = await third;
      if (addError) throw addError;
    }
    const ready = await settled(p,3);
    if (kind === "delay") {
      await p.getByText(/声音回执未知/).waitFor();
      await p.evaluate(() => window.probe.release());
      await p.waitForFunction(() => window.probe.released === true);
    }
    await send("inspect");
    const final = await settled(p,3);
    assert.deepEqual(final.events,ready.events);
    assert.equal(final.ui.plays,3);
    assert.deepEqual(final.ui.times,times(3));
    row.after = final;
    await shot(p,id);
    await dismiss(p,3);
    log.controls.push(row);
    console.log("PASS",id,"blocked reads",row.blockedReads,"then",final.ui.times);
  }
  if (!before && !screenSize) {
    await interleave("write");
    await interleave("delay");
  }

  function contexts() {
    return c.pages().filter(p => p.url().includes("alert.html")).length;
  }
  if (!before) {
    if (screenSize) assert.equal(log.area.join("x"),screenSize);
    const small = log.area[0] <= 800;
    const bounds = p => p.evaluate(async () => {
      const { left,top,width,height } = await chrome.windows.getCurrent();
      return { left,top,width,height };
    });
    const preview = async () => {
      const p = await next(() => page.locator("#preview").click());
      await p.locator("time").waitFor();
      return p;
    };
    for (const first of [false,true]) {
      await reset(first ? "preview-first" : "real-first", { silent: true });
      await page.reload();
      await page.getByText(/已复核/).waitFor();
      const id = first ? "preview-first" : "real-first";
      let demo;
      if (first) {
        const prior = await read();
        demo = await preview();
        assert.deepEqual(await read(), prior);
      }
      const real = await next(() => add(1));
      await settled(real,1);
      const original = await bounds(real);
      const prior = await read();
      const row = { id, original };
      if (!first && small) {
        await page.locator("#preview").click();
        await page.getByText(/屏幕空间不足/).waitFor();
        row.notice = await page.locator("#message").innerText();
        await page.locator("#message").screenshot({ path:out+"/preview-message.png",scale:"css" });
      } else {
        if (!first) demo = await preview();
        if (small) {
          if (!demo.isClosed()) await demo.waitForEvent("close");
          row.preview = "closed";
        } else {
          await demo.waitForFunction(r => screenX >= r.left+r.width || screenX+outerWidth <= r.left ||
            screenY >= r.top+r.height || screenY+outerHeight <= r.top, original);
          row.preview = await bounds(demo);
          await demo.close();
        }
      }
      assert.equal(contexts(),1);
      assert.deepEqual(await read(),prior);
      assert.deepEqual(await bounds(real),original);
      assert.deepEqual((await view(real)).times,times(1));
      row.readable = await real.evaluate(() => ["time","#ack"].every(s => {
        const element = document.querySelector(s);
        const r = element.getBoundingClientRect();
        return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight &&
          document.elementFromPoint(r.x+r.width/2,r.y+r.height/2) === element;
      }));
      assert.equal(row.readable,true);
      await shot(real,id);
      await dismiss(real,1);
      assert.ok((await stable(1))[0].confirmed);
      log.cases.push(row);
      console.log("PASS",row);
    }
  }
  assert.deepEqual(log.errors, []);
  assert.equal(log.cases.length, screenSize ? 2 : 23);
  assert.equal(log.controls.length, screenSize ? 0 : 2);
  // 变化流独立于页面断言。清除会结束一轮，同一轮内已出现的键不得消失。
  const seen = new Map();
  for (const change of log.changes) {
    if (!change.run) continue;
    const prior = seen.get(change.run) ?? [];
    const keys = change.events.map(e => e.key);
    assert.ok(prior.every(key => keys.includes(key)), change.id + " 存储键回退 " + prior + " → " + keys);
    seen.set(change.run,keys);
  }
  for (const control of log.controls) {
    const key = control.after.events.find(e => !control.gate.snapshot.includes(e.key)).key;
    const changes = log.changes.filter(x => x.id === control.id);
    const index = changes.findIndex(x => x.events.some(e => e.key === key));
    assert.ok(index > 0, "缺少第三点存储轨迹");
    assert.equal(changes[index].events.find(e => e.key === key).state, "pending");
    assert.equal(changes[index-1].events.find(e => e.key === control.gate.snapshot[1]).sound, "played");
  }
  console.log("PASS",log.cases.length,"original,",log.controls.length,"controlled");
  log.pass = true;
} catch (error) {
  log.pass = false;
  const failure = log.failure = { ...current, stack: error.stack, assertion: {
    expected: error.expected, actual: error.actual
  } };
  // 即使 DOM 断言先失败，也独立复读存储、闹钟、消息阶段和每个仍可读的提醒页。
  const capture = async fn => {
    try { return await fn(); } catch (e) { return { error: e.stack }; }
  };
  failure.storage = await capture(() => read());
  failure.injection = await capture(() => sw.evaluate(() => ({
    submissions: self.fault?.submissions, reject: self.fault?.reject, held: self.gate?.held, queued: self.gate?.queued
  })));
  failure.pages = [];
  for (const p of c.pages().filter(p => p.url().includes("alert.html"))) {
    failure.pages.push(await capture(() => view(p)));
    await capture(() => shot(p, "failure-" + failure.pages.length));
  }
  console.error("FAIL",current.id,current.target,error.stack);
  throw error;
} finally {
  await writeFile(out + "/results.json", JSON.stringify(log,null,2) + "\n");
  await c.close();
}
