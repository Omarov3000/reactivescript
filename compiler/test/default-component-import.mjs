import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { analyze, app } = createRequire(import.meta.url)("../index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-default-component-"));
const library = join(dir, "label.rx");
const main = join(dir, "main.rx");
writeFileSync(library, `export default component Label(props: { text: string }) { <span>{props.text}</span> }`);
const source = `
import Label from "./label.rx"
export default component App() {
  <Label text="from the default component" />
}
`;
writeFileSync(main, source);
const result = JSON.parse(app(main, "dom", null, true));
assert.ok(result.modules, JSON.stringify(result));
assert.match(result.modules[library].code, /"?default"?:/);
const projection = JSON.parse(analyze(main, source, ""));
assert.deepEqual(projection.diagnostics, []);
assert.match(projection.code, /import \{ .* as Label \}/);
console.log("✓ RX modules can apply another RX module's default component");
