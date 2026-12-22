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

test("MV3 package contains only the local page and a module worker, with no permissions", async () => {
  const manifest = JSON.parse(await read("edge/manifest.json"));
  assert.deepEqual(Object.keys(manifest).sort(), [
    "action", "background", "content_security_policy", "manifest_version", "name", "version",
  ]);
  assert.equal(manifest.manifest_version, 3);
  assert.match(manifest.version, /^\d+(?:\.\d+){0,3}$/);
  assert.deepEqual(manifest.background, { service_worker: "worker.js", type: "module" });
  assert.deepEqual(manifest.action, { default_popup: "index.html" });
  assert.match(manifest.content_security_policy.extension_pages, /connect-src 'none'/);
  assert.deepEqual((await readdir(new URL("edge/", dist))).sort(),
    ["index.html", "manifest.json", "page.css", "page.js", "worker.js"]);
});

test("page resources resolve locally and worker has no executable statements", async () => {
  const html = await read("edge/index.html");
  const css = await read("edge/page.css");
  assert.deepEqual([...html.matchAll(/(?:href|src)="([^"]+)"/g)].map(m => m[1]), ["page.css", "page.js"]);
  assert.match(html, /id="status"/);
  assert.doesNotMatch(css, /@import|url\(/i);
  for (const file of ["page.js", "worker.js"]) {
    const source = await read("edge/" + file);
    const js = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022);
    assert.equal(js.parseDiagnostics.length, 0);
    assert.doesNotMatch(source, /https?:|\b(?:import|fetch|XMLHttpRequest|WebSocket|setInterval|setTimeout|chrome|browser)\b/);
    if (file === "worker.js") {
      assert.equal(js.statements.length, 1);
      assert.equal(js.statements[0]?.getText(js), "export {};");
    }
  }
});
