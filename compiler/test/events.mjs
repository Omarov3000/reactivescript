import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { app } = createRequire(import.meta.url)("../index.js");
const file = join(mkdtempSync(join(tmpdir(), "rx-events-")), "event.rx");
writeFileSync(file, `
export default component App() {
  source disabled := true
  source clicks := 0
  action send() { clicks := clicks + 1 }
  <button onClick={() => { disabled := false }}>Enable</button>
  <button disabled={disabled} onClick={disabled ? undefined : send}>{clicks}</button>
}
`);
const compiled = JSON.parse(app(file, "dom", null, true));
assert.ok(compiled.modules, JSON.stringify(compiled));
const code = compiled.modules[file].code;
assert.match(code, /__rt\.event\(\(\) => __rt\.snapshot\(v\$disabled\) \? undefined : v\$send\)/);
console.log("✓ dynamic DOM event values are read on dispatch");
