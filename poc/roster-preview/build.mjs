// Bundle only the entry's static local imports. file:// pages cannot rely on
// cross-file ES module loading. Keep compiler output in memory until success.
import ts from "typescript";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const read = path => readFileSync(resolve(here, path), "utf8");
const host = { ...ts.sys, onUnRecoverableConfigFileDiagnostic(d) { throw Error(String(d.messageText)); } };
const config = ts.getParsedCommandLineOfConfigFile(join(here, "tsconfig.json"), {}, host);
const out = config.options.outDir;
const program = ts.createProgram(config.fileNames, config.options);
const modules = [];
const key = file => JSON.stringify(relative(out, file).split(sep).join("/"));
const result = program.emit(undefined, (file, source) => {
  if (!file.endsWith(".js")) return;
  const code = source.replace(/require\("([^"]+)"\)/g, (_, path) => {
    if (!path.startsWith(".")) throw Error("Non-local dependency: " + path);
    return 'load(' + key(resolve(dirname(file), path)) + ')';
  });
  modules.push(key(file) + ': (exports) => {\n' + code + '\n}');
});
const errors = [...config.errors, ...ts.getPreEmitDiagnostics(program), ...result.diagnostics];
if (errors.length || result.emitSkipped) {
  console.error(ts.formatDiagnostics(errors, { ...ts.sys, getCanonicalFileName: s => s }));
  process.exit(1);
}
const js = `(() => {
  const modules = {${modules.join(",\n")}};
  const cache = new Map();
  function load(id) {
    if (!cache.has(id)) {
      cache.set(id, {});
      modules[id](cache.get(id));
    }
    return cache.get(id);
  }
  load("poc/roster-preview/main.js");
})();`;
const css = ["calendar", "shifts"].map(name => read("../../apps/edge/views/" + name + "/style.css")).join("\n");
const html = read("index.html").replace("/*styles*/", () => css)
  .replace("/*entry*/", () => js.replaceAll("</script", "<\\/script"));
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "index.html"), html);
console.log(join(out, "index.html"));
