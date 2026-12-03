import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { analyze, app } = createRequire(import.meta.url)("../index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-foreign-namespace-"));
const file = join(dir, "main.rx");
writeFileSync(join(dir, "widgets.mjs"), "export const Trigger = ({ label }) => label;");
writeFileSync(join(dir, "widgets.d.mts"), "export const Trigger: (props: { label: string }) => string;");
const source = `
import * as Widgets from "./widgets.mjs"
export default component App() {
  <Widgets.Trigger label="Open" />
}
`;
const projection = JSON.parse(analyze(file, source, ""));
assert.deepEqual(projection.diagnostics, []);
assert.match(projection.code, /import \* as Widgets/);
assert.match(projection.code, /<Widgets\.Trigger/);
writeFileSync(file, source);
const compiled = JSON.parse(app(file, "dom", null, true));
assert.ok(compiled.modules, JSON.stringify(compiled));
assert.match(compiled.modules[file].code, /import \* as w\$Widgets/);
console.log("✓ foreign namespace imports apply component members as markup");
