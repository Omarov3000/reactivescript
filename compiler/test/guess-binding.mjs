import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { app, createSession } = createRequire(import.meta.url)("../index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-guess-binding-"));
const api = 'import pure { updates } from "./api.mjs"';
const reader = `export component Status() {
  entries = await* updates() -> [] catch (error) => []
  <output>{entries.length}</output>
}`;
const writer = `export component Writer() {
  source entries := []
  action change() { guess entries := [1] }
  <button onClick={change}>Change</button>
}`;
const both = "export default component App() { <Status /><Writer /> }";
const imports = 'import { Status } from "./stream.rx"';
const alone = `${imports}\nexport default component App() { <Status /> }`;
const importedPeer = `${imports}\nimport { Writer } from "./writer.rx"\n${both}`;
const refusal = `${api}

export component Unsupported() {
  entries = await* updates() -> [] catch (error) => []
  action change() { guess entries := [1] }
  <button onClick={change}>{entries.length}</button>
}`;
for (const [file, source] of Object.entries({
  "api.mjs": "export async function* updates() { yield []; }",
  "stream.rx": `${api}\n${reader}`,
  "writer.rx": writer,
  "alone.rx": alone,
  "imported-peer.rx": importedPeer,
  "lexical-peer.rx": [api, reader, writer, both].join("\n"),
  "unsupported.rx": refusal,
  "entry.rx": 'import { Unsupported } from "./unsupported.rx"\nexport default component App() { <Unsupported /> }',
})) writeFileSync(join(dir, file), source);

const opts = ["dom", null, true];
const failures = [];
for (const file of ["alone.rx", "imported-peer.rx", "lexical-peer.rx", "entry.rx"]) {
  const entry = join(dir, file);
  const modes = [app(entry, ...opts), createSession(entry, ...opts).build()];
  for (const [i, json] of modes.entries()) {
    const result = JSON.parse(json);
    if (file === "entry.rx") {
      if (!result.error?.includes(`${join(dir, "unsupported.rx")}:4:`) || !result.error?.includes("await")) {
        failures.push([file, i, result.error ?? result.diagnostics ?? "compiled"]);
      }
    } else if (!result.modules) failures.push([file, i, result.error ?? result.diagnostics]);
  }
}
const entry = join(dir, "alone.rx");
const session = createSession(entry, ...opts);
assert.ok(JSON.parse(session.build()).modules);
const delta = JSON.parse(session.update(entry, importedPeer));
if (!delta.modules) failures.push(["incremental import", delta.error ?? delta.diagnostics]);
assert.deepEqual(failures, []);
console.log("✓ guesses resolve to a local binding and emitter refusals identify the imported construct");
