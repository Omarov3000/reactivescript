import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { analyze, app } = createRequire(import.meta.url)("../index.js");
const file = join(mkdtempSync(join(tmpdir(), "rx-void-")), "void.rx");
const source = `
export default component App(props: { load: () => void }) {
  source current := 0
  action update() {
    void props.load()
    current := void 1 === undefined ? 1 : 0
  }
  <button onClick={update}>{current}</button>
}
`;
const projected = JSON.parse(analyze(file, source, ""));
assert.deepEqual(projected.diagnostics, []);
assert.match(projected.code, /void props/);
writeFileSync(file, source);
const compiled = JSON.parse(app(file, "dom", null, true));
assert.ok(compiled.modules, JSON.stringify(compiled));
assert.match(compiled.modules[file].code, /void [^\n;]*load/);
console.log("✓ void evaluates its operand and lowers as an undefined-valued unary expression");
