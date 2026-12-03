import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRoot, flush } from "solid-js";
import { createApp } from "./dist/universal.js";

const { app: compile } = createRequire(import.meta.url)("../compiler/index.js");

const seedForms = [
  { name: "direct import", initializer: "initialPosition", copy: "structuredClone(initialPosition)" },
  { name: "local alias", declarations: "alias = initialPosition", initializer: "peek(alias)", copy: "peek(structuredClone(alias))" },
  { name: "function result", initializer: "readPosition()", copy: "structuredClone(readPosition())" },
  { name: "whole-value write", initializer: "{ index: 7, a: { n: 7 } }", adoption: "initialPosition", adoptionCopy: "structuredClone(initialPosition)" },
];
const whole = { name: "whole-value replacement", write: "position := { ...position, index: 1 }", read: "position.index" };
const path = { name: "nested path write", write: "position.a.n := 1", read: "position.a.n" };

async function buildFixture({ declarations = "", initializer, adoption }, { write, read }) {
  const dir = mkdtempSync(join(tmpdir(), "rx-source-initializer-"));
  writeFileSync(join(dir, "defaults.mjs"), `
export const initialPosition = { index: 0, a: { n: 0 } };
export const structuredClone = globalThis.structuredClone;
export function readPosition() { return initialPosition; }
`);
  const input = join(dir, "position.rx");
  writeFileSync(input, `
import { initialPosition } from "./defaults.mjs"
import pure { readPosition, structuredClone } from "./defaults.mjs"
export default component App() {
  ${declarations}
  source position := ${initializer}
  action next() { ${write} }
  ${adoption ? `action adopt() { position := ${adoption} }` : ""}
  <view>
    <text onPress={next}>{${read}}</text>
    ${adoption ? "<text onPress={adopt}>Adopt</text>" : ""}
  </view>
}
`);
  const host = new URL("./recording-host.mjs", import.meta.url).href;
  const result = JSON.parse(compile(input, "universal", host, true));
  assert.ok(result.modules, JSON.stringify(result));
  const output = join(dir, "position.mjs");
  writeFileSync(output, result.modules[input].code);
  const { default: main } = await import(pathToFileURL(output));
  const { initialPosition: seed } = await import(pathToFileURL(join(dir, "defaults.mjs")));
  return {
    seed,
    async mount() {
      const row = createRoot(dispose => {
        const view = main(createApp({}))();
        flush();
        return { edit: view.children[0], adopt: view.children[1], dispose };
      });
      if (adoption) {
        try {
          await row.adopt.props.onPress();
          flush();
        } catch (error) {
          row.dispose();
          throw error;
        }
      }
      return row;
    },
  };
}

const text = row => row.edit.children[0].text;
const initial = { index: 0, a: { n: 0 } };

async function edit(row) {
  assert.equal(text(row), "0");
  await row.edit.props.onPress();
  flush();
  assert.equal(text(row), "1");
}

for (const [form, afterReplacement, afterPathWrite] of [
  [seedForms[0], "0", "1"],
  [seedForms[1], "1", "1"],
  [seedForms[2], "1", "1"],
  [seedForms[3], "0", "1"],
]) {
  for (const [write, expected] of [[whole, afterReplacement], [path, afterPathWrite]]) {
    const example = `${form.name}, ${write.name}`;
    const { seed, mount } = await buildFixture(form, write);
    const originalChild = seed.a;
    const first = await mount();
    try {
      await edit(first);
    } finally { first.dispose(); }
    assert.deepEqual(seed, initial, `${example}: original JS value`);
    assert.equal(seed.a, originalChild, `${example}: original JS child`);
    const later = await mount();
    try {
      assert.equal(text(later), expected, `${example}: a later mount's value`);
    } finally { later.dispose(); }
  }
}
console.log("✓ eight source cases distinguish the foreign object from a later mount");

for (const [form, write] of [
  [seedForms[0], whole],
  [seedForms[1], whole],
  [seedForms[2], whole],
  [seedForms[0], path],
  [seedForms[3], path],
]) {
  const { seed, mount } = await buildFixture({
    ...form,
    initializer: form.copy ?? form.initializer,
    adoption: form.adoptionCopy,
  }, write);
  const first = await mount();
  const second = await mount();
  try {
    await edit(first);
    assert.equal(text(second), "0", `${form.name}, ${write.name}: the other mount still has its copied data`);
    assert.deepEqual(seed, initial, `${form.name}, ${write.name}: the foreign seed stays unchanged`);
  } finally {
    second.dispose();
    first.dispose();
  }
}
console.log("✓ explicit source copies protect shared data in all five guide examples");
