import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import ts from "typescript";

const config = ts.getParsedCommandLineOfConfigFile("tsconfig.json", {}, {
  ...ts.sys,
  onUnRecoverableConfigFileDiagnostic: error => assert.fail(error.messageText),
});
assert.deepEqual(config.errors, []);
const fixture = resolve("packages/core/contracts/tests/invalid.ts");
const source = readFileSync(fixture, "utf8");

function diagnostics(input) {
  const host = ts.createCompilerHost(config.options);
  const read = host.readFile;
  host.readFile = name => resolve(name) === fixture ? input : read(name);
  const program = ts.createProgram(config.fileNames, config.options, host);
  return ts.getPreEmitDiagnostics(program).map(error => ({
    file: error.file && resolve(error.file.fileName),
    line: error.file && error.file.getLineAndCharacterOfPosition(error.start).line + 1,
    code: error.code,
    text: ts.flattenDiagnosticMessageText(error.messageText, " "),
    token: error.file?.text.slice(error.start, error.start + error.length),
  }));
}

test("positive fixtures and expected-error directives compile under the root configuration", () => {
  assert.deepEqual(diagnostics(source), []);
});

// Recompile without directives. Require exactly one expected code per annotated
// line and no diagnostics elsewhere, including in the imported positive fixtures.
const actual = diagnostics(source.replaceAll("@ts-expect-error", "check-diagnostic"));
const lines = source.split(/\r?\n/);
const expected = [];
for (const [index, line] of lines.entries()) {
  const match = line.match(/@ts-expect-error TS(\d+) (\w+)/);
  if (match) expected.push({ line: index + 2, code: Number(match[1]), field: match[2] });
}

test("all negative fixtures are exercised", () => {
  assert.ok(expected.length >= 17);
  assert.equal(actual.length, expected.length);
});

for (const { line, code, field } of expected) {
  test(`invalid.ts:${line} rejects ${field} (TS${code})`, () => {
    const matches = actual.filter(error => error.file === fixture && error.line === line);
    assert.equal(matches.length, 1);
    const [error] = matches;
    assert.equal(error.code, code, error.text);
    assert.ok(error.text.includes(field) || error.token === field, error.text);
  });
}
