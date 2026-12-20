import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const dist = new URL("../dist/", import.meta.url);
const read = path => readFile(new URL(path, dist), "utf8");

test("core emits only portable declarations, without fixtures or ambient platform types", async () => {
  const files = ["index.d.ts", "messages.d.ts", "model.d.ts", "reminders.d.ts"];
  assert.deepEqual((await readdir(new URL("core/", dist))).sort(), files);
  for (const file of files) {
    const declaration = await read("core/" + file);
    assert.doesNotMatch(declaration, /\b(?:any|Window|Document|chrome|browser|NodeJS)\b/);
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
