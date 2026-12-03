import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { app } = createRequire(import.meta.url)("../index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-context-field-rows-"));
const path = join(dir, "main.rx");

function compile(source) {
  writeFileSync(path, source);
  return JSON.parse(app(path, "dom", null, true));
}

function source(read, provision = "{ id: props.id, disabled: false }") {
  return `
context panel: { id: string; disabled: boolean }
component Trigger() {
  model = use panel
  action click() { if (${read}) return }
  <button onClick={click} aria-controls={model.id}>Toggle</button>
}
component Row(props: { id: string }) {
  base = { disabled: false }
  provide panel = ${provision}
  <Trigger />
}
export default component Repro() {
  id = await Promise.resolve("page") -> ""
  errored fallback(error) { <p>{error.message}</p> } { <Row id={id} /> }
}
`;
}

for (const read of ["model.disabled", "(use panel).disabled"]) {
  const result = compile(source(read));
  assert.ok(result.modules, JSON.stringify(result.diagnostics ?? result));
}

for (const [read, provision] of [
  ["model.id"],
  ["Boolean(model)"],
  ['model["disabled"]'],
  ["model.disabled", "{ ...base, id: props.id }"],
  ["model.disabled", '{ ["id"]: props.id, disabled: false }'],
]) {
  const result = compile(source(read, provision));
  assert.ok(result.diagnostics?.some(d => d.code === "UNCAUGHT_ACTION_FAILURE"),
    JSON.stringify(result));
}

function pendingRead(read, type) {
  return compile(`
context panel: { id: string; disabled: boolean }
export default component Repro() {
  id = await Promise.resolve("page") -> ""
  provide panel = { id, disabled: false }
  <Trigger />
}
component Trigger() {
  model = use panel
  reading: fails(Error) ${type} = ${read}
  <p>Toggle</p>
}
`);
}

const independent = pendingRead("model.disabled", "boolean");
assert.ok(independent.modules, JSON.stringify(independent.diagnostics ?? independent));
const pending = pendingRead("model.id", "string");
assert.ok(pending.diagnostics?.some(d => d.code === "ROW_NARROWER_THAN_INFERRED" && d.msg.includes("pending")),
  JSON.stringify(pending));

console.log("✓ context member reads carry only the selected field's row for written-key provisions");
