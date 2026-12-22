import assert from "node:assert/strict";

// Only imported by the disposable test worker. Never included in the runtime build.
export const inject = `
const commit = LocalStore.prototype.commit;
self.changes = [];
LocalStore.prototype.commit = async function(base, derive) {
  const f = self.fault;
  if (f && base.records) {
    const next = derive(structuredClone(base), self.now).records;
    const row = next?.find(r => r.key === f.key);
    if (f.mode === "write" && row && !f.rejected &&
      (f.stage === "sound" ? row.popup?.sound === "played" : row.popup?.renderedAt !== undefined)) {
      f.rejected = true;
      return {code:"WRITE_FAILED"};
    }
    if (f.gate && !f.held && next?.find(r => r.key === f.gate)?.popup?.sound === "played") {
      f.held = true;
      await new Promise(resolve => self.release = resolve);
    }
  }
  const result = await commit.call(this, base, derive);
  if (result.snapshot) self.changes.push([result.snapshot.revision,
    result.snapshot.records.slice(-3).map(r => [r.key,r.popup?.sound])]);
  return result;
};
const runtime = {
  id: chrome.runtime.id, getURL: chrome.runtime.getURL, getContexts: chrome.runtime.getContexts,
  sendMessage: chrome.runtime.sendMessage, onInstalled: chrome.runtime.onInstalled, onStartup: chrome.runtime.onStartup,
  onMessage: {addListener(fn) {
    chrome.runtime.onMessage.addListener((msg,sender,reply) => {
      const f = self.fault;
      if (f?.held && msg.type === "editRoster") f.queued = true;
      if (!f || f.key !== msg.key || f.stage !== msg.type) return fn(msg,sender,reply);
      f.hit = true;
      if (f.mode === "drop") {reply({code:"UNKNOWN"}); return false;}
      return fn(msg,sender,value => {
        f.response = value.code;
        if (f.mode === "delay") self.late = () => {reply(value); f.released = true;};
        else reply(f.mode === "lost" ? {code:"UNKNOWN"} : value);
      });
    });
  }}
};
`;

export async function matrix({ sw, ctx, get, page, read, until, datasetId, at }) {
  const cases = [];
  for (const index of [0, 1]) for (const stage of ["rendered", "sound"])
    for (const mode of ["drop", "write", "lost"]) cases.push({ index, stage, mode });
  for (const mode of ["write", "delay"]) cases.push({ index: 0, stage: "sound", mode, gate: true });

  const settings = await get(page, { type: "editSettings", datasetId, baseRevision: (await read()).revision,
    patch: { missingEnabled: false } });
  assert.equal(settings.code, "APPLIED");
  for (const [n, item] of cases.entries()) {
    const { index, stage, mode, gate } = item;
    const time = t => at(t) + (n + 1) * 86400000;
    const date = new Date(time("12:00")).toISOString().slice(0, 10);
    const minutes = ["08:00", "08:03", "08:06"];
    const keys = minutes.map(t => "checkin/" + date + "/" + t);
    const run = t => sw.evaluate(async now => { self.now = now; await controller.wake(); }, time(t));
    const edit = async intent => get(page, { type: "editRoster", datasetId, baseRevision: (await read()).revision, intent });
    const definition = times => ({ type: "replaceShift", name: "晚班", label: "晚", color: "orange",
      id: "late", times: times.map(at => ({ at })) });
    await run("07:00");
    if (gate) assert.equal((await edit(definition(["08:00", "08:03", "09:00"]))).code, "APPLIED");
    assert.equal((await edit({ type: "assignDate", date, shiftId: "late" })).code, "APPLIED");
    await sw.evaluate(f => { self.fault = f; }, { stage, mode, key: keys[index], gate: gate ? keys[1] : null });
    await run(minutes[0]);
    let popup;
    await until(async () => {
      popup = ctx.pages().find(p => p.url().includes("?dataset="));
      return !!popup && await popup.locator("strong").count() === 1;
    });
    const status = () => popup.locator("[role=status]").textContent();
    const plays = () => popup.evaluate(() => self.plays);
    const records = async () => (await read()).records.filter(r => keys.includes(r.key));
    const settled = async i => {
      const rows = await records();
      return rows.find(r => r.key === keys[i])?.popup?.sound === "played"
        && (await popup.locator("strong").allTextContents()).join() === minutes.slice(0, i + 1).join();
    };
    if (index) await until(() => settled(0));
    if (index === 0 && mode !== "delay") await until(async () => (await status()).includes("未知"));
    if (mode === "delay") await until(() => sw.evaluate(() => !!self.late));
    await run(minutes[1]);
    if (gate) {
      await until(() => sw.evaluate(() => self.fault.held));
      const third = edit(definition([...minutes, "09:00"]));
      let reads = 0;
      try {
        await until(() => sw.evaluate(() => self.fault.queued));
        await assert.rejects(until(async () => { reads++; return settled(1); }, 250), /未等到明确结果/);
        assert.ok(reads > 0);
        assert.equal((await records())[1].popup.sound, "attempted");
        assert.deepEqual(await popup.locator("strong").allTextContents(), minutes.slice(0, 2));
        assert.equal(await plays(), 2);
      } finally { await sw.evaluate(() => self.release()); }
      assert.equal((await third).code, "CONFLICT");
      assert.equal((await edit(definition([...minutes, "09:00"]))).code, "APPLIED");
      console.log("QA-06", mode, "blocked reads", reads);
    }
    if (index === 1) await until(async () => (await status()).includes("未知"));
    else await until(() => settled(1));
    const fault = await sw.evaluate(() => self.fault);
    assert.equal(fault.hit, true);
    if (mode !== "drop") assert.equal(fault.response, mode === "write" ? "WRITE_FAILED" : "APPLIED");
    await run(minutes[2]);
    await until(() => settled(2));
    const all = await records();
    assert.deepEqual(all.map(r => r.key), keys);
    assert.equal(new Set(all.map(r => r.popup.windowId)).size, 1);
    assert.equal(new Set(all.map(r => r.popup.sessionId)).size, 1);
    assert.equal(all[index].popup.sound, stage === "rendered" && mode !== "lost" ? "waiting"
      : stage === "sound" && ["lost", "delay"].includes(mode) ? "played" : "attempted");
    if (mode === "delay") {
      await until(async () => (await status()).includes("未知"));
      await sw.evaluate(() => self.late());
      await until(() => sw.evaluate(() => self.fault.released));
      assert.deepEqual(await records(), all);
    }
    assert.deepEqual(await popup.locator("strong").allTextContents(), minutes);
    assert.equal(await plays(), stage === "rendered" ? 2 : 3);
    assert.equal(await sw.evaluate(() => self.alarm.scheduledTime), time("09:00"));
    await popup.locator("button").click();
    await until(async () => popup.isClosed() && (await records()).every(r => r.popup.dismissal === "confirmed"));
    await sw.evaluate(() => { self.fault = null; });
  }
  console.log("PASS 12 receipt faults + 2 controlled interleavings");
}
