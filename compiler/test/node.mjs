// The Node-API build loads on this platform and compiles a program for every target: what CI checks on each binary
// before it is published. Usage: node test/node.mjs (after `npm run build`)
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const { app, createSession, parse } = createRequire(import.meta.url)("../index.js");
const program = JSON.parse(parse("source count := 1", "sample.rx"));
assert.equal(program.decls.length, 1);
const declarations = JSON.parse(parse("export fn greet(name: string): string", "sample.d.rx"));
assert.equal(declarations[0].Fn.name, "greet");
assert.throws(() => parse("source :=", "broken.rx"), /broken\.rx/);
console.log("✓ parse exports the program and declaration syntax trees");

const examples = fileURLToPath(new URL("../../examples/", import.meta.url));
let fail = 0;
// the last: a client-only build (08 CN-3d), as the Vite front end asks for one
for (const [entry, target, spa] of [["todo.rx", "dom"], ["todo.rx", "ssr"], ["shop/main.rx", "universal"], ["shop/main.rx", "dom", true]]) {
  const filename = path.join(examples, entry);
  const full = app(filename, target, null, spa);
  const out = JSON.parse(full);
  const modules = Object.keys(out.modules ?? {});
  const ok = modules.length > 0 && !out.error && !out.diagnostics
    && createSession(filename, target, null, spa).build() === full;
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} ${entry} (${target}${spa ? ", client-only" : ""}): ${ok ? `${modules.length} modules` : JSON.stringify(out).slice(0, 300)}`);
}
const bad = JSON.parse(app(path.join(examples, "missing.rx")));
if (!bad.error) { fail++; console.log("✗ a missing entry is not an error"); } else console.log("✓ a missing entry is an error");
// a relative JS import is the app's own file (MO-8): it stays an ES import, no package.json `#imports` needed; `./api`
// stays the injected API (CP-4)
const dir = mkdtempSync(path.join(tmpdir(), "rx-import-"));
writeFileSync(path.join(dir, "keyed.rx"), [
  'export default component App() {',
  '  source original := [{ id: 1, title: "before" }]',
  '  rows key id = original',
  '  for row in rows { <p>{row.title}</p> }',
  '}',
].join("\n"));
const keyed = JSON.parse(app(path.join(dir, "keyed.rx"), "dom", null, true));
assert.ok(!keyed.error && !keyed.diagnostics, JSON.stringify(keyed));
const keyedCode = Object.values(keyed.modules).map(m => m.code).join("\n");
assert.match(keyedCode, /keyed:\s*[^=]+=>[^,\n]+\.id/);
assert.match(keyedCode, /v\$row\(\)\??\.title/);
console.log("✓ keyed collections lower to For with key and row accessor");

writeFileSync(path.join(dir, "util.js"), "export const greet = n => `hi ${n}`;\n");
writeFileSync(path.join(dir, "main.rx"), [
  'import pure { greet } from "./util.js"',
  'import { save } from "./api"',
  'export default component App() {',
  '  source n := 1',
  '  <p onClick={() => { save(n) }}>{greet(n)}</p>',
  '}',
].join("\n"));
const rel = JSON.parse(app(path.join(dir, "main.rx"), "dom", null, true));
const code = Object.values(rel.modules ?? {}).map(m => m.code).join("\n");
const relOk = !rel.error && !rel.diagnostics && /from "\.\/util\.js"/.test(code) && !/from "\.\/api"/.test(code);
if (!relOk) fail++;
console.log(`${relOk ? "✓" : "✗"} a relative JS import stays an ES import${relOk ? "" : `: ${JSON.stringify(rel).slice(0, 300)}`}`);
process.exit(fail ? 1 : 0);
