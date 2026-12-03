import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRenderEffect, createRoot, flush } from "solid-js";
import { createApp } from "./dist/universal.js";

const { app: compile } = createRequire(import.meta.url)("../compiler/index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-identity-region-"));
const input = join(dir, "identity.rx");
writeFileSync(input, `
export default component App() {
  source identity := "first"
  <text onPress={() => { identity := "second" }}>Switch</text>
  for visit in [identity] {
    source clicks := 0
    <text onPress={() => { clicks := clicks + 1 }}>{visit}:{clicks}</text>
  }
}
`);
const result = JSON.parse(compile(input, "universal", new URL("./recording-host.mjs", import.meta.url).href, true));
assert.ok(result.modules, JSON.stringify(result));
const output = join(dir, "identity.mjs");
writeFileSync(output, result.modules[input].code);
const { default: main } = await import(pathToFileURL(output));
const flatten = view => typeof view === "function" ? flatten(view()) : Array.isArray(view) ? view.flatMap(flatten) : [view];
let nodes;
const dispose = createRoot(dispose => {
  const view = main(createApp({}))();
  createRenderEffect(() => flatten(view), value => { nodes = value; });
  return dispose;
});
try {
  flush();
  const [toggle, first] = nodes;
  assert.equal(first.children[0].text, "first:0");
  first.props.onPress();
  flush();
  assert.equal(nodes[1], first);
  assert.equal(first.children[0].text, "first:1");
  toggle.props.onPress();
  flush();
  const second = nodes[1];
  assert.notEqual(second, first);
  assert.equal(second.children[0].text, "second:0");
  toggle.props.onPress();
  flush();
  assert.equal(nodes[1], second);
} finally { dispose(); }
console.log("✓ a singleton primitive loop keeps one region per identity");
