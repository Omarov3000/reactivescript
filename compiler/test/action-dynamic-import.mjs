import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { analyze, app, createSession } = createRequire(import.meta.url)("../index.js");
const dir = mkdtempSync(join(tmpdir(), "rx-action-dynamic-import-"));
const host = new URL("../../runtime/recording-host.mjs", import.meta.url).href;
const options = ["universal", host, true];

writeFileSync(join(dir, "writer.js"), `
export async function write() { globalThis.rxWrites = (globalThis.rxWrites ?? 0) + 1; }
`);
const declaration = join(dir, "writer.d.rx");
writeFileSync(declaration, "export fn write() rejects(Offline)\nexport error Offline\n");

function fixture(name, source) {
  const path = join(dir, name + ".rx");
  writeFileSync(path, source);
  return { path, result: JSON.parse(app(path, ...options)) };
}
const component = body => `export default component Page() {
  source status := 0
  action save() {
    ${body}
  }
  <text onPress={save}>{status}</text>
}`;

const success = fixture("success", component(`
  try {
    let writer = await import("./writer.js")
    await writer.write()
    status := 1
  } catch (error) {
    status := 2
  }
`));
const rejected = fixture("rejected", component(`
  try {
    let missing = await import("./missing.js")
    status := 1
  } catch (error) {
    status := 2
  }
`));
for (const [name, { path, result }] of Object.entries({ success, rejected })) {
  assert.ok(result.modules, JSON.stringify(result));
  assert.deepEqual(JSON.parse(createSession(path, ...options).build()), result);
  const { code } = result.modules[path];
  assert.match(code, /yield import\("\.\/(?:writer|missing)\.js"\)/);
  assert.doesNotMatch(code, /^import .*from ["']\.\/(?:writer|missing)\.js["']/m);
  writeFileSync(join(dir, name + ".mjs"), code);
}
const projection = JSON.parse(analyze(success.path, readFileSync(success.path, "utf8"), ""));
assert.deepEqual(projection.diagnostics, []);
assert.match(projection.code, /await import\("\.\/writer\.js"\)/);

function codes(source) {
  assert.ok(source.result.diagnostics, JSON.stringify(source.result));
  return source.result.diagnostics.map(d => d.code);
}
assert.ok(codes(fixture("computed", component(`
  let path = "./writer.js"
  try { let writer = await import(path) } catch (error) { return }
`))).includes("DYNAMIC_IMPORT_LITERAL"));
assert.ok(codes(fixture("equation", `
  export default component Page() {
    writer = await import("./writer.js") catch (error) => undefined
    <text>Page</text>
  }
`)).includes("DYNAMIC_IMPORT_SCOPE"));
assert.ok(codes(fixture("handler", `
  export default component Page() {
    <text onPress={() => import("./writer.js")}>Page</text>
  }
`)).includes("DYNAMIC_IMPORT_SCOPE"));
assert.ok(codes(fixture("uncaught-load", component('let writer = await import("./writer.js")')))
  .includes("UNCAUGHT_ACTION_FAILURE"));

const uncaught = fixture("uncaught-writer", component(`
  let writer = await import("./writer.js") catch (error) => undefined
  if (writer) await writer.write()
`));
const session = createSession(uncaught.path, ...options);
assert.match(JSON.stringify(session.build()), /can fail with Offline/);
assert.match(JSON.stringify(session.update(declaration, "export fn write() rejects(Busy)")), /can fail with Busy/);

const continuation = fixture("continuation", component(`
  try {
    let load = Promise.resolve().then(() => import("./writer.js"))
    let writer = await load
    await writer.write()
  } catch (error) { return }
`));
assert.ok(continuation.result.modules, JSON.stringify(continuation.result));

const runtime = new URL("../../runtime/dist/universal.js", import.meta.url).href;
const runtimePackage = new URL("../../runtime/package.json", import.meta.url).href;
const driver = join(dir, "run.mjs");
writeFileSync(driver, `
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { createApp } from ${JSON.stringify(runtime)};
import success from "./success.mjs";
import rejected from "./rejected.mjs";

const runtimeRequire = createRequire(new URL(${JSON.stringify(runtimePackage)}));
const { createRoot, flush } = await import(pathToFileURL(runtimeRequire.resolve("solid-js")));
assert.equal(globalThis.rxWrites, undefined);

for (const [main, expected] of [[success, "1"], [rejected, "2"]]) {
  const { view, dispose } = createRoot(dispose => {
    const view = main(createApp({}))();
    flush();
    return { view, dispose };
  });
  try {
    assert.equal(view.children[0].text, "0");
    await view.props.onPress();
    flush();
    assert.equal(view.children[0].text, expected);
  } finally { dispose(); }
}
assert.equal(globalThis.rxWrites, 1);
`);
execFileSync(process.execPath, ["--conditions=browser", "--conditions=development", driver], { stdio: "inherit" });
console.log("✓ actions load literal foreign modules on demand and catch rejected loads");
