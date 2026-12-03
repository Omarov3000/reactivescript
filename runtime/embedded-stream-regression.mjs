import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRenderEffect, createRoot, flush } from "solid-js";
import { createApp } from "./dist/universal.js";

const { app: compile } = createRequire(import.meta.url)("../compiler/index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-embedded-stream-"));
writeFileSync(join(dir, "stream.mjs"), `
const first = Promise.withResolvers();
const second = Promise.withResolvers();
export const publishFirst = first.resolve;
export const publishSecond = second.resolve;
export async function* liveValue() {
  yield await first.promise;
  yield await second.promise;
}
`);

const app = `
import pure { liveValue } from "./stream.mjs"
component Embedded(props: { id: string; liveValue: () => AsyncIterable<string[]> }) {
  rows = await* props.liveValue() -> []
  CONTENT
}
component Page(props: { liveValue: () => AsyncIterable<string[]> }) {
  embeds key id = [{ id: "one" }]
  <text>Outer page</text>
  for embed in embeds {
    <Embedded id={embed.id} liveValue={props.liveValue} />
  }
}
export default component App() {
  <Page liveValue={liveValue} />
}
`;
const read = '<text>{rows[0] ?? "Pending row"}</text>';
const host = new URL("./recording-host.mjs", import.meta.url).href;
const unchecked = join(dir, "unchecked.rx");
writeFileSync(unchecked, app.replace("CONTENT", read));
const rejected = JSON.parse(compile(unchecked, "universal", host, true));
assert.ok(rejected.diagnostics?.some(diagnostic => diagnostic.code === "UNHANDLED_FAILURE"), JSON.stringify(rejected));

const input = join(dir, "page.rx");
writeFileSync(input, app.replace("CONTENT", `errored fallback(error) { <text>{error.message}</text> } { ${read} }`));
const result = JSON.parse(compile(input, "universal", host, true));
assert.ok(result.modules, JSON.stringify(result));
const output = join(dir, "page.mjs");
writeFileSync(output, result.modules[input].code);
const { default: main } = await import(pathToFileURL(output));
const stream = await import(pathToFileURL(join(dir, "stream.mjs")));
const flatten = view => typeof view === "function" ? flatten(view()) : Array.isArray(view) ? view.flatMap(flatten) : [view];
let nodes;
const dispose = createRoot(dispose => {
  const view = main(createApp({}))();
  createRenderEffect(() => flatten(view), value => { nodes = value; });
  return dispose;
});
const text = () => nodes.map(node => node.children[0].text);
try {
  flush();
  const outer = nodes[0];
  assert.deepEqual(text(), ["Outer page", "Pending row"]);
  stream.publishFirst(["First row"]);
  await new Promise(setImmediate);
  flush();
  assert.equal(nodes[0], outer);
  assert.deepEqual(text(), ["Outer page", "First row"]);
  stream.publishSecond(["Second row"]);
  await new Promise(setImmediate);
  flush();
  assert.equal(nodes[0], outer);
  assert.deepEqual(text(), ["Outer page", "Second row"]);
} finally { dispose(); }
console.log("✓ embedded keyed stream has first paint and keeps the outer view");
