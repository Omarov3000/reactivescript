import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRoot, flush } from "solid-js";
import { createApp } from "./dist/universal.js";

const { app: compile } = createRequire(import.meta.url)("../compiler/index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-renderer-callback-"));
writeFileSync(join(dir, "host.mjs"), `
export function Root({ itemComponent }) {
  return [itemComponent({ item: "first" }), itemComponent({ item: "second" })];
}
`);
writeFileSync(join(dir, "host.d.mts"), `
type View = object | string | null;
type Component<P> = (props: P) => View;
export const Root: Component<{ itemComponent: Component<{ item: string }> }>;
`);

for (const [name, tag] of [["direct", "Root"], ["member", "library.Root"]]) {
  const input = join(dir, name + ".rx");
  writeFileSync(input, `
import { Root } from "./host.mjs"
context label: string
component Option(props: { item: string }) {
  prefix = use label
  source clicks := 0
  <text onPress={() => { clicks := clicks + 1 }}>{prefix}:{props.item}:{clicks}</text>
}
export default component App() {
  provide label = "provided"
  library = { Root }
  <${tag} itemComponent={Option} />
}
`);
  const result = JSON.parse(compile(input, "universal", new URL("./recording-host.mjs", import.meta.url).href, true));
  assert.ok(result.modules, JSON.stringify(result));
  const output = join(dir, name + ".mjs");
  writeFileSync(output, result.modules[input].code);
  const { default: main } = await import(pathToFileURL(output));
  const flatten = view => typeof view === "function" ? flatten(view()) : Array.isArray(view) ? view.flatMap(flatten) : [view];
  const { rows, dispose } = createRoot(dispose => {
    const rows = flatten(main(createApp({}))());
    flush();
    return { rows, dispose };
  });
  const title = row => row.children[0].text;
  try {
    assert.deepEqual(rows.map(title), ["provided:first:0", "provided:second:0"]);
    rows[0].props.onPress();
    flush();
    assert.deepEqual(rows.map(title), ["provided:first:1", "provided:second:0"]);
  } finally { dispose(); }
}
console.log("✓ imported Solid renderers own independent ReactiveScript applications");
