import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { analyze, app } = createRequire(import.meta.url)("../index.js");
const file = join(mkdtempSync(join(tmpdir(), "rx-error-constructors-")), "errors.rx");
const source = `
export default component App() {
  source problem: unknown := null
  action reject() { problem := new Error("Read-only SQL required") }
  effect () {
    new EvalError()
    new RangeError()
    new ReferenceError()
    new SyntaxError()
    new URIError()
    new AggregateError([])
    new SuppressedError(null, null)
  }
  <button onClick={reject}>{problem}</button>
  <button onClick={() => { new TypeError() }}>Validate</button>
}
`;
const projection = JSON.parse(analyze(file, source, ""));
assert.deepEqual(projection.diagnostics, []);
writeFileSync(file, source);
const compiled = JSON.parse(app(file, "dom", null, true));
assert.ok(compiled.modules, JSON.stringify(compiled));
assert.match(compiled.modules[file].code, /new Error\("Read-only SQL required"\)/);
assert.match(compiled.modules[file].code, /new TypeError\(/);

const reactive = `
export default component App() {
  ctor = Error
  issue = new TypeError()
  <p>{ctor}</p>
  <p>{issue}</p>
}
`;
const refused = JSON.parse(analyze(file, reactive, ""));
assert.deepEqual(refused.diagnostics.map(({ code }) => code), ["UNBOUND", "CONSTRUCTOR_SCOPE"]);
assert.match(refused.diagnostics[0].message, /effect, action, or event-handler body/);
console.log("✓ ECMAScript error constructors bind only in imperative bodies");
