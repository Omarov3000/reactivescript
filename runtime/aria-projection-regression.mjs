import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { analyze, projectionPrelude } = require("../compiler/index.js");
const ts = require("typescript");
const dir = mkdtempSync(join(tmpdir(), "rx-aria-projection-"));
const file = join(dir, "main.rx");
const source = `
component Custom(props: { "aria-invalid": boolean }) { <div>{props["aria-invalid"]}</div> }
component Field(props: { invalid: boolean }) {
  <textarea aria-invalid={props.invalid} />
  <textarea aria-invalid="grammar" />
  <Custom aria-invalid={props.invalid} />
}
export default component App() { <Field invalid={true} /> }
`;
const projected = JSON.parse(analyze(file, source, join(dir, "__prelude.ts")));
assert.deepEqual(projected.diagnostics, []);
const tsx = file + ".tsx";
const intrinsic = join(dir, "jsx.d.ts");
writeFileSync(tsx, projected.code);
writeFileSync(join(dir, "__prelude.ts"), projectionPrelude());
writeFileSync(intrinsic, `
declare namespace JSX {
  interface IntrinsicElements {
    textarea: { "aria-invalid"?: "true" | "false" | "grammar" | "spelling" };
    div: {};
  }
}
`);
const program = ts.createProgram([tsx, intrinsic], {
  allowImportingTsExtensions: true,
  jsx: ts.JsxEmit.Preserve,
  noEmit: true,
  skipLibCheck: true,
  strict: true,
});
const diagnostics = program.getSemanticDiagnostics(program.getSourceFile(tsx));
assert.deepEqual(diagnostics.map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")), []);
assert.doesNotMatch(projected.code, /<Custom aria-invalid=\{__\.aria\(/);
console.log("✓ JSX projection preserves native ARIA tokens and component prop types");
