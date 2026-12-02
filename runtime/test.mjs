// The built package as an app takes it (after `npm run build`, and the compiler's Node-API build in ../compiler): the
// browser build (the `browser` condition) and the server build (`node`) export the runtime, and a program compiled
// for ssr by the crate renders on the server build over the Solid release this package names.
// Usage: node test.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = path.join(here, ".test"); rmSync(tmp, { recursive: true, force: true }); mkdirSync(path.join(tmp, "node_modules/@reactivescript"), { recursive: true });
symlinkSync(here, path.join(tmp, "node_modules/@reactivescript/runtime"));
for (const d of ["solid-js", "@solidjs"]) symlinkSync(path.join(here, "node_modules", d), path.join(tmp, "node_modules", d));
let fail = 0;
const check = (name, ok, detail = "") => { if (!ok) fail++; console.log(`${ok ? "✓" : "✗"} ${name}${detail ? `: ${detail}` : ""}`); };
try {
  execFileSync(process.execPath, ["--conditions=browser", "--conditions=development", "conformance.mjs"], { cwd: here, stdio: "inherit" });
  execFileSync(process.execPath, ["--conditions=browser", "--conditions=development", "stream-regression.mjs"], { cwd: here, stdio: "inherit" });
  const probe = `import("@reactivescript/runtime").then(m => console.log(Object.keys(m).sort().join(",")))`;
  for (const [cond, build] of [["browser", "web"], ["node", "server"]]) {
    const keys = execFileSync(process.execPath, ["--conditions=" + cond, "--input-type=module", "-e", probe], { cwd: tmp }).toString().trim();
    check(`${build} build (${cond})`, keys.includes("createApp"), keys);
  }
  const universal = execFileSync(process.execPath, ["--conditions=browser", "--input-type=module", "-e",
    'import("@reactivescript/runtime/universal").then(m => console.log(typeof m.createApp))'], { cwd: tmp }).toString().trim();
  check("universal entry exports createApp", universal === "function", universal);
  check("universal runtime has no web renderer imports", !readFileSync(path.join(here, "dist/universal.js"), "utf8").includes("@solidjs/web"));
  const { app: compile } = createRequire(import.meta.url)("../compiler/index.js");
  const counterFile = path.join(tmp, "host-counter.rx");
  writeFileSync(counterFile, `
export default component Counter() {
  source count := 0
  <text onPress={() => { count := count + 1 }}>{count} × 2 = {count * 2}</text>
}
`);
  const counter = JSON.parse(compile(counterFile, "universal", new URL("./recording-host.mjs", import.meta.url).href, true));
  writeFileSync(path.join(tmp, "host-counter.mjs"), counter.modules[counterFile].code);
  writeFileSync(path.join(tmp, "host-test.mjs"), `
import assert from "node:assert/strict";
import { createRoot, flush } from "solid-js";
import { createApp } from "@reactivescript/runtime/universal";
import { calls } from ${JSON.stringify(new URL("./recording-host.mjs", import.meta.url).href)};
import main from "./host-counter.mjs";
assert.equal(typeof globalThis.document, "undefined");
const app = createApp({});
createRoot(dispose => {
  try {
    const text = main(app)();
    flush();
    const node = text.children[0];
    assert.equal(node.text, "0 × 2 = 0");
    calls.length = 0;
    text.props.onPress();
    flush();
    assert.equal(text.children[0], node);
    assert.equal(node.text, "1 × 2 = 2");
    assert.deepEqual(calls, ["replaceText"]);
  } finally { dispose(); }
});
`);
  execFileSync(process.execPath, ["--conditions=browser", "host-test.mjs"], { cwd: tmp, stdio: "inherit" });
  check("universal interpolation retains its text node on a recording host", true);
  const out = JSON.parse(compile(path.resolve(here, "../examples/todo.rx"), "ssr"));
  writeFileSync(path.join(tmp, "todo.mjs"), Object.values(out.modules)[0].code);
  writeFileSync(path.join(tmp, "ssr.mjs"), `import main from "./todo.mjs";\nimport { createApp } from "@reactivescript/runtime";\nconst app = createApp(); let html = "";\napp.stream(main(app), { write: s => { html += s; }, end: () => console.log(html) });\n`);
  const html = execFileSync(process.execPath, ["ssr.mjs"], { cwd: tmp }).toString();
  check("todo.rx rendered on the server build", /<main _hk=[^>]*>.*0<!--\/--> left/.test(html), html.slice(0, 120));
} finally { rmSync(tmp, { recursive: true, force: true }); }
process.exit(fail ? 1 : 0);
