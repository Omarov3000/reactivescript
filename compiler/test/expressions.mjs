import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { analyze, app } = createRequire(import.meta.url)("../index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-expressions-"));
const cases = [
  ["typeof", 'typeof props.value === "string"', /typeof v\$props/],
  ["instanceof", 'props.value instanceof (props.kind)', /instanceof/],
  ["cast", '(props.value as number) / 2', /\/ 2/],
  ["in", '"value" in props', /"value" in v\$props/],
  ["plus", '+props.value', /\+v\$props/],
  ["regexp", String.raw`props.text.replace(/^[a\/b]+\s/iu, "")`, /\/\^\[a\\\/b\]/],
  ["computed", '({ [props.text]: props.value })[props.text]', /\[v\$props\??\.text\]:/],
  ["optional-call", 'props.node?.query?.("input")', /query\?\.\(/],
  ["type-arguments", 'props.node?.query<HTMLElement>("input")', /query\("input"\)/],
  ["multiline", 'props.value\n    ? "yes"\n    : "no"', /\? "yes" : "no"/],
];

for (const [name, expression, expected] of cases) {
  const file = join(dir, name + ".rx");
  const source = `export default component App(props: { value: unknown; kind: typeof Error; text: string; node?: { query<T>(s: string): T } }) {
  result = ${expression}
  <p>{result}</p>
}
`;
  writeFileSync(file, source);
  const compiled = JSON.parse(app(file, "dom", null, true));
  assert.ok(!compiled.error && !compiled.diagnostics, name + ": " + JSON.stringify(compiled));
  assert.match(compiled.modules[file].code, expected, name);
  const projected = JSON.parse(analyze(file, source, ""));
  assert.deepEqual(projected.diagnostics, [], name);
  if (name === "cast") assert.match(projected.code, /as number/);
  if (name === "type-arguments") assert.match(projected.code, /query<HTMLElement>/);
}
const castCall = join(dir, "cast-component.rx");
writeFileSync(castCall, `
component Card() { <p>Card</p> }
export default component App() {
  result = (Card as (() => unknown))()
  {result}
}
`);
assert.match(JSON.stringify(JSON.parse(app(castCall, "dom", null, true))), /COMPONENT_AS_VALUE/);
console.log("✓ TypeScript expression forms parse, check and lower");
