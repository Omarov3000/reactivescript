import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { analyze, app } = createRequire(import.meta.url)("../index.js");
const file = join(mkdtempSync(join(tmpdir(), "rx-markup-props-")), "app.rx");
const source = `
component Screens(props: { missing: View }) { {props.missing} }
export default component App() {
  source label := "Missing"
  <Screens missing={<p>{label}</p>} />
}
`;
writeFileSync(file, source);
const compiled = JSON.parse(app(file, "dom", null, true));
assert.ok(compiled.modules, JSON.stringify(compiled));
assert.match(compiled.modules[file].code, /const __view\$0 =/);
assert.match(compiled.modules[file].code, /missing: __view\$0/);
const projected = JSON.parse(analyze(file, source, ""));
assert.deepEqual(projected.diagnostics, []);
assert.match(projected.code, /missing=\{<p>/);
console.log("✓ markup supplied as a prop belongs to its caller");
