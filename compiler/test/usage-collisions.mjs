import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { app, createSession } = createRequire(import.meta.url)("../index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-usage-collisions-"));
const entries = "source entries = await Promise.resolve({ a: 0 }) -> { a: 0 } catch (error) => { a: 0 }";
const cases = [
  {
    name: "Path",
    reader: `${entries}\n<output>{entries.a}</output>`,
    peer: `source entries := { a: 0 }\n<output>{(pending? entries.a) ? "pending" : "ready"}</output>`,
    marker: /structured: true/,
  },
  {
    name: "Prev",
    reader: "source entries := 0\n<output>{entries}</output>",
    peer: "source entries := 0\nprevious = pre entries -> 0\n<output>{previous}</output>",
    marker: /__rt\.pre\(v\$entries\)/,
  },
  {
    name: "Plain",
    reader: `${entries}\naction update() { guess entries.a := 1 }\n<button onClick={update}>{entries.a}</button>`,
    peer: "source entries := 0\naction update() { entries := 1 }\n<button onClick={update}>{entries}</button>",
    marker: /plain: true/,
  },
];
const reader = join(dir, "reader.rx");
const entry = join(dir, "entry.rx");
const opts = ["dom", null, true];
const imports = 'import { Reader } from "./reader.rx"\n';
const alone = imports + "export default component App() { <Reader /> }";
for (const { name, reader: body, peer, marker } of cases) {
  writeFileSync(reader, `export component Reader() {\n${body}\n}\n`);
  writeFileSync(entry, alone);
  const session = createSession(entry, ...opts);
  const before = JSON.parse(app(entry, ...opts));
  assert.ok(before.modules, JSON.stringify(before));
  assert.deepEqual(JSON.parse(session.build()), before);
  assert.doesNotMatch(before.modules[reader].code, marker);

  const withPeer = imports + `component Peer() {\n${peer}\n}\nexport default component App() { <Reader /><Peer /> }`;
  writeFileSync(entry, withPeer);
  const after = JSON.parse(app(entry, ...opts));
  const delta = JSON.parse(session.update(entry, withPeer));
  const fresh = JSON.parse(createSession(entry, ...opts).build());
  assert.ok(after.modules, JSON.stringify(after));
  assert.ok(delta.modules, JSON.stringify(delta));
  assert.deepEqual(fresh, after);
  assert.deepEqual(after.modules[reader], before.modules[reader], name);
  assert.deepEqual(Object.keys(delta.modules), [entry], name);
  assert.equal(session.stats().emitted, 1, name);
}
console.log("✓ Path, Prev, and Plain are unaffected by unrelated same-named bindings");
