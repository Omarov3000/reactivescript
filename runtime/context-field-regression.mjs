import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRoot, flush } from "solid-js";
import { createApp } from "./dist/universal.js";

const { app: compile } = createRequire(import.meta.url)("../compiler/index.js");

async function fixture(source) {
  const dir = mkdtempSync(join(tmpdir(), "rx-context-field-"));
  const file = join(dir, "context.rx");
  writeFileSync(file, source);
  writeFileSync(join(dir, "probe.mjs"), `
export let reads = 0;
export let bValue;
export function read(value) { reads++; return value; }
export function readB(value) { bValue = value; return value; }
`);
  const result = JSON.parse(compile(file, "universal", new URL("./recording-host.mjs", import.meta.url).href, true));
  if (!result.modules) return { result };
  const output = join(dir, "context.mjs");
  writeFileSync(output, result.modules[file].code);
  const { default: main } = await import(pathToFileURL(output));
  return {
    result,
    probe: await import(pathToFileURL(join(dir, "probe.mjs"))),
    mount: () => createRoot(dispose => {
      const view = main(createApp({}))();
      flush();
      return { view, dispose };
    }),
  };
}

const grain = await fixture(`
import pure { read, readB } from "./probe.mjs"
context panel: { a: number; b: number }
component Read() {
  model = use panel
  observed = read(model.a)
  <view><text>{observed}</text><text>{readB(model.b)}</text></view>
}
export default component App() {
  source a := 1
  source b := 2
  action changeB() { b := b + 1 }
  provide panel = { a, b }
  <view><text onPress={changeB}>B</text><Read /></view>
}
`);
assert.ok(grain.mount, JSON.stringify(grain.result));
const { view, dispose } = grain.mount();
try {
  const [changeB] = view.children;
  assert.equal(grain.probe.bValue, 2);
  const initialReads = grain.probe.reads;
  assert.equal(initialReads, 1);
  await changeB.props.onPress();
  flush();
  assert.equal(grain.probe.bValue, 3);
  assert.equal(grain.probe.reads - initialReads, 1);
} finally { dispose(); }
console.log("✓ changing B reruns the A reader once for a single-value context provision");
