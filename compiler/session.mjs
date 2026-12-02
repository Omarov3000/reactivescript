import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const binding = createRequire(import.meta.url)("./index.js");
const stamp = file => statSync(file, { bigint: true, throwIfNoEntry: false })?.ctimeNs;

/** The current module outputs of one compiler session, kept up to date from disk. */
export class FileSession {
  constructor(entry, ...options) {
    this.entry = resolve(entry);
    this.native = binding.createSession(this.entry, ...options);
    this.modules = new Map();
    this.inputs = new Map();
    this.publish(JSON.parse(this.native.build()));
  }

  publish(result) {
    const changed = new Set();
    if (result.modules) {
      for (const path of result.removed ?? []) {
        const file = resolve(path);
        this.modules.delete(file);
        changed.add(file);
      }
      for (const [file, output] of Object.entries(result.modules)) {
        this.modules.set(resolve(file), output);
        changed.add(resolve(file));
      }
    }
    this.error = result.error;
    this.diagnostics = result.diagnostics;
    for (const path of this.native.inputs()) {
      const file = resolve(path);
      if (!this.inputs.has(file)) this.inputs.set(file, stamp(file));
    }
    return changed;
  }

  update(file, source) {
    const next = stamp(file);
    return this.updateInput(file, source, next);
  }

  updateInput(file, source, next) {
    this.inputs.set(file, next);
    return this.publish(JSON.parse(this.native.update(file, source)));
  }

  /** Refresh when the caller has no file-change event. */
  refresh() {
    for (const file of this.inputs.keys()) {
      const next = stamp(file);
      if (this.inputs.get(file) === next) continue;
      this.updateInput(file, next === undefined ? null : readFileSync(file, "utf8"), next);
    }
  }
}
