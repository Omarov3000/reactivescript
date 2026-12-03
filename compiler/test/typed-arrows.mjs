import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { analyze, app } = createRequire(import.meta.url)("../index.js");
const file = join(mkdtempSync(join(tmpdir(), "rx-typed-arrows-")), "typed.rx");
const source = `
export default component App() {
  values = ["one", "two"].map((item: string): number => item.length)
  make = { run: (next: (id: string) => void) => next("one") }
  <button onClick={(event: MouseEvent) => { event.preventDefault() }}>{values[0]}</button>
}
`;
const projected = JSON.parse(analyze(file, source, ""));
assert.deepEqual(projected.diagnostics, []);
assert.match(projected.code, /\(item: string\): number =>/);
assert.match(projected.code, /\(next: \(id: string\) => void\) =>/);
assert.match(projected.code, /\(event: MouseEvent\) =>/);
writeFileSync(file, source);
const compiled = JSON.parse(app(file, "dom", null, true));
assert.ok(compiled.modules, JSON.stringify(compiled));
assert.doesNotMatch(compiled.modules[file].code, /MouseEvent|item: string/);
console.log("✓ typed arrows preserve types in the projection and erase them at runtime");
