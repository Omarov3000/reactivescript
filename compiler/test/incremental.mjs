// bun ./test/incremental.mjs [sequences per size] [raw timing output]
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const { app, createSession } = createRequire(import.meta.url)("../index.js");
const sequences = Number(process.argv[2] ?? 1000);
const rawTimings = process.argv[3];
const baseline = process.env.RX_BASELINE
  ? createRequire(import.meta.url)(process.env.RX_BASELINE).app
  : app;
const fixtureOut = process.env.RX_FIXTURE_OUT;
const dir = fixtureOut ? resolve(fixtureOut) : mkdtempSync(join(tmpdir(), "rx-incremental-"));
const entry = join(dir, "main.rx");
const path = (name) => join(dir, name);
const write = (name, source) => writeFileSync(path(name), source);
const options = ["dom", null, true];
const classes = ["body", "signature", "usage"];
const counts = Object.fromEntries(classes.map(kind => [kind, new Map()]));
const samples = Object.fromEntries(classes.map(kind => [kind, []]));

const timer = process.threadCpuUsage
  ? { now: () => {
    const { user, system } = process.threadCpuUsage();
    return user + system;
  }, unit: "thread CPU" }
  : { now: () => performance.now() * 1000, unit: "wall" };

function random(seed) {
  seed = Math.imul(seed, 0x9e3779b1);
  return (max) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return Math.floor(seed * max / 2 ** 32);
  };
}

function whole() {
  return JSON.parse(baseline(entry, ...options));
}

function build(session) {
  const result = JSON.parse(session.build());
  assert.deepEqual(result, whole());
  assert.ok(result.modules, JSON.stringify(result));
  return result;
}

function apply(current, change) {
  assert.ok(change.modules, JSON.stringify(change));
  for (const removed of change.removed) delete current.modules[removed];
  Object.assign(current.modules, change.modules);
  current.css = change.css;
  assert.equal(change.entry, current.entry);
}

const consumer = (key) => [
  'import { state } from "./state.rx"',
  "export component Status() {",
  `  <p>{(pending? state${key ? ".a" : ""}) ? "pending" : "ready"}</p>`,
  "}",
].join("\n");

function fixture(size, next) {
  const ids = Array.from({ length: size - 3 }, (_, i) => i);
  const last = ids.at(-1);
  const mandatory = 1 + next(Math.min(3, last - 1));
  const edges = ids.map(id => {
    const imports = id > 1 && id <= mandatory + 1 ? [1] : [];
    if (id > 3 && next(2)) {
      const dep = 2 + next(id - 2);
      imports.push(dep);
    }
    return imports;
  });
  const revision = ids.map(() => next(10000));
  const refs = ids.map(() => false);
  const source = id => [
    ...edges[id].map(dep => `import { f${dep} } from "./m${dep}.rx"`),
    `export source n${id} := ${revision[id]}`,
    `export fn f${id}(${refs[id] ? "ref " : ""}arg) => arg + ${revision[id]}`,
    ...edges[id].map(dep => `value${dep} = f${dep}(1)`),
  ].join("\n");
  for (const id of ids) write(`m${id}.rx`, source(id));
  write("fetch.js", "export async function load() { return { a: 1 }; }\n");
  write("state.rx", 'import pure { load } from "./fetch.js"\nexport source state = await load() -> { a: 0 }\n');
  write("status.rx", consumer(false));
  write("main.rx", [
    'import { Status } from "./status.rx"',
    ...ids.map(id => `import { n${id} } from "./m${id}.rx"`),
    "export default component App() {",
    `  <main><Status /><p>{${ids.map(id => `n${id}`).join(" + ")}}</p></main>`,
    "}",
  ].join("\n"));
  return { edges, last, revision, refs, source };
}

function focused() {
  // A change to the graph can renumber equal modules and remove whole outputs.
  write("p.rx", "export source p := 1\n");
  write("q.rx", "export source q := 2\n");
  const both = 'import { p } from "./p.rx"\nimport { q } from "./q.rx"\nexport default component App() {\n  <p>{p + q}</p>\n}';
  const onlyQ = 'import { q } from "./q.rx"\nexport default component App() {\n  <p>{q}</p>\n}';
  write("main.rx", both);
  const session = createSession(entry, ...options);
  const current = build(session);
  const step = (name, source) => {
    const delta = JSON.parse(session.update(name, source));
    write(name, source);
    apply(current, delta);
    assert.deepEqual(current, whole());
    return delta;
  };
  function rejectThenRecover(badSource) {
    const rejected = JSON.parse(session.update("main.rx", badSource));
    write("main.rx", badSource);
    assert.deepEqual(rejected, whole());
    assert.ok(rejected.diagnostics?.length);
    assert.deepEqual(step("main.rx", onlyQ).modules, {});
  }
  assert.deepEqual(step("main.rx", onlyQ).removed, [path("p.rx")]);
  const noOp = step("main.rx", onlyQ);
  assert.deepEqual(noOp.modules, {});
  assert.deepEqual(session.stats(), { parsed: 0, checked: 0, emitted: 0 });
  rejectThenRecover("export source");
  rejectThenRecover('import { unknown } from "./q.rx"\n' + onlyQ);
  rejectThenRecover('import { unknown } from "./missing.rx"\n' + onlyQ);

  // MO-9 reads a signature with no body, then prefers a body supplied via update.
  write("external.d.rx", "export pure fn external(arg)\n");
  const external = 'import { external } from "./external.rx"\nresult = external(1)\nexport default component App() {\n  <p>{result}</p>\n}';
  step("main.rx", external);
  step("external.d.rx", "export pure fn external(ref arg) instantiates\n");
  assert.equal(session.stats().parsed, 1);
  step("external.rx", "export fn external(arg) => arg + 3\n");
  assert.ok(session.inputs().includes(path("external.d.rx")));
  rmSync(path("external.rx"));
  apply(current, JSON.parse(session.update("external.rx", null)));
  assert.deepEqual(current, whole());

  // Adding an earlier stylesheet only changes the module that contains it.
  function view(name, styles) {
    return [
      `export component ${name}() {`,
      ...styles.map(color => `  <style>div { color: ${color} }</style>`),
      "  <div>item</div>",
      "}",
    ].join("\n");
  }
  write("a.rx", view("A", []));
  write("b.rx", view("B", ["blue"]));
  step("main.rx", 'import { A } from "./a.rx"\nimport { B } from "./b.rx"\nexport default component App() {\n  <main><A /><B /></main>\n}');
  assert.deepEqual(Object.keys(step("a.rx", view("A", ["red"])).modules), [path("a.rx")]);
  assert.equal(session.stats().emitted, 1);
  step("b.rx", view("B", ["orange"]));

  // Either importer can keep the dependency's lowering context unchanged.
  write("fetch.js", "export async function load() { return { a: 1 }; }\n");
  write("state.rx", 'import pure { load } from "./fetch.js"\nexport source state = await load() -> { a: 0 }\n');
  const second = (keyed) => consumer(keyed)
    .replace("component Status", "component Second")
    .replace("import { state }", "import { state as observed }")
    .replace("pending? state", "pending? observed");
  write("status.rx", consumer(true));
  write("second.rx", second(true));
  step("main.rx", 'import { Status } from "./status.rx"\nimport { Second } from "./second.rx"\nexport default component App() {\n  <main><Status /><Second /></main>\n}');
  assert.deepEqual(Object.keys(step("status.rx", consumer(false)).modules), [path("status.rx")]);
  assert.equal(session.stats().emitted, 1);
  assert.deepEqual(Object.keys(step("second.rx", second(false)).modules).sort(), [path("second.rx"), path("state.rx")]);
  assert.equal(session.stats().emitted, 2);
  console.log("focused graph / no-op / diagnostics / MO-9 / CSS / usage cutoff parity passed");
}

function pilot(root) {
  const load = file => readFileSync(join(root, file), "utf8");
  const counter = load("counter.rx");
  const helper = load("double.rx");
  write("main.rx", counter);
  write("double.rx", helper);
  const session = createSession(entry, ...options);
  const current = build(session);
  for (let edit = 1; edit <= 200; edit++) {
    const [file, text] = edit % 2
      ? ["double.rx", helper.replace("* 2", `* ${edit + 2}`)]
      : ["main.rx", counter.replace("count := 0", `count := ${edit}`)];
    assert.notEqual(text, edit % 2 ? helper : counter);
    write(file, text);
    const change = JSON.parse(session.update(file, text));
    apply(current, change);
    assert.deepEqual(current, whole());
    assert.deepEqual(Object.keys(change.modules), [path(file)]);
  }
  console.log("pilot modules=2 edits=200 mismatches=0");
}

function run(size, seed) {
  const next = random(seed);
  const { edges, last, revision, refs, source } = fixture(size, next);
  const session = createSession(entry, ...options);
  const current = build(session);
  let keyed = false;
  let edits = 0;
  const steps = [...classes, ...Array.from({ length: 5 }, () => classes[next(classes.length)])];
  // Shuffle the guaranteed edit classes together with the random steps.
  for (let i = steps.length - 1; i > 0; i--) {
    const j = next(i + 1);
    [steps[i], steps[j]] = [steps[j], steps[i]];
  }
  for (const kind of steps) {
    let name, contents, expected;
    if (kind === "usage") {
      keyed = !keyed;
      name = "status.rx";
      contents = consumer(keyed);
      expected = [name, "state.rx"];
    } else if (kind === "body") {
      const id = next(2) ? 0 : last;
      revision[id] += 1 + next(10000);
      name = `m${id}.rx`;
      contents = source(id);
      expected = [name];
    } else {
      refs[1] = !refs[1];
      name = "m1.rx";
      contents = source(1);
      expected = [name, ...edges.flatMap((deps, id) => deps.includes(1) ? [`m${id}.rx`] : [])];
    }
    write(name, contents);
    let delta, full, incremental, monolith;
    const inc = () => {
      const start = timer.now();
      delta = session.update(path(name), contents);
      incremental = (timer.now() - start) / 1000;
    };
    const base = () => {
      const start = timer.now();
      full = app(entry, ...options);
      monolith = (timer.now() - start) / 1000;
    };
    if ((seed + edits) % 4 < 2) { inc(); base(); } else { base(); inc(); }
    const change = JSON.parse(delta);
    apply(current, change);
    assert.deepEqual(current, JSON.parse(baseline === app ? full : baseline(entry, ...options)), `${size} modules, seed ${seed}, edit ${edits} (${kind})`);
    const stats = session.stats();
    assert.equal(stats.emitted, expected.length, `${size} modules, seed ${seed}, edit ${edits} (${kind})`);
    assert.equal(stats.parsed, 1);
    assert.equal(stats.checked, kind === "signature" ? expected.length : 1);
    assert.deepEqual(Object.keys(change.modules).sort(), expected.map(path).sort());
    if (kind === "usage") assert.ok(current.modules[path("state.rx")].code.includes(`structured: ${keyed}`));
    const histogram = counts[kind];
    histogram.set(stats.emitted, (histogram.get(stats.emitted) ?? 0) + 1);
    if (size === 50) samples[kind].push([incremental, monolith]);
    edits++;
  }
  return edits;
}

function stats(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const quantile = p => sorted[Math.ceil(sorted.length * p) - 1].toFixed(3);
  return `${quantile(0.5)}/${quantile(0.9)}`;
}

if (fixtureOut) {
  mkdirSync(dir, { recursive: true });
  fixture(50, random(1));
  process.exit(0);
}

try {
  if (process.env.RX_PILOT) pilot(process.env.RX_PILOT);
  focused();
  for (const size of [10, 50]) {
    let edits = 0;
    for (let seed = 1; seed <= sequences; seed++) edits += run(size, seed);
    console.log(`modules=${size} sequences=${sequences} edits=${edits} mismatches=0`);
  }
  for (const kind of classes) {
    const histogram = [...counts[kind]].sort(([a], [b]) => a - b).map(([emitted, edits]) => `${emitted}:${edits}`).join(",");
    console.log(`edit=${kind} emit_count:frequency=${histogram}`);
  }
  for (const [kind, pairs] of [...Object.entries(samples), ["all", Object.values(samples).flat()]]) {
    console.log(`modules=50 edit=${kind} n=${pairs.length} ${timer.unit}_ms p50/p90 incremental=${stats(pairs.map(([n]) => n))} app=${stats(pairs.map(([, n]) => n))}`);
  }
  if (rawTimings) writeFileSync(rawTimings, JSON.stringify({ timer: timer.unit, samples }));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
