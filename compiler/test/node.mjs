// The Node-API build loads on this platform and compiles a program for every target: what CI checks on each binary
// before it is published. Usage: node test/node.mjs (after `npm run build`)
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import vite from "../vite.mjs";

const { analyze, app, createSession, parse } = createRequire(import.meta.url)("../index.js");
const program = JSON.parse(parse("source count := 1", "sample.rx"));
assert.equal(program.decls.length, 1);
const declarations = JSON.parse(parse("export fn greet(name: string): string", "sample.d.rx"));
assert.equal(declarations[0].Fn.name, "greet");
assert.throws(() => parse("source :=", "broken.rx"), /broken\.rx/);
console.log("✓ parse exports the program and declaration syntax trees");
const declarationFile = path.resolve("library.d.rx");
const declarationSource = "export pure fn get(ref key: string): ref number\n";
assert.deepEqual(JSON.parse(analyze(declarationFile, declarationSource, "")).diagnostics, []);
const invalidDeclaration = JSON.parse(analyze(declarationFile, "export pure fn get(", ""));
assert.equal(invalidDeclaration.diagnostics[0].code, "PARSE");
assert.equal(invalidDeclaration.diagnostics[0].file, declarationFile);
console.log("✓ standalone analysis uses the declaration grammar");

const assignmentWitness = spawnSync(process.execPath, ["-e", `
  const { analyze } = require(process.argv[1]);
  console.log(JSON.stringify(process.argv.slice(2).map(source => JSON.parse(analyze("assignment.rx", source, "")).diagnostics)));
`, fileURLToPath(new URL("../index.js", import.meta.url)), `
  export component App() {
    action expand(node: HTMLDivElement) { node.hidden = true }
    <div ref={expand} />
  }
`, `
  export default component App() {
    source n := 0
    <button onClick={() => { n = n + 1 }}>{n}</button>
  }
`], { encoding: "utf8", timeout: 2_000, killSignal: "SIGKILL" });
assert.equal(assignmentWitness.status, 0, assignmentWitness.error?.message ?? assignmentWitness.stderr);
const [assignmentDiagnostics, sourceAssignmentDiagnostics] = JSON.parse(assignmentWitness.stdout);
assert.deepEqual(assignmentDiagnostics.map(d => d.code), ["ASSIGNMENT"]);
assert.match(assignmentDiagnostics[0].message, /:=/);
assert.match(assignmentDiagnostics[0].message, /foreign object/);
assert.match(assignmentDiagnostics[0].message, /node\.toggleAttribute/);
assert.equal(assignmentDiagnostics[0].message.includes("\n"), false);
assert.deepEqual(sourceAssignmentDiagnostics.map(d => d.code), ["ASSIGNMENT"]);
assert.ok(sourceAssignmentDiagnostics[0].message.includes("`n := n + 1`, or `n := v => v + 1` (W-1, W-6)"));
assert.ok(sourceAssignmentDiagnostics[0].message.includes("no `=`, `+=` or `++` on state"));
console.log("✓ recovering assignment diagnostics explain source writes and foreign methods");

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
  if (ok && target === "dom") {
    const usesHydration = Object.values(out.modules).some(module => module.code.includes("getNextElement"));
    assert.equal(usesHydration, !spa, "client-only builds omit hydration helpers");
  }
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} ${entry} (${target}${spa ? ", client-only" : ""}): ${ok ? `${modules.length} modules` : JSON.stringify(out).slice(0, 300)}`);
}
const bad = JSON.parse(app(path.join(examples, "missing.rx")));
if (!bad.error) { fail++; console.log("✗ a missing entry is not an error"); } else console.log("✓ a missing entry is an error");
// a relative JS import is the app's own file (MO-8): it stays an ES import, no package.json `#imports` needed; `./api`
// stays the injected API (CP-4)
const dir = mkdtempSync(path.join(tmpdir(), "rx-import-"));
const library = path.join(dir, "node_modules/@fixture/ui");
mkdirSync(path.join(library, "src"), { recursive: true });
writeFileSync(path.join(library, "package.json"), JSON.stringify({
  exports: { "./icon": "./src/icon.rx", "./components/*.rx": { solid: "./src/*.rx" } },
}));
writeFileSync(path.join(library, "src/icon.rx"), 'export component Icon() { <span>icon</span> }');
const packageFile = path.join(dir, "package-import.rx");
const packageSource = [
  'import { Icon } from "@fixture/ui/components/icon.rx"',
  'import { Icon as Alias } from "@fixture/ui/icon"',
  'export default component App() { <Icon /><Alias /> }',
].join("\n");
writeFileSync(packageFile, packageSource);
const packaged = JSON.parse(app(packageFile, "dom", null, true));
assert.ok(!packaged.error && !packaged.diagnostics, JSON.stringify(packaged));
assert.equal(Object.keys(packaged.modules).length, 2);
assert.deepEqual(JSON.parse(analyze(packageFile, packageSource, "")).diagnostics, []);
const packageFrontend = vite();
const packageOptions = {
  id: packageFile, moduleId: packageFile, ssr: false, root: dir,
  solid: { generate: "dom", hydratable: false }, addWatchFile() {},
};
const packageCode = packageFrontend.compile(packageSource, packageOptions).code;
const packageDep = packageCode.match(/from "([^"]+\/icon\.rx)\?rx-dep"/)?.[1];
assert.ok(packageDep, packageCode);
const depPath = path.resolve(dir, packageDep);
const dependency = packageFrontend.compile("", { ...packageOptions, id: depPath, moduleId: depPath + "?rx-dep" });
assert.match(dependency.code, /export default function module/);
console.log("✓ package exports resolve ReactiveScript modules for compilation and analysis");

writeFileSync(path.join(dir, "keyed.rx"), [
  'export default component App() {',
  '  source original key id := [{ id: 1, title: "before" }]',
  '  rows key id = original',
  '  for row in rows { <p>{row.title}</p> }',
  '}',
].join("\n"));
const keyed = JSON.parse(app(path.join(dir, "keyed.rx"), "dom", null, true));
assert.ok(!keyed.error && !keyed.diagnostics, JSON.stringify(keyed));
const keyedCode = Object.values(keyed.modules).map(m => m.code).join("\n");
assert.match(keyedCode, /source\("original",[\s\S]+?false, "id"\)/);
assert.match(keyedCode, /keyed:\s*[^=]+=>[^,\n]+\.id/);
assert.match(keyedCode, /v\$row\(\)\??\.title/);
console.log("✓ keyed collections lower to For with key and row accessor");

const compileFixture = (name, source) => {
  const file = path.join(dir, name + ".rx");
  writeFileSync(file, source);
  return JSON.parse(app(file, "dom", null, true));
};
const componentValues = compileFixture("component-values", `
context label: string
component Card() {
  text = use label
  source count := 0
  <button onClick={() => { count := n => n + 1 }}>{text}{count}</button>
}
component Twice(props: { view: () => View }) {
  <props.view />
  <props.view></props.view>
}
export default component App() {
  provide label = "card"
  source rows := [{ id: 1, view: Card }]
  cards key id = rows
  <Twice view={Card} />
  <button onClick={() => { rows := old => [...old, { id: 2, view: Card }] }}>Add</button>
  for row in cards { <row.view /> }
}
`);
assert.ok(!componentValues.error && !componentValues.diagnostics, JSON.stringify(componentValues));
const componentValuesCode = Object.values(componentValues.modules).map(m => m.code).join("\n");
assert.equal(componentValuesCode.match(/__rt\.owner\(\)/g)?.length, 1, "only the region that reads a context captures its owner");
console.log("✓ only regions with contextual reads or writes capture an owner");
const refreshRegistration = compileFixture("refresh-registration", `
source count := 0
total = (await Promise.resolve(count)) + 1
action reload() { refresh total }
export default component App() { <span /> }
`);
assert.ok(!refreshRegistration.error && !refreshRegistration.diagnostics, JSON.stringify(refreshRegistration));
const refreshCode = Object.values(refreshRegistration.modules).map(m => m.code).join("\n");
assert.match(refreshCode, /__rt\.hoisted\("total"/);
assert.deepEqual([...refreshCode.matchAll(/__rt\.reg\("([^"]+)"/g)].map(([, name]) => name), ["total"]);
console.log("✓ app builds register only the binding needed by refresh of a hoisted await");
const foreignPath = compileFixture("foreign-path", `
context data
component Child() {
  record = use data
  action invoke() { record.client.call(record.reactiveField) }
  <button onClick={invoke}>Run</button>
}
export default component App(props) {
  source field := { value: 1 }
  provide data = { client: props.client, reactiveField: field }
  <Child />
}
`);
let conformanceFailed = false;
for (const [name, result, verify] of [
  ["component values", componentValues, code => code.includes("__rt.ComponentValue")],
  ["foreign paths", foreignPath, code => !code.includes("__rt.snapshot(v$record)") && code.includes("__rt.snapshot(")],
]) {
  const code = Object.values(result.modules ?? {}).map(m => m.code).join("\n");
  if (result.error || result.diagnostics || !verify(code)) {
    conformanceFailed = true;
    console.error(`✗ ${name}: ${JSON.stringify(result.diagnostics ?? result.error ?? code.slice(code.indexOf("v$invoke"), code.indexOf("v$invoke") + 300))}`);
  } else console.log(`✓ ${name}`);
}
assert.ok(!conformanceFailed, "component and imperative path conformance");
const expressionCall = compileFixture("component-call", `
component Card() { <p>Card</p> }
export default component App() {
  view = Card()
  {view}
}
`);
assert.match(JSON.stringify(expressionCall), /COMPONENT_AS_VALUE/);
const globals = compileFixture("global-values", `
export default component App() {
  count = Object.keys({}).length + Math.min(1, 2) + Number("1")
  ready = Promise.resolve(count)
  action inspect() {
    log(window, document, navigator, location, localStorage, sessionStorage)
    log(setTimeout, clearTimeout, setInterval, clearInterval)
    log(requestAnimationFrame, cancelAnimationFrame, queueMicrotask)
    log(Date.now(), performance.now(), Math.random(), crypto, structuredClone({}))
  }
  effect (count) { log(Date.now()) }
  <button onClick={() => log(window, Math.random())}>{Array.isArray([])}{JSON.stringify([])}{String(Boolean(count))}{Symbol.keyFor(Symbol.for("test"))}</button>
}
`);
assert.ok(!globals.error && !globals.diagnostics, JSON.stringify(globals));
const unboundGlobals = compileFixture("unbound-global-values", `
export default component App() {
  clock = Date.now()
  host = window.location
  random = Math.random()
  indexed = Math["random"]()
  effect (performance.now()) { log($0) }
  <button onClick={location.hash ? undefined : () => log(1)}>{HTMLInputElement}</button>
}
`);
for (const name of ["Date", "window", "Math.random", "performance", "location"]) {
  const found = unboundGlobals.diagnostics.filter(d => d.msg.startsWith(name + " "));
  assert.equal(found.length, name === "Math.random" ? 2 : 1);
  for (const diagnostic of found) {
    assert.equal(diagnostic.code, "UNBOUND");
    assert.match(diagnostic.msg, /effect, action, or event-handler body/);
  }
}
const domType = compileFixture("dom-type", `
export type Input = HTMLInputElement
export default component App() { <input /> }
`);
assert.ok(!domType.error && !domType.diagnostics, JSON.stringify(domType));
console.log("✓ SV-7a globals respect reactive and event-body scope and DOM type names remain legal");
const staticContext = compileFixture("static-context", `
context label: string
component Card() {
  text = use label
  <p>{text}</p>
}
export default component App() {
  <Card />
}
`);
assert.match(JSON.stringify(staticContext), /CONTEXT_NOT_FOUND/);
console.log("✓ expression calls and missing statically visible provisions still fail checks");

const namedSource = 'export component Root(props: { text: string }) { <p>{props.text}</p> }';
const namedFile = path.join(dir, "named.rx");
writeFileSync(namedFile, namedSource);
const namedModule = vite().compile(namedSource, {
  id: namedFile, moduleId: namedFile, ssr: false, root: dir,
  solid: { generate: "dom", hydratable: false }, addWatchFile() {},
});
assert.match(namedModule.code, /export const Root = app => props => app\.module\(module, module\)\["Root"\]\(props\)/);
console.log("✓ Vite named component imports forward their props");

writeFileSync(path.join(dir, "util.js"), "export const greet = n => `hi ${n}`;\n");
const universalFile = path.join(dir, "universal-counter.rx");
writeFileSync(universalFile, `
export default component Counter() {
  source count := 0
  <text>{count} × 2 = {count * 2}</text>
}
`);
const universal = JSON.parse(app(universalFile, "universal", "./host.mjs", true));
assert.ok(!universal.error && !universal.diagnostics, JSON.stringify(universal));
assert.match(Object.values(universal.modules)[0].code, /__rt\.textRun/);
console.log("✓ universal text-only children lower as a scalar text run");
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
await import("./expressions.mjs");
await import("./events.mjs");
await import("./markup-props.mjs");
await import("./view-props.mjs");
await import("./typed-arrows.mjs");
await import("./action-parameter-types.mjs");
await import("./void-expression.mjs");
await import("./default-component-import.mjs");
await import("./foreign-namespace.mjs");
await import("./solid-component-import.mjs");
await import("./constructors.mjs");
await import("./error-constructors.mjs");
await import("./forwarded-action-failure.mjs");
await import("./guess-binding.mjs");
await import("./context-guess.mjs");
await import("./usage-collisions.mjs");
await import("./action-dynamic-import.mjs");
await import("./context-field-rows.mjs");
await import("./forwarded-spread-action.mjs");
await import("./generic-foreign-declaration.mjs");
process.exit(fail ? 1 : 0);
