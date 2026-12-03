import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const { app, analyze } = createRequire(import.meta.url)("../index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-constructors-"));
writeFileSync(join(dir, "class.mjs"), "export class Box { constructor(value) { this.value = value; } }");
function compile(name, source, module = null, spa = true) {
  const file = join(dir, name + ".rx");
  writeFileSync(file, source);
  return { file, result: JSON.parse(app(file, "dom", module, spa)) };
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
assert.match(code, /new window\.CustomEvent\("read"\)/);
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

writeFileSync(join(dir, "dom.mjs"), `
export const template = () => () => ({});
export const getNextElement = make => make();
export const createComponent = (component, props) => component(props);
`);
const memberConstructors = [
  ["window", `action dispatch() { document.dispatchEvent(new window.CustomEvent("theme-change")) }`],
  ["observer", `effect () {
    let node = document.body
    let host = node.ownerDocument.defaultView
    if (host?.ResizeObserver) { let observer = new host.ResizeObserver(() => undefined) }
  }`],
];
const constructorImports = [];
for (const [name, body] of memberConstructors) {
  for (const spa of [true, false]) {
    const label = `${name}-${spa ? "client" : "hydration"}`;
    const { file, result } = compile(label, `export default component App() {
      ${body}
      <span>Ready</span>
    }`, "./dom.mjs", spa);
    assert.ok(result.modules, JSON.stringify(result));
    const code = result.modules[file].code;
    const output = join(dir, label + ".mjs");
    writeFileSync(output, code);
    const imported = await import(pathToFileURL(output));
    assert.equal(typeof imported.default, "function");
    constructorImports.push({ name, output, code });
  }
}
for (const { name, output, code } of constructorImports) {
  assert.doesNotMatch(code, /\bnew\s*\(?[\w$]+(?:\.[\w$]+)*\?\./, output);
  assert.match(code, name === "window"
    ? /new window\.CustomEvent\(/
    : /new v\$host\.ResizeObserver\(/);
}
console.log("✓ constructor callees use plain members on both DOM targets");

const absent = compile("absent", `export default component App() {
  action report() {
    let base = undefined
    try { new (base?.Nested?.Constructor)() } catch (error) { log(error) }
  }
  <span>Ready</span>
}`, "./dom.mjs");
assert.ok(absent.result.modules, JSON.stringify(absent.result));
const absentCode = absent.result.modules[absent.file].code;
assert.match(absentCode, /new v\$base\.Nested\.Constructor\(/);
const absentOutput = join(dir, "absent.mjs");
writeFileSync(absentOutput, absentCode);
const { default: mount } = await import(pathToFileURL(absentOutput));
const actions = [];
const errors = [];
mount({ B: { log: error => errors.push(error) }, action: body => actions.push(body) })();
assert.equal(actions.length, 1);
actions[0]().next();
assert.equal(errors.length, 1);
assert.ok(errors[0] instanceof TypeError, String(errors[0]));
console.log("✓ an absent constructor base reports TypeError through the action's catch");
