import assert from "node:assert/strict";
import { cp, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const { chromium } = await import(process.env.PLAYWRIGHT_PATH || "playwright");
const dir = await mkdtemp(join(tmpdir(), "edge17-entries-"));
const ext = join(dir, "extension");
await cp(new URL("../../../../dist/joint/", import.meta.url), ext, { recursive: true });
await writeFile(join(ext, "manifest.json"), JSON.stringify({
  name: "T17 toolbar fixture", version: "0.0.1", manifest_version: 3,
  permissions: ["alarms", "notifications"], action: { default_popup: "index.html" },
  background: { service_worker: "entry.js", type: "module" },
  content_security_policy: { extension_pages: "default-src 'self'; connect-src 'none'; object-src 'none'" },
}));
await writeFile(join(ext, "entry.js"), `
import { connect } from "./apps/edge/worker/edge.js";
import { LocalStore } from "./apps/edge/store/index.js";
self.now = Date.parse("2031-06-01T07:00+08:00");
self.db = new LocalStore(() => self.now);
self.reports = [];
self.calls = [];
chrome.runtime.onMessage.addListener((m, sender) => {
  if (m.report) reports.push({ ...m.report, hasTab: !!sender.tab, hasId: !!sender.documentId });
});
self.controller = connect({
  runtime: chrome.runtime, windows: chrome.windows, tabs: chrome.tabs, alarms: chrome.alarms,
  notifications: { onClicked: chrome.notifications.onClicked, getPermissionLevel: async () => "granted",
    create: async id => { calls.push(id); return id; } }
}, () => self.now);
`);
await writeFile(join(ext, "other.html"), "<title>Other</title>");
await writeFile(join(ext, "index.html"), '<!doctype html><title>Entry</title><script type="module" src="page.js"></script><main></main>');
// The toolbar is an action popup, not a Playwright tab. Report the actual responses
// from its own document. No test-only handler can edit or initialize storage.
await writeFile(join(ext, "page.js"), `
import { CalendarController } from "./apps/edge/views/calendar/controller.js";
const send = m => chrome.runtime.sendMessage(m);
const read = () => send({ op: "view" });
const params = new URLSearchParams(location.search);
if (self !== top) {
  const { datasetId, baseRevision } = parent.attempt;
  const readCode = (await read()).code;
  const writeCode = (await send({ type: "editSettings", datasetId, baseRevision, patch: { popupSound: false } })).code;
  parent.childResult({ readCode, writeCode });
} else if (!location.search && chrome.extension.getViews({ type: "popup" }).includes(window)) {
  const first = await read();
  await new Promise(resolve => setTimeout(resolve, 450));
  const later = await read();
  const report = { first: first.code, later: later.code, revision: later.view?.revision, asOf: later.view?.asOf };
  const v = later.view;
  if (v?.revision === 2) {
    const saved = await send({ type: "editRoster", datasetId: v.datasetId, baseRevision: 2,
      intent: { type: "cycleDate", date: "2031-06-01" } });
    const settings = await send({ type: "editSettings", datasetId: v.datasetId, baseRevision: 3,
      patch: { popupSound: true } });
    report.writes = [saved.code, settings.code, saved.view?.asOf, settings.view?.asOf];
    window.attempt = { datasetId: v.datasetId, baseRevision: 4 };
    report.child = await new Promise(resolve => {
      window.childResult = resolve;
      const frame = document.createElement("iframe");
      frame.src = "index.html";
      document.body.append(frame);
    });
    report.ambiguous = (await read()).code;
  }
  report.shift = v?.schedules[0]?.shiftId;
  report.sound = v?.settings.popupSound;
  await send({ report });
  window.close();
} else if (params.has("kind")) {
  const first = await read();
  if (first.code === "READY") {
    const calendar = new CalendarController(document.querySelector("main"), {
      readStable: async () => (await read()).view,
      submit: () => { throw Error("Unexpected edit"); }, openShifts() {}
    }, () => first.view.asOf);
    await calendar.mount();
    calendar.locate(params.get("kind"), params.get("date"));
    document.title = "Located";
  }
}
`);

async function until(check) {
  const end = Date.now() + 8000;
  do {
    if (await check() === true) return;
    await delay(30);
  } while (Date.now() < end);
  throw Error("entry check timed out: " + check);
}

async function profile(n) {
  const ctx = await chromium.launchPersistentContext(join(dir, "profile-" + n), {
    channel: "msedge", headless: true, offline: true,
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext, "--disable-background-networking", "--mute-audio"],
  });
  const errors = [];
  ctx.on("page", p => p.on("pageerror", e => errors.push(e.message)));
  ctx.on("request", r => { if (/^https?:/.test(r.url())) errors.push("network"); });
  try {
    const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker", { timeout: 8000 });
    const base = sw.url().replace("entry.js", "");
    const snapshot = () => sw.evaluate(async () => (await db.read()).snapshot);
    await until(async () => (await snapshot())?.revision === 0);
    const tab = await ctx.newPage();
    const home = base + "index.html";
    await tab.goto(home);
    const send = (m = { op: "view" }) => tab.evaluate(msg => chrome.runtime.sendMessage(msg), m);
    const first = await send();
    assert.equal(first.code, "READY");
    const { datasetId, asOf } = first.view;
    assert.equal(asOf, Date.parse("2031-06-01T07:00+08:00"));
    const edit = (baseRevision, intent) => send({ type: "editRoster", datasetId, baseRevision, intent });
    assert.equal((await edit(0, { type: "cycleDate", date: "2031-06-01" })).code, "APPLIED");
    const settings = { type: "editSettings", datasetId, baseRevision: 1, patch: { popupSound: false } };
    assert.equal((await send(settings)).code, "APPLIED");
    const same = await send({ ...settings, baseRevision: 2 });
    assert.equal(same.code, "UNCHANGED");
    assert.equal(same.view.asOf, asOf);
    async function toolbar(i) {
      await sw.evaluate(() => chrome.action.openPopup());
      await until(() => sw.evaluate(async i => reports.length === i &&
        !(await chrome.runtime.getContexts({ contextTypes: ["POPUP"] })).length, i));
      const r = await sw.evaluate(() => reports.at(-1));
      assert.equal(r.hasTab, false);
      assert.deepEqual([r.first, r.later, r.asOf], ["READY", "READY", asOf]);
      return r;
    }
    const one = await toolbar(1);
    assert.deepEqual([one.revision, one.shift, one.sound], [2, "day", false]);
    assert.deepEqual(one.writes, ["APPLIED", "APPLIED", asOf, asOf]);
    assert.deepEqual(one.child, { readCode: "UNTRUSTED", writeCode: "UNTRUSTED" });
    assert.equal(one.ambiguous, "UNTRUSTED");
    await tab.close();
    const two = await toolbar(2);
    assert.deepEqual([two.revision, two.shift, two.sound], [4, "late", true]);
    const reopened = await ctx.newPage();
    await reopened.goto(home);
    const request = (m = { op: "view" }) => reopened.evaluate(msg => chrome.runtime.sendMessage(msg), m);
    const v = (await request()).view;
    assert.deepEqual([v.datasetId, v.revision, v.schedules[0].shiftId, v.settings.popupSound], [datasetId, 4, "late", true]);
    console.log("Edge", ctx.browser().version(), "profile", n, "toolbar", one, "reopen", two);
    const before = await snapshot();
    const attempt = { ...settings, baseRevision: 4 };
    const sub = await reopened.evaluate(async data => {
      window.attempt = data;
      return new Promise(resolve => {
        window.childResult = resolve;
        const frame = document.createElement("iframe");
        frame.src = "index.html";
        document.body.append(frame);
      });
    }, attempt);
    assert.deepEqual(sub, one.child);
    const legacy = "?date=2031-06-02";
    await reopened.goto(home + legacy);
    assert.equal((await request()).code, "READY");
    for (const path of ["other.html", "index.html?date=2031-02-29", "index.html?kind=missing",
      ...["&kind=other", "&kind=checkin&kind=missing", "&kind=missing#x", "&kind=", "&extra=1",
        "&kind=checkin&date=2031-06-02"].map(tail => "index.html" + legacy + tail)]) {
      await reopened.goto(base + path);
      assert.equal((await request()).code, "UNTRUSTED", path);
      assert.equal((await request(attempt)).code, "UNTRUSTED", path);
      assert.equal((await request({ ...attempt, sender: { id: "self", url: home } })).code, "UNTRUSTED");
    }
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual(await sw.evaluate(() => calls), []);
    await reopened.goto(home);
    const advance = t => sw.evaluate(async t => { self.now = Date.parse(t + "+08:00"); await controller.wake(); }, t);
    await advance("2031-06-01T20:00");
    const target = "2031-06-02";
    assert.equal((await request({ type: "editRoster", datasetId, baseRevision: (await snapshot()).revision,
      intent: { type: "assignDate", date: target, shiftId: "day" } })).code, "APPLIED");
    await advance("2031-06-02T09:30");
    const committed = await snapshot();
    assert.equal(committed.records.find(r => r.kind === "missing").targetDate, target);
    for (const kind of ["missing", "checkin"]) {
      const id = await sw.evaluate(part => calls.find(id => id.endsWith(part)),
        kind === "missing" ? "/missing/2031-06-01" : "/checkin/2031-06-02/09:30");
      assert.ok(id);
      await sw.evaluate(id => Promise.all([controller.clicked(id), controller.clicked(id)]), id);
      const matches = () => ctx.pages().filter(p => p.url() === home + legacy + "&kind=" + kind);
      await until(async () => matches().length === 1 && await matches()[0].title() === "Located");
      assert.equal(await matches()[0].locator(".location-note").count(), kind === "missing" ? 1 : 0);
      if (kind === "missing") assert.match(await matches()[0].locator(".location-note").innerText(), /该日已有排班/);
      assert.deepEqual(await snapshot(), committed);
    }
    assert.equal(ctx.pages().filter(p => p.url().startsWith(home + legacy + "&kind=")).length, 2);
    assert.deepEqual(errors, []);
    console.log("PASS two entries, frames, bad routes, same-day typed navigation, unchanged snapshot");
    return datasetId;
  } finally { await ctx.close(); }
}

assert.notEqual(await profile(1), await profile(2));
