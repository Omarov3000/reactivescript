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
export let aValue;
export let bValue;
export function read(value) { reads++; aValue = value; return value; }
export function readB(value) { bValue = value; return value; }
export function never() { return new Promise(() => {}); }
`);
  const result = JSON.parse(compile(file, "universal", new URL("./recording-host.mjs", import.meta.url).href, true));
  if (!result.modules) return { result };
  const output = join(dir, "context.mjs");
  writeFileSync(output, result.modules[file].code);
  const { default: main } = await import(pathToFileURL(output));
  return {
    result,
    code: result.modules[file].code,
    probe: await import(pathToFileURL(join(dir, "probe.mjs"))),
    mount: () => createRoot(dispose => {
      const view = main(createApp({}))();
      flush();
      return { view, dispose };
    }),
  };
}

const grainSource = `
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
`;
for (const [provision, extraReads] of [["{ a, b }", 0], ["{ ...{ a, b } }", 1]]) {
  const grain = await fixture(grainSource.replace("provide panel = { a, b }", `provide panel = ${provision}`));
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
    assert.equal(grain.probe.reads - initialReads, extraReads, provision);
    assert.equal(/__rt\.provide\(v\$panel, \{ get: __rt\.memo/.test(grain.code), extraReads === 1);
  } finally { dispose(); }
}
console.log("✓ a B-only write reruns the A reader zero times for written keys and once for a spread");

for (const [label, field] of [["pending", 'await never()'], ["failed", "throw Broken()"]]) {
  const witness = await fixture(`
import pure { read, readB, never } from "./probe.mjs"
error Broken() => "broken"
context panel: { a: number; b: number }
component Read() {
  model = use panel
  <text>{read(model.a)}</text>
}
export default component App() {
  provide panel = { a: 1, b: ${field} }
  <view>
    {errored fallback { <text>{readB("failed")}</text> } {
      {loading fallback { <text>{readB("waiting")}</text> } { <Read /> }}
    }}
  </view>
}
`);
  assert.ok(witness.mount, JSON.stringify(witness.result));
  const { dispose } = witness.mount();
  try {
    assert.equal(witness.probe.aValue, 1, label);
    assert.equal(witness.probe.bValue, undefined, label);
  } finally { dispose(); }
}
console.log("✓ A renders while an unread context field is pending or failed");

const shaped = await fixture(`
import pure { read, readB } from "./probe.mjs"
context panel: { a: number; z: number | undefined }
component Read() {
  model = use panel
  <view><text>{read(model.a)}</text><text>{readB(model.z)}</text></view>
}
export default component App() {
  source key := "a"
  action moveKey() { key := "z" }
  provide panel = { a: 1, z: 9, ...{ a: 2, z: undefined }, [key]: 4 }
  <view><text onPress={moveKey}>move</text><Read /></view>
}
`);
assert.ok(shaped.mount, JSON.stringify(shaped.result));
const mounted = shaped.mount();
try {
  assert.equal(shaped.probe.aValue, 4);
  assert.equal(shaped.probe.bValue, undefined);
  await mounted.view.children[0].props.onPress();
  flush();
  assert.equal(shaped.probe.aValue, 2);
  assert.equal(shaped.probe.bValue, 4);
} finally { mounted.dispose(); }
console.log("✓ context records keep computed keys and spread precedence live");
