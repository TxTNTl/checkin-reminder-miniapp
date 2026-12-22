import { mountSettings } from "./index.js";

// In-memory adapter. Only the fixture owns the fictional committed state.
const initial = {
  datasetId: "demo", revision: 7, warning: null, recent: [], missed: false,
  settings: {
    checkinEnabled: true, missingEnabled: true, checkinMode: "system", popupSound: true,
    zone: "Asia/Shanghai", missingAt: "20:00", checkinFrom: 1797548400000, missingFrom: 1797548400000,
  },
};
const f = window.fixture = {
  view: initial, permission: "granted", response: "APPLIED", readCode: "READY",
  testResult: "accepted", edits: [], previews: [], checks: 0, reads: 0, exits: 0, hold: false,
};
const ports = {
  async read() {
    f.reads++;
    return { code: f.readCode, view: structuredClone(f.view) };
  },
  async edit(message) {
    f.edits.push(structuredClone(message));
    if (f.hold) await new Promise(resolve => { f.resume = resolve; });
    const code = f.response;
    if (code === "disconnect") throw new Error("simulated disconnect");
    if (code === "CONFLICT") {
      f.view.revision += 3;
      f.view.settings.missingEnabled = false;
    }
    if (code !== "APPLIED" && code !== "UNCHANGED") return { code };
    if (code === "APPLIED") {
      Object.assign(f.view.settings, message.patch);
      f.view.revision++;
    }
    const view = structuredClone(f.view);
    if (f.stale) view.revision = 6;
    if (f.delayReply) await new Promise(resolve => { f.release = resolve; });
    return { code, view, revision: view.revision, datasetId: view.datasetId, mayStillReceive: !!f.started };
  },
  async preview(request) {
    f.previews.push(request);
    return f.testResult;
  },
  async permission() {
    f.checks++;
    return f.permission;
  },
  back() { f.exits++; },
};
let dispose;
f.mount = () => {
  dispose?.();
  dispose = mountSettings(document.querySelector("main"), ports);
};
f.mount();
