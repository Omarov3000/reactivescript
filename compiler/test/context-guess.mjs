import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const compiler = process.env.RX_COMPILER_PATH ?? "../index.js";
const { app, createSession } = require(compiler);
const dir = mkdtempSync(join(tmpdir(), "rx-context-guess-"));
const write = (filename, source) => writeFileSync(join(dir, filename), source);
const context = "export context current: number";
const provider = `
export default component App() {
  source state := 0
  provide current = state
  <Child />
}
`;
const child = statement => `
export component Child() {
  value = use current
  action change() { ${statement} }
  <button onClick={change}>{value}</button>
}
`;

const opts = ["dom", null, true];
for (const [label, statement, expected] of [
  ["guess through provision", "guess use current := 1", "PARSE"],
  ["guess context by name", "guess current := 1", "WRITE_TO_NON_SOURCE"],
  ["write through provision", "use current := 1", "WRITE_TO_NON_SOURCE"],
  ["legacy source context", "use current := 1", "SOURCE_CONTEXT"],
  ["read-only control", "return", "compiled"],
]) {
  const declaration = label === "legacy source context" ? "export context current: source number" : context;
  write("context.rx", declaration);
  write("child.rx", `import { current } from "./context.rx"\n${child(statement)}`);
  write("split.rx", `import { current } from "./context.rx"\nimport { Child } from "./child.rx"\n${provider}`);
  write("local.rx", `${declaration}\n${child(statement)}\n${provider}`);
  for (const filename of ["local.rx", "split.rx"]) {
    const entry = join(dir, filename);
    const results = [app(entry, ...opts), createSession(entry, ...opts).build()].map(json => JSON.parse(json));
    const summary = results.map(result => result.modules ? "compiled" : result.diagnostics?.map(d => d.code).join(",") ?? result.error);
    for (const [i, result] of results.entries()) {
      if (expected === "compiled") assert.ok(result.modules, summary[i]);
      else assert.ok(result.diagnostics?.some(d => d.code === expected), summary[i]);
    }
    console.log(`${label} (${filename}): one-shot ${summary[0]}, session ${summary[1]}`);
  }
}
console.log("✓ RG-7c refuses writes and guesses through local and imported context provisions");
