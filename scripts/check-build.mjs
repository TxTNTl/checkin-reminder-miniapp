import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const dist = new URL("../dist/", import.meta.url);
const read = path => readFile(new URL(path, dist), "utf8");

test("core emits portable JS and declarations only, with no fixtures or platform imports", async () => {
  const modules = [
    "contracts/index", "contracts/messages", "contracts/model", "contracts/reminders",
    "index", "calendar/date/index", "calendar/roster/index", "reminders/index",
    "transfer/index", "transfer/json",
  ];
  const files = modules.flatMap(name => [name + ".js", name + ".d.ts"]);
  const entries = await readdir(new URL("core/", dist), { recursive: true, withFileTypes: true });
  const actual = entries.filter(entry => !entry.isDirectory()).map(entry =>
    relative(fileURLToPath(new URL("core/", dist)), join(entry.parentPath, entry.name)).split(sep).join("/"));
  assert.deepEqual(actual.sort(), files.sort());
  for (const file of files) {
    const source = await read("core/" + file);
    assert.doesNotMatch(source, /\b(?:any|Window|Document|chrome|browser|NodeJS|process|document|window|fetch|require)\b/);
    assert.doesNotMatch(source, /Date\.now\(|new Date\(\s*\)|\bimport\s*\(/);
    for (const { fileName } of ts.preProcessFile(source).importedFiles) {
      assert.match(fileName, /^\.\.?\//);
      const target = posix.join(posix.dirname(file), fileName);
      assert.ok(files.includes(target));
      if (file.startsWith("calendar/roster/") || file.startsWith("reminders/")) {
        assert.match(target, /^(?:contracts|calendar\/date)\//);
      }
      if (file.startsWith("calendar/date/")) assert.match(target, /^contracts\//);
      if (file.startsWith("transfer/")) assert.match(target, /^(?:contracts|calendar\/date|transfer)\//);
    }
  }
  const core = await import(new URL("core/index.js", dist));
  for (const name of ["beijingDay", "editRoster", "projectPlan", "computeReminders", "recheck"]) {
    assert.equal(typeof core[name], "function", name);
  }
  const transfer = await import(new URL("core/transfer/index.js", dist));
  for (const name of ["encodeTransfer", "decodeTransfer", "previewImport", "matchesPreviewBase"]) {
    assert.equal(typeof transfer[name], "function", name);
  }
});

test("v0.3.0 has one module worker, an action popup and only two permissions", async () => {
  const manifest = JSON.parse(await read("edge/manifest.json"));
  assert.deepEqual(Object.keys(manifest).sort(), [
    "action", "background", "content_security_policy", "icons", "manifest_version", "name", "permissions", "version",
  ]);
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, "0.3.0");
  assert.deepEqual(manifest.permissions, ["alarms", "notifications"]);
  assert.deepEqual(manifest.background, { service_worker: "apps/edge/entry/worker.js", type: "module" });
  assert.deepEqual(manifest.action, { default_popup: "index.html" });
  assert.deepEqual(manifest.icons, { 64: "apps/edge/worker/clock.png" });
  assert.deepEqual(manifest.content_security_policy, {
    extension_pages: "default-src 'self'; object-src 'none'; connect-src 'none'",
  });
});

test("only runtime modules and local resources ship, with all imports present", async () => {
  const base = new URL("edge/", dist);
  const files = new Set(["manifest.json", "index.html", "page.css", "apps/edge/worker/clock.png",
    "apps/edge/worker/alert.html", "apps/edge/worker/alert.css", "apps/edge/views/calendar/hills.svg",
    ...["calendar", "settings", "shifts"].map(v => "apps/edge/views/" + v + "/style.css")]);
  for (const [dir, names] of Object.entries({
    "apps/edge/entry": "page worker",
    "apps/edge/store": "fields index ledger snapshot",
    "apps/edge/views/calendar": "controller dom index",
    "apps/edge/views/settings": "index session",
    "apps/edge/views/shifts": "index session",
    "apps/edge/worker": "alarm alert controller delivery edge index protocol queue receipts",
    "packages/core": "index calendar/date/index calendar/roster/index reminders/index",
    "packages/core/contracts": "index messages model reminders",
  })) {
    for (const name of names.split(" ")) files.add(dir + "/" + name + ".js");
  }
  const entries = await readdir(base, { recursive: true, withFileTypes: true });
  const actual = entries.filter(e => !e.isDirectory()).map(e =>
    relative(fileURLToPath(base), join(e.parentPath, e.name)).split(sep).join("/"));
  assert.deepEqual(actual.sort(), [...files].sort());
  for (const path of files) {
    if (path.endsWith(".png")) continue;
    const source = await read("edge/" + path);
    const local = name => assert.ok(files.has(posix.join(posix.dirname(path), name)), path + ": " + name);
    if (path.endsWith(".html")) {
      for (const m of source.matchAll(/(?:href|src)="([^"]+)"/g)) local(m[1]);
      assert.ok(source.includes('type="module"'));
    }
    if (path.endsWith(".css")) {
      assert.doesNotMatch(source, /@import|url\((?!"hills\.svg"\))/i);
      for (const m of source.matchAll(/url\("([^"]+)"\)/g)) local(m[1]);
    }
    if (!path.endsWith(".js")) continue;
    const js = ts.createSourceFile(path, source, ts.ScriptTarget.ES2022);
    assert.equal(js.parseDiagnostics.length, 0);
    assert.doesNotMatch(source, /\b(?:fetch|XMLHttpRequest|WebSocket|setInterval|importScripts)\b|\bimport\s*\(/);
    for (const { fileName } of ts.preProcessFile(source).importedFiles) local(fileName);
  }
  assert.match(await read("edge/apps/edge/entry/worker.js"), /import "\.\.\/worker\/index\.js"/);
  assert.match(await read("edge/apps/edge/worker/index.js"), /connect\(chrome\)/);
});
