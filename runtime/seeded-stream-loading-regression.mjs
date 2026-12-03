import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const { app: compile } = require("../compiler/index.js");
const { chromium } = require("playwright");
const runtime = fileURLToPath(new URL("./dist/web.js", import.meta.url));
const modules = fileURLToPath(new URL("./node_modules", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "rx-seeded-stream-loading-"));
const entry = join(dir, "main.rx");
writeFileSync(join(dir, "probe.mjs"), `
export const keys = [];
const waiting = new Map();
export function live(key) {
  keys.push(key);
  return { [Symbol.asyncIterator]() { return {
    next: () => new Promise(resolve => waiting.set(key, resolve)),
    return: async () => ({ done: true }),
  }; } };
}
export function push(key, value) {
  const receive = waiting.get(key);
  if (!receive) throw new Error("No waiting stream: " + key);
  waiting.delete(key);
  receive({ done: false, value: [value] });
}
`);

// Run directly with Playwright and a local Chromium, using CHROMIUM when it
// differs from Playwright's installed browser.
function source(second) {
  return `
import pure { live } from "./probe.mjs"
component Label(props: { text: string }) {
  source tip: HTMLElement | undefined := undefined
  action capture(node: HTMLElement) { tip := node }
  <button aria-label={props.text}>Open</button>
  <span ref={capture}>{props.text}</span>
}
component Row(props: { slot: string; requery: boolean }) {
  source started := false
  effect () { if (props.requery) { started := true } }
  <section data-row={props.slot}>
    <button data-change={props.slot} onClick={() => { started := true }}>Requery</button>
    {loading fallback { <p>Loading</p> } {
      rows = await* live(props.slot + (started ? ":actual" : ":seed")) -> [] catch (error) => ["Failed"]
      text = rows[0] ?? "Preparing"
      <Label text={text} />
    }}
  </section>
}
export default component Probe() {
  source mounted := false
  effect () { mounted := true }
  if mounted {
    <Row slot="first" requery={true} />
    ${second ? '<Row slot="second" requery={false} />' : ''}
  }
}
`;
}

function resolveSolid() {
  return {
    name: "solid-version",
    setup(build) {
      build.onResolve({ filter: /^(?:solid-js|@solidjs\/(?:web|signals))(?:\/|$)/ }, args => {
        if (args.pluginData) return;
        return build.resolve(args.path, {
          kind: args.kind, resolveDir: process.env.RX_SOLID_RESOLVE_DIR, pluginData: true,
        });
      });
    },
  };
}

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
try {
  for (const second of [false, true]) {
    writeFileSync(entry, source(second));
    const result = JSON.parse(compile(entry, "dom", null, true));
    assert.ok(result.modules, JSON.stringify(result.diagnostics ?? result));
    writeFileSync(join(dir, "compiled.mjs"), result.modules[entry].code);
    const bundled = await build({
      stdin: {
        resolveDir: dir,
        contents: `
import main from "./compiled.mjs";
import { keys, push } from "./probe.mjs";
import { createApp, flush } from ${JSON.stringify(runtime)};
const app = createApp({ root: document.getElementById("root") });
app.mount(main(app));
flush();
globalThis.probe = { keys, push, flush, screen: () => Object.fromEntries(
  [...document.querySelectorAll("[data-row]")].map(row => [
    row.getAttribute("data-row"), row.querySelector("span")?.textContent ?? row.textContent
  ])
) };
`,
      },
      bundle: true, write: false, platform: "browser", format: "iife",
      conditions: ["development", "browser"], nodePaths: [modules],
      plugins: process.env.RX_SOLID_RESOLVE_DIR ? [resolveSolid()] : [],
    });
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await page.setContent('<div id="root"></div>');
      await page.addScriptTag({ content: bundled.outputFiles[0].text });
      const initial = await page.evaluate(() => ({
        keys: globalThis.probe.keys, screen: globalThis.probe.screen(),
      }));
      assert.ok(initial.keys.includes("first:actual"), JSON.stringify(initial));
      assert.deepEqual(initial.screen, second
        ? { first: "Preparing", second: "Preparing" }
        : { first: "Preparing" });

      if (second) {
        await page.locator('[data-change="second"]').click({ timeout: 2000 });
        const keys = await page.evaluate(() => { globalThis.probe.flush(); return globalThis.probe.keys; });
        assert.ok(keys.includes("second:actual"), JSON.stringify(keys));
        await page.evaluate(() => globalThis.probe.push("second:actual", "Retry"));
        const after = await page.evaluate(() => { globalThis.probe.flush(); return globalThis.probe.screen(); });
        assert.deepEqual(after, { first: "Preparing", second: "Retry" });
      }
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
console.log("✓ seeded content stays on screen and a separately triggered stream answer can display");
