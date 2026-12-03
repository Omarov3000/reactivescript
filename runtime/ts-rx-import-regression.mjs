import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { analyze } = require("../compiler/index.js");
const ts = require("typescript");
const root = mkdtempSync(join(tmpdir(), "rx-ts-named-import-"));
const rx = join(root, "row.rx");
const tsx = rx + ".tsx";
const facade = join(root, "row.entry.d.ts");
const caller = join(root, "caller.ts");
const ambient = join(root, "ambient.d.ts");
const projected = JSON.parse(analyze(rx, "export component Row(props: { label: string }) { <span>{props.label}</span> }", ""));
assert.deepEqual(projected.diagnostics, []);
writeFileSync(ambient, 'declare module "*.rx" { const entry: unknown; export default entry; }');
writeFileSync(caller, `
export async function render(app: object) {
  const { Row } = await import("./row.rx");
  Row(app)({ label: "ready" });
  Row(app)({ label: 1 });
}
`);

const options = {
  allowImportingTsExtensions: true,
  jsx: ts.JsxEmit.Preserve,
  lib: ["lib.es5.d.ts", "lib.es2015.promise.d.ts"],
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  noEmit: true,
  skipLibCheck: true,
  strict: true,
};
function diagnostics(host) {
  const program = ts.createProgram([caller, ambient], options, host);
  return program.getSemanticDiagnostics(program.getSourceFile(caller)).map(({ code }) => code);
}
assert.deepEqual(diagnostics(), [2339], "the wildcard has only the default export");
const host = ts.createCompilerHost(options);
const files = new Map([
  [tsx, projected.code],
  [facade, `
    import type { Row as Component } from "./row.rx.tsx";
    export declare const Row: (app: object) => typeof Component;
  `],
]);
const { fileExists, getSourceFile } = host;
host.fileExists = name => files.has(name) || fileExists(name);
host.getSourceFile = (name, version, ...rest) => files.has(name)
  ? ts.createSourceFile(name, files.get(name), version, true, name === tsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  : getSourceFile(name, version, ...rest);
host.resolveModuleNames = (names, containingFile) => names.map(name => {
  if (containingFile === caller && name === "./row.rx") {
    return { resolvedFileName: facade, extension: ts.Extension.Dts };
  }
  return ts.resolveModuleName(name, containingFile, options, host).resolvedModule;
});
assert.deepEqual(diagnostics(host), [2322], "the named entry resolves with the Vite wrapper and checks the component props");
console.log("✓ TypeScript can resolve a named .rx entry with its projected props and Vite wrapper shape");
