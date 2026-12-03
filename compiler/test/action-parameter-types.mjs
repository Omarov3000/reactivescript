import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { analyze } = createRequire(import.meta.url)("../index.js");
const source = `
type Transform = (text: string) => string
type Write = { value: string }
export action submit(build: () => Write) {
  return build()
}
export action apply(transform: (text: string) => string, callbacks: Array<(text: string) => string>) {
  return transform(callbacks[0]("input"))
}
export action select(transforms: { update: Transform }, value: string) {
  return transforms.update(value)
}
`;
const result = JSON.parse(analyze("action-parameters.rx", source, ""));
assert.deepEqual(result.diagnostics, []);
assert.match(result.code, /build: \(\) => Write/);
assert.match(result.code, /transform: \(text: string\) => string/);
assert.match(result.code, /callbacks: Array<\(text: string\) => string>/);
console.log("✓ action parameters accept inline function types");
