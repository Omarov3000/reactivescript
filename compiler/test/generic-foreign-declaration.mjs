import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { app, createSession } = createRequire(import.meta.url)("../index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-generic-foreign-"));
const entry = join(dir, "main.rx");
writeFileSync(join(dir, "store.d.rx"), `export pure fn storeValue<T>(store: { getState: () => T }, select: (state: T) => T): ref T\n`);
writeFileSync(join(dir, "store.js"), `export function storeValue(store, select) { return () => select(store.getState()); }\n`);
writeFileSync(entry, `
import { storeValue } from "./store.js"
export default component Main() {
  count = storeValue<number>({ getState: () => 3 }, state => state + 1)
  label = storeValue<string>({ getState: () => "ready" }, state => state.toUpperCase())
  <p>{count} {label}</p>
}
`);

const options = ["dom", null, true];
const result = JSON.parse(app(entry, ...options));
assert.ok(result.modules, JSON.stringify(result.diagnostics ?? result));
assert.deepEqual(JSON.parse(createSession(entry, ...options).build()), result);
const { code } = result.modules[entry];
assert.match(code, /v\$count\(\)/);
assert.match(code, /v\$label\(\)/);
console.log("✓ generic foreign declarations instantiate accessors at two types");
