import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { app, analyze } = createRequire(import.meta.url)("../index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-view-props-"));
const failures = [];
function check(name, run) {
  try { run(); }
  catch (error) { failures.push(`${name}: ${error.message.slice(0, 250)}`); }
}
function compile(name, source) {
  const file = join(dir, name + ".rx");
  writeFileSync(file, source);
  const compiled = JSON.parse(app(file, "dom", null, true));
  assert.ok(compiled.modules, JSON.stringify(compiled));
  return { file, code: compiled.modules[file].code };
}

check("absent and spread children", () => {
  const { code } = compile("children", `
component Child(props: { children?: View }) { {props.children ?? "fallback"} }
export default component App() {
  <Child />
  <Child {...{ children: "spread" }} />
}
`);
  assert.ok(!code.includes("children: []"), "an empty application must not override its children prop");
  assert.match(code, /"?children"?: "spread"/);
});
check("dynamic ARIA boolean", () => {
  const { code } = compile("aria", `
export default component App() {
  source expanded := false
  <button aria-expanded={expanded}>Toggle</button>
}
`);
  assert.ok(code.includes("__rt.aria("), "dynamic ARIA must retain explicit string true and false");
});
check("type-only named imports", () => {
  writeFileSync(join(dir, "lib.ts"), 'export type Label = string; export const initial = "Open";');
  const source = `
import { initial, type Label as Text } from "./lib.ts"
export default component App() {
  label: Text = initial
  <p>{label}</p>
}
`;
  const { file, code } = compile("type-import", source);
  assert.match(code, /initial/);
  assert.doesNotMatch(code, /\b(Label|Text)\b/);
  const projection = JSON.parse(analyze(file, source, ""));
  assert.deepEqual(projection.diagnostics, []);
  assert.match(projection.code, /type Label as Text/);
});
assert.deepEqual(failures, []);
console.log("✓ optional children, boolean ARIA and type-only imports follow their declared shapes");
