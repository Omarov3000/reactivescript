// ReactiveScript's front end for @solidjs/vite-plugin. The plugin loads it from `@reactivescript/compiler/vite` when
// the project has the package, so `solid()` compiles `.rx` with no option; `solid({ frontends: { ".rx": rx() } })`
// names it explicitly.
//
// The crate (its Node-API build, `src/node.rs`: what `rxc app` does) already hands each module to Solid's compiler
// (spec/11 CP-1), so a `.rx` module comes back as Solid's output for the environment's `generate`, with its source map onto the `.rx` and
// its own stylesheet. Solid's plugin then takes it the way it takes lowered `.tsrx`: primitive
// names, `lazy()`, the HMR refresh pass, server functions (12 SF-7a), the stylesheet as a CSS module.
//
// Entries find themselves. A default component is an executable entry. A plain JavaScript import of a named
// component gets a factory over the runtime so its caller can supply props. An `.rx` dependency is a module factory
// (09 MO-1b). One compiler session per entry and target (CP-2) checks the graph and publishes changed modules.
// The crate's output imports its dependencies as `./x.rx?rx-dep`, and a dependency is served from the session
// of a program that contains it. A module several programs share is one module: its instance is keyed by its factory
// (11 CP-4b `module`), not by its place in a program.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FileSession } from "./session.mjs";
import compiler from "./index.js";

const DEP = "rx-dep";
// the page each code points to: the package's copy (scripts/guide.mjs), else the repository's
const GUIDE = [path.join(path.dirname(fileURLToPath(import.meta.url)), "guide/diagnostics.md"), path.join(path.dirname(fileURLToPath(import.meta.url)), "../guide/diagnostics.md")].find(existsSync)
  ?? "https://github.com/solidjs/reactivescript/blob/main/guide/diagnostics.md";
const at = d => d.range ? `${d.range.start.line}:${d.range.start.column + 1}` : `${d.line}`;
/** The diagnostics as `rxc check` prints them, then, once per code, where its fix is explained. */
const report = ds => [
  ...ds.map(d => `${d.file}:${at(d)}: error ${d.code} [${d.rule}] ${d.msg}`),
  "",
  ...[...new Set(ds.map(d => d.code))].map(c => `${c}: why, and the fix — ${GUIDE}#${c.toLowerCase()}`),
].join("\n");
const isDep = moduleId => new URLSearchParams(moduleId.split("?")[1] ?? "").has(DEP);
// `import __m0 from "./catalog.rx";` → `"./catalog.rx?rx-dep"` (one line each: the module's map is by line, CP-1c)
const tagDeps = code => code.replace(/^(import \w+ from ")(\.{1,2}\/[^"?]*\.rx)(";?)$/gm, `$1$2?${DEP}$3`);

const RX_IMPORT = /^import\b[^"']*?\bfrom\s+(["'])(\.{1,2}\/[^"'?]*\.rx)\1/gm;
/** The `.rx` files under `root` from which `file` is reached by imports: first those no other `.rx` file imports. */
function entriesOf(file, root) {
  const importers = new Map();
  const walk = dir => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".rx")) for (const [, , spec] of readFileSync(p, "utf8").matchAll(RX_IMPORT)) {
        const dep = path.resolve(path.dirname(p), spec);
        importers.set(dep, [...(importers.get(dep) ?? []), p]);
      }
    }
  };
  walk(root);
  const seen = new Set([file]);
  for (const f of seen) for (const i of importers.get(f) ?? []) seen.add(i);
  seen.delete(file);
  const top = f => !importers.has(f);
  return [...seen].sort().sort((a, b) => top(b) - top(a));
}

/** @returns {import("@solidjs/vite-plugin").Frontend} */
export default function rx() {
  const targets = new Map();
  const clientTargets = new Set();
  const cssReads = new Set();

  function program(entries, entry, options, hot) {
    let session = entries.get(entry);
    if (!session) {
      session = new FileSession(entry, ...options);
      entries.set(entry, session);
    } else if (!hot) session.refresh();
    return session;
  }

  function namedProgram(entries, file, options, hot) {
    const entry = `${file}.vite-entry.rx`;
    const session = program(entries, entry, options, hot);
    if (!session.modules.has(file)) {
      session.update(entry, `import {} from ${JSON.stringify("./" + path.basename(file))}`);
    }
    return session;
  }

  function containing(entries, file, options, root, hot) {
    for (const session of entries.values()) {
      if (!session.inputs.has(file)) continue;
      if (!hot) session.refresh();
      if (session.modules.has(file) || session.error || session.diagnostics) return session;
    }
    // the entry's compile was skipped (Vitest's `fsModuleCache` served it), so find the program from the files
    let failed;
    for (const entry of entriesOf(file, root)) {
      const session = program(entries, entry, options, hot);
      if (session.modules.has(file)) return session;
      if (!failed && session.inputs.has(file) && (session.error || session.diagnostics)) failed = session;
    }
    if (failed) return failed;
    throw new Error(`${file} is imported as an .rx dependency, but no program under ${root} contains it`);
  }

  return {
    compile(source, { id, moduleId, ssr, root, solid, addWatchFile, hot }) {
      const file = path.resolve(id);
      const target = solid.generate === "ssr" ? "ssr" : solid.generate === "universal" ? "universal" : "dom";
      const moduleName = solid.moduleName ?? "@solidjs/web";
      // 08 CN-3d: a client-only build (no SSR, nothing hydrates) has nothing to show on a first load nothing holds
      const spa = target === "dom" && solid.hydratable === false;
      const options = [target, moduleName, spa];
      const key = JSON.stringify(options);
      let entries = targets.get(key);
      if (!entries) targets.set(key, entries = new Map());
      if (!ssr) clientTargets.add(entries);
      // Solid reads the edited module's CSS after the hook using a plain id, including for a dependency.
      const cssRead = !ssr && hot === undefined && cssReads.delete(file);
      let names = [];
      if (!cssRead && !isDep(moduleId)) {
        try {
          const components = JSON.parse(compiler.parse(source, file)).decls
            .flatMap(decl => decl.Component ? [decl.Component] : []);
          if (!components.some(component => component.is_default)) {
            names = components.filter(component => component.exported).map(component => component.name);
          }
        } catch {
          // The session reports syntax errors with mapped positions and hints.
        }
      }
      const session = cssRead
        ? entries.get(file) ?? [...entries.values()].find(session => session.inputs.has(file))
        : isDep(moduleId)
          ? containing(entries, file, options, path.resolve(root ?? process.cwd()), hot)
          : names.length ? namedProgram(entries, file, options, hot) : program(entries, file, options, hot);
      if (!session) return null;
      if (!cssRead && (!hot || session.entry === file)) {
        for (const [input, stamp] of session.inputs) {
          if (input === file) continue;
          // In dev, emitted dependencies have their own Vite graph nodes; declarations need a watched node.
          if (!hot || (stamp !== undefined && input.endsWith(".rx") && !session.modules.has(input))) addWatchFile(input);
        }
      }
      if (session.diagnostics) throw new Error(report(session.diagnostics));
      if (session.error) throw new Error(session.error);
      const m = session.modules.get(file);
      if (cssRead && !m) return null;
      if (!m) throw new Error(`Missing compiled module for ${file}`);
      // CSS-4: each module links its own stylesheet, so a module several programs share links it once
      const wrappers = names.map(name => `export const ${name} = app => props => app.module(module, module)[${JSON.stringify(name)}](props);`);
      return { code: [tagDeps(m.code), ...wrappers].join("\n"), map: m.map, css: m.css ?? "" };
    },

    async hotUpdate({ file, modules, read }) {
      file = path.resolve(file);
      cssReads.add(file);
      const sessions = [...clientTargets].flatMap(entries => [...entries.values()])
        .filter(session => session.inputs.has(file));
      if (!sessions.length) return;
      let source;
      try {
        source = await read();
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        source = null;
      }
      const changed = new Set();
      for (const session of sessions) {
        const failed = session.error || session.diagnostics;
        for (const module of session.update(file, source)) changed.add(module);
        if (failed || session.error || session.diagnostics) changed.add(file);
      }

      const picked = new Set(modules.filter(module => module.file && changed.has(path.resolve(module.file))));
      changed.delete(file);
      if (changed.size) {
        // A usage or signature edit can also change files at other nodes of the loaded RX graph.
        const linked = new Set(modules);
        for (const module of linked) {
          if (module.file && changed.has(path.resolve(module.file))) picked.add(module);
          for (const adjacent of [...module.importers, ...module.importedModules]) {
            if (adjacent.file?.endsWith(".rx")) linked.add(adjacent);
          }
        }
      }
      return [...picked];
    },
  };
}
