import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { app, analyze } = createRequire(import.meta.url)("../index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-constructors-"));
writeFileSync(join(dir, "class.mjs"), "export class Box { constructor(value) { this.value = value; } }");
function compile(name, source) {
  const file = join(dir, name + ".rx");
  writeFileSync(file, source);
  return { file, result: JSON.parse(app(file, "dom", null, true)) };
}
const allowed = `
import { Box } from "./class.mjs"
export default component App() {
  action read() { log(new Date(0).getTime(), new Box(4).value) }
  effect () { log(new Date(1)) }
  <button onClick={() => log(new Date(2).getTime(), new window.CustomEvent("read"))}>Read</button>
}
`;
const { file, result } = compile("allowed", allowed);
assert.ok(result.modules, JSON.stringify(result));
const code = result.modules[file].code;
for (const value of [0, 1, 2]) assert.ok(code.includes(`new Date(${value})`));
assert.ok(code.includes("new V$Box(4)"));
assert.match(code, /new \(window\?\.CustomEvent\)\("read"\)|new window\.CustomEvent\("read"\)/);
const projected = JSON.parse(analyze(file, allowed, ""));
assert.deepEqual(projected.diagnostics, []);
assert.match(projected.code, /new Date\(0\)/);

const refused = compile("refused", `
export default component App() {
  time = new Date(0)
  effect (new Date(1)) { log($0) }
  <span>{time}</span>
}
`).result;
assert.deepEqual(refused.diagnostics.map(d => d.code), ["CONSTRUCTOR_SCOPE", "CONSTRUCTOR_SCOPE"]);
for (const diagnostic of refused.diagnostics) assert.match(diagnostic.msg, /plain function.*import/);
console.log("✓ constructors use the same body scope as host globals");
