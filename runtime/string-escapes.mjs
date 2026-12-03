import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRoot, flush } from "solid-js";
import { createApp } from "./dist/universal.js";

const { app: compile, parse } = createRequire(import.meta.url)("../compiler/index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-string-escapes-"));
const input = join(dir, "escapes.rx");
const expected = "first\nsecond\t'\"\\";
const source = [
  "export default component App() {",
  String.raw`  text = "first\nsecond\t'\"\\"`,
  String.raw`  <text title="first\nsecond\t'\"\\">{"first\nsecond\t'\"\\"}</text>`,
  String.raw`  <text title={"first\nsecond\t'\"\\"}>{text}</text>`,
  "  <text>" + String.raw`\ ' "` + "</text>",
  "  <text>{`" + String.raw`first\nsecond\t'"\\` + "`}</text>",
  "}",
].join("\n");
writeFileSync(input, source);
const compiled = JSON.parse(compile(input, "universal", new URL("./recording-host.mjs", import.meta.url).href, true));
assert.ok(compiled.modules, JSON.stringify(compiled));
const output = join(dir, "escapes.mjs");
writeFileSync(output, compiled.modules[input].code);
const { default: main } = await import(pathToFileURL(output));

const { nodes, dispose } = createRoot(dispose => {
  const nodes = main(createApp({}))();
  flush();
  return { nodes, dispose };
});
const text = row => row.children[0].text;
try {
  assert.deepEqual({
    quotedAttribute: nodes[0].props.title,
    childExpression: text(nodes[0]),
    bracedAttribute: nodes[1].props.title,
    equation: text(nodes[1]),
    rawChild: text(nodes[2]),
    template: text(nodes[3]),
  }, {
    quotedAttribute: expected,
    childExpression: expected,
    bracedAttribute: expected,
    equation: expected,
    rawChild: String.raw`\ ' "`,
    template: expected,
  });
} finally { dispose(); }

const literal = raw => JSON.parse(parse("value = " + raw, "literal.rx")).decls[0].Eq.e.k.Lit.Str;
assert.equal(literal(String.raw`"\x41\u0042\u{1F642}\uD83D\uDE42\0\f\v\b\r"`), "AB🙂🙂\0\f\v\b\r");
assert.equal(literal('"one\\\r\ntwo"'), "onetwo");
assert.throws(() => literal(String.raw`"\xQ0"`), /hexadecimal escape/);
assert.throws(() => literal(String.raw`"\01"`), /numeric escape/);
console.log("✓ string escapes retain their cooked values from parse through render");
