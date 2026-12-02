import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRenderEffect, createRoot, flush } from "solid-js";
import { createApp } from "./dist/universal.js";

const { app: compile } = createRequire(import.meta.url)("../compiler/index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-stream-"));
writeFileSync(join(dir, "stream.mjs"), `
export const next = [];
export function liveValue() {
  return {
    [Symbol.asyncIterator]() {
      return {
        next() { return new Promise(resolve => next.push(resolve)); },
        return() { return Promise.resolve({ done: true }); },
      };
    },
  };
}
`);

const input = join(dir, "main.rx");
writeFileSync(input, `
import pure { liveValue } from "./stream.mjs"
export default component App() {
  rows = await* liveValue() -> []
  errored fallback(e) { <text>{e.message}</text> } {
    <text>{rows.length}</text>
  }
}
`);
const result = JSON.parse(compile(input, "universal", new URL("./recording-host.mjs", import.meta.url).href, true));
assert.ok(result.modules, JSON.stringify(result));
const output = join(dir, "main.mjs");
writeFileSync(output, result.modules[input].code);
const { default: main } = await import(pathToFileURL(output));
const { next } = await import(pathToFileURL(join(dir, "stream.mjs")));
let text;
const dispose = createRoot(dispose => {
  const view = main(createApp({}))();
  createRenderEffect(() => typeof view === "function" ? view() : view, value => { text = value; });
  return dispose;
});
try {
  flush();
  assert.equal(text.children[0]?.text, "0", "the first paint is available before the stream answers");
  const land = async value => {
    assert.equal(next.length, 1, "the current stream must have a reader");
    next.shift()({ value, done: false });
    await Promise.resolve();
    flush();
  };
  await land(["first"]);
  assert.equal(text.children[0]?.text, "1");
  await land(["first", "second"]);
  assert.equal(text.children[0]?.text, "2");
} finally { dispose(); }
console.log("✓ awaited stream uses first paint and subscribes to successive answers");
