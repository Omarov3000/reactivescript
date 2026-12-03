import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRoot, flush } from "solid-js";
import { createApp } from "./dist/universal.js";

const { app: compile } = createRequire(import.meta.url)("../compiler/index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-source-initializer-"));
writeFileSync(join(dir, "defaults.mjs"), 'export const initialPosition = { index: 0 };');
const input = join(dir, "position.rx");
writeFileSync(input, `
import { initialPosition } from "./defaults.mjs"
export default component App() {
  source position := initialPosition
  action next() { position := { ...position, index: 1 } }
  <text onPress={next}>{position.index}</text>
}
`);
const host = new URL("./recording-host.mjs", import.meta.url).href;
const result = JSON.parse(compile(input, "universal", host, true));
assert.ok(result.modules, JSON.stringify(result));
const output = join(dir, "position.mjs");
writeFileSync(output, result.modules[input].code);
const { default: main } = await import(pathToFileURL(output));
const defaults = await import(pathToFileURL(join(dir, "defaults.mjs")));

const mount = () => createRoot(dispose => {
  const view = main(createApp({}))();
  flush();
  return { view, dispose };
});
const text = row => row.view.children[0].text;
const first = mount();
try {
  assert.equal(text(first), "0");
  await first.view.props.onPress();
  flush();
  assert.equal(text(first), "1");
} finally { first.dispose(); }
const second = mount();
try {
  assert.equal(text(second), "0");
  assert.equal(defaults.initialPosition.index, 0);
} finally { second.dispose(); }
console.log("✓ whole-source replacement leaves the foreign initializer available for the next mount");
