import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createApp } from "./dist/server.js";

const { app: compile } = createRequire(import.meta.url)("../compiler/index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-optional-child-"));
const input = join(dir, "optional.rx");
writeFileSync(input, `
component Detail(props: { details?: View }) { <aside>{props.details}</aside> }
export default component App() {
  <Detail />
  <Detail details={<span>detail</span>} />
  <p>{str(undefined)}</p>
}
`);
const result = JSON.parse(compile(input, "ssr", null, true));
assert.ok(result.modules, JSON.stringify(result));
const output = join(dir, "optional.mjs");
let code = result.modules[input].code;
for (const dependency of ["solid-js", "@solidjs/web"]) {
  code = code.replaceAll(JSON.stringify(dependency), JSON.stringify(import.meta.resolve(dependency)));
}
writeFileSync(output, code);
const { default: main } = await import(pathToFileURL(output));
const app = createApp();
let html = "";
await new Promise(resolve => app.stream(main(app), {
  write(part) { html += part; },
  end() { resolve(); },
}));
assert.match(html, /<aside[^>]*>(?:<!--[^>]*-->)*<\/aside>/);
assert.match(html, />detail(?:<!--[^>]*-->)*<\/span>/);
assert.match(html, />undefined(?:<!--[^>]*-->)*<\/p>/);
console.log("✓ omitted View contributes nothing and explicit text stays visible");
