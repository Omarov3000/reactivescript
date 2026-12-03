import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRoot, flush } from "solid-js";
import { createApp } from "./dist/universal.js";

const { app: compile } = createRequire(import.meta.url)("../compiler/index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-source-catch-"));
writeFileSync(join(dir, "answer.mjs"), `
export let reject;
export function read(request) {
  if (request) throw new Error("thrown");
  return new Promise((_resolve, fail) => { reject = fail; });
}
`);
const input = join(dir, "first-paint.rx");
writeFileSync(input, `
import pure { read } from "./answer.mjs"
export default component App() {
  source request := 0
  source rows = await read(request) -> [] catch (error) => [error.message]
  <text onPress={() => { rows := ["written"] }}>{rows.length}:{rows[0] ?? ""}</text>
  <text onPress={() => { request := 1 }}>Retry</text>
}
`);
const compiled = JSON.parse(compile(input, "universal", new URL("./recording-host.mjs", import.meta.url).href, true));
assert.ok(compiled.modules, JSON.stringify(compiled));
const output = join(dir, "first-paint.mjs");
writeFileSync(output, compiled.modules[input].code);
const { default: main } = await import(pathToFileURL(output));
const provider = await import(pathToFileURL(join(dir, "answer.mjs")));
const { nodes, dispose } = createRoot(dispose => ({ nodes: main(createApp({}))(), dispose }));
const [text, retry] = nodes;
try {
  flush();
  assert.equal(text.children[0].text, "0:");
  provider.reject(new Error("rejected"));
  await Promise.resolve();
  await Promise.resolve();
  flush();
  assert.equal(text.children[0].text, "1:rejected");
  retry.props.onPress();
  flush();
  assert.equal(text.children[0].text, "1:thrown");
  text.props.onPress();
  flush();
  assert.equal(text.children[0].text, "1:written");
} finally { dispose(); }
console.log("✓ standing source shows first paint, catches rejection and remains writable");
