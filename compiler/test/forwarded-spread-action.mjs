import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { app } = createRequire(import.meta.url)("../index.js");
const path = join(mkdtempSync(join(tmpdir(), "rx-forwarded-spread-")), "main.rx");

writeFileSync(path, `
component Menu(props: { children?: View }) {
  source open := true
  action dismiss() { open := false }
  <button onClick={dismiss}>Dismiss</button>
  if open { {props.children} }
}
component Tree(props: { rows: string[] }) {
  <Menu><p>{props.rows.join(", ")}</p></Menu>
}
component Content(props: { rows: string[] }) {
  errored fallback(error) { <p>{error.message}</p> } { <Tree {...props} /> }
}
export default component Example() {
  rows = await Promise.resolve(["row"]) -> []
  <Content rows={rows} />
}
`);

const result = JSON.parse(app(path, "dom", null, true));
assert.ok(result.modules, JSON.stringify(result.diagnostics ?? result));
console.log("✓ a fallible prop forwarded through a spread compiles with an independent descendant action");
