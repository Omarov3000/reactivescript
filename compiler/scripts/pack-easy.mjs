// After both fork builds, run this inside the machine-locked pack and install.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const stage = process.argv[2];
if (!stage) throw new Error("Usage: node pack-easy.mjs <packed package directory>");
const fork = fileURLToPath(new URL("../../", import.meta.url));
const compilerFiles = [
  "index.js", "index.d.ts", "compiler.darwin-arm64.node",
  "vite.mjs", "vite.d.mts", "session.mjs", "session.d.mts",
].map(name => join("compiler", name));
const runtimeDist = join(fork, "runtime", "dist");
const runtimeFiles = readdirSync(runtimeDist, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => relative(fork, join(entry.parentPath, entry.name)));
const dependencies = ["dependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta"];
const compilerManifest = ["name", "version", "main", "types", "exports", ...dependencies];
const runtimeManifest = ["name", "version", "type", "sideEffects", "exports", "files", ...dependencies];
const artifacts = new Map([...compilerFiles, ...runtimeFiles].sort()
  .map(file => [file, readFileSync(join(fork, file))]));
for (const [name, keys] of [["compiler", compilerManifest], ["runtime", runtimeManifest]]) {
  const file = join(name, "package.json");
  const source = JSON.parse(readFileSync(join(fork, file), "utf8"));
  const manifest = Object.fromEntries(keys.map(key => [key, source[key]]));
  artifacts.set(file, Buffer.from(JSON.stringify(manifest, null, 2)));
}

const hash = createHash("sha256");
for (const [file, content] of artifacts) {
  hash.update(JSON.stringify([file, content.length])).update(content);
}
const buildStamp = hash.digest("hex");
for (const [name, content] of artifacts) {
  const target = resolve(stage, name);
  let suffix = "";
  if (name === "compiler/index.js") {
    suffix = `\nmodule.exports.buildStamp = ${JSON.stringify(buildStamp)};\n`;
  } else if (name === "compiler/index.d.ts" || /^runtime\/dist\/(web|server|universal)\.d\.ts$/.test(name)) {
    suffix = "\nexport declare const buildStamp: string;\n";
  } else if (/^runtime\/dist\/(web|server|universal)\.js$/.test(name)) {
    suffix = `\nexport const buildStamp = ${JSON.stringify(buildStamp)};\n`;
  }
  mkdirSync(dirname(target), { recursive: true });
  const packed = name.endsWith("/package.json")
    ? JSON.stringify({ ...JSON.parse(content), reactiveScriptBuild: buildStamp }, null, 2) + "\n"
    : suffix ? Buffer.concat([content, Buffer.from(suffix)]) : content;
  writeFileSync(target + ".rx22", packed);
  renameSync(target + ".rx22", target);
}
console.log("ReactiveScript build " + buildStamp);
