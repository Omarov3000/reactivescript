import assert from "node:assert/strict";
import { DEV, For, Loading, createMemo, createRoot, flush } from "solid-js";
import { createApp } from "./dist/web.js";

const check = process.argv[2];
if (!check || check === "keyed") {
  for (const project of [rows => rows, rows => Array.from(rows)]) {
    let mounts = 0;
    const readers = [];
    const originals = Array.from({ length: 100 }, (_, id) => ({ id, x: 0 }));
    const { dispose, view, write } = createRoot(dispose => {
      const app = createApp({});
      const [state, write] = app.source("state", { rows: originals });
      const rows = app.keyed("rows", "id", () => project(state().rows));
      const view = For({
        get each() { return rows(); },
        keyed: row => row.id,
        children: row => {
          mounts++;
          return { x: createMemo(() => { readers.push(row().id); return row().x; }), node: {} };
        },
      });
      return { dispose, view, write };
    });
    try {
      const before = view().map(row => row.node);
      assert.deepEqual(view().map(row => row.x()), originals.map(() => 0));
      readers.length = 0;
      const records = originals.slice();
      records[50] = { id: 50, x: 1 };
      write.set({ rows: records });
      flush();
      const after = view();
      assert.equal(after[50].x(), 1);
      after.forEach((row, id) => assert.equal(row.node, before[id]));
      assert.equal(mounts, 100, "same-key replacement must not mount a row");
      assert.deepEqual(readers, [50], "only the replaced row's reader runs");
      readers.length = 0;
      write.path(["rows", 50, "x"], 2);
      flush();
      assert.equal(view()[50].x(), 2, "an in-place field write must reach the row");
      assert.deepEqual(readers, [50]);
      assert.equal(mounts, 100);
    } finally { dispose(); }
  }
  console.log("✓ keyed For preserves 100 row nodes and only runs the changed row reader");
}

if (!check || check === "awaited") {
  let mounts = 0;
  let publish;
  function answers() {
    return new Promise(resolve => { publish = resolve; });
  }
  const { dispose, refresh, view } = createRoot(dispose => {
    const app = createApp({});
    const rows = app.keyed("rows", "id", answers);
    const view = Loading({
      fallback: [],
      get children() {
        return For({
          get each() { return rows(); },
          keyed: row => row.id,
          children: row => { mounts++; return { row, node: {} }; },
        });
      },
    });
    return { dispose, refresh: () => app.refresh("rows", rows), view };
  });
  async function land(x) {
    publish([{ id: 1, x }]);
    await Promise.resolve();
    flush();
  }
  try {
    assert.deepEqual(view(), []);
    await land(1);
    const before = view()[0];
    assert.equal(before.row().x, 1);
    refresh();
    flush();
    await land(2);
    const after = view()[0];
    assert.equal(after.row().x, 2);
    assert.equal(after.node, before.node);
    assert.equal(mounts, 1);
  } finally { dispose(); }
  console.log("✓ keyed For retains an awaited row on the next answer");
}

if (!check || check === "snapshot") {
  const app = createApp({});
  const original = [{ value: 0 }, { value: 1 }];
  const [state, write] = app.source("state", original);
  const library = value => { structuredClone(value); return value; };
  const before = library(app.snapshot(state));
  write.path([0, "value"], 2);
  flush();
  const after = library(app.snapshot(state));
  assert.equal(before[0].value, 0);
  assert.equal(after[0].value, 2);
  assert.equal(after[1], before[1]);

  let release;
  const held = new Promise(resolve => { release = resolve; });
  const writeWhileHeld = app.action(function* () {
    write.set([{ value: 3 }, original[1], { value: 4 }]);
    yield held;
  });
  const readWhileHeld = app.action(function* () { return library(app.snapshot(state)); });
  const writing = writeWhileHeld();
  try {
    flush();
    const during = await readWhileHeld();
    assert.deepEqual(during, after, "imperative snapshots must see the same frame as imperative reads");
    assert.equal(during[1], after[1]);
  } finally {
    release();
    await writing;
    flush();
  }
  console.log("✓ imperative snapshots are cloneable and share unchanged rows");
}

if (!check || check === "names") {
  const names = new Set();
  const { onGraph, onOwner } = DEV.hooks;
  DEV.hooks.onGraph = (node, owner) => {
    onGraph?.(node, owner);
    names.add(node._name);
  };
  DEV.hooks.onOwner = node => {
    onOwner?.(node);
    names.add(node._name);
  };
  try {
    createRoot(dispose => {
      try {
        const app = createApp({});
        const [count] = app.source("count", 1);
        const doubled = app.memo("doubled", () => count() * 2);
        const rows = app.keyed("rows", "id", () => [{ id: doubled() }]);
        assert.equal(rows()[0].id, 2);
      } finally { dispose(); }
    });
    for (const name of ["count", "doubled", "rows"]) {
      assert.ok(names.has(name), `missing Solid graph name ${name}`);
    }
  } finally {
    DEV.hooks.onGraph = onGraph;
    DEV.hooks.onOwner = onOwner;
  }
  console.log("✓ Solid graph names include count, doubled and rows");
}
