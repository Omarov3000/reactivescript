import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { app, analyze } = createRequire(import.meta.url)("../index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-solid-component-"));
writeFileSync(join(dir, "controls.ts"), `
export function Trigger(props: { label: string }) {
  return props.label;
}
`);
const path = join(dir, "app.rx");
const source = `
import { Trigger as LibraryTrigger } from "./controls.ts"
export default component App() {
  <LibraryTrigger label="Open" />
}
`;
writeFileSync(path, source);
const compiled = JSON.parse(app(path, "dom", null, true));
assert.ok(compiled.modules, JSON.stringify(compiled));
assert.match(compiled.modules[path].code, /controls\.ts/);
assert.match(compiled.modules[path].code, /createComponent\(V\$LibraryTrigger,/);
const typed = JSON.parse(analyze(path, source, ""));
assert.deepEqual(typed.diagnostics, []);
assert.match(typed.code, /<LibraryTrigger label=/);
console.log("✓ imported Solid functions apply as component tags with projected props");
