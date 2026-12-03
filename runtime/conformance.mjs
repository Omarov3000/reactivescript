import assert from "node:assert/strict";
import { DEV, For, Loading, createMemo, createRoot, flush } from "solid-js";
import { createApp } from "./dist/web.js";

const check = process.argv[2];
if (!check || check === "row-write") {
  for (const changedKey of [false, true]) {
    let listRuns = 0;
    let fieldRuns = 0;
    let unchangedRuns = 0;
    const { dispose, view, write } = createRoot(dispose => {
      const app = createApp({});
      const [rows, write] = app.source("rows", Array.from({ length: 1_000 }, (_, id) => ({ id, value: 0, label: "same" })), false, "id");
      const view = For({
        get each() { listRuns++; return rows(); },
        keyed: row => row.id,
        children: row => ({
          row,
          value: createMemo(() => { fieldRuns++; return row().value; }),
          label: createMemo(() => { unchangedRuns++; return row().label; }),
        }),
      });
      return { dispose, view, write };
    });
    try {
      const before = view()[500];
      assert.equal(before.value(), 0);
      assert.equal(before.label(), "same");
      listRuns = fieldRuns = unchangedRuns = 0;
      write.path([500], { id: changedKey ? 1001 : 500, value: 1, label: "same" });
      flush();
      const after = view()[500];
      assert.equal(after.value(), 1);
      assert.equal(after.label(), "same");
      assert.equal(after.row().id, changedKey ? 1001 : 500);
      if (changedKey) {
        assert.ok(listRuns > 0, "a changed key updates list membership");
        assert.notEqual(after, before);
      } else {
        assert.equal(listRuns, 0, "same-key path write must keep the list quiet");
        assert.equal(fieldRuns, 1);
        assert.equal(unchangedRuns, 0);
        assert.equal(after, before);
      }
    } finally { dispose(); }
  }
  console.log("✓ keyed slot writes notify a changed field or changed membership");
}

if (!check || check === "event") {
  const { dispose, send, enable } = createRoot(dispose => {
    const app = createApp({});
    const [disabled, write] = app.source("disabled", true);
    const send = app.event(() => app.snapshot(disabled) ? undefined : function (input) {
      assert.equal(this, receiver);
      return input;
    });
    return { dispose, send, enable: () => write.set(false) };
  });
  const receiver = {};
  try {
    assert.equal(send.call(receiver, 1), undefined);
    enable();
    flush();
    assert.equal(send.call(receiver, 2), 2);
  } finally { dispose(); }
  console.log("✓ an installed event dispatch selects the current handler");
}

if (!check || check === "aria") {
  const app = createApp({});
  assert.equal(app.aria(true), "true");
  assert.equal(app.aria(false), "false");
  assert.equal(app.aria(undefined), undefined);
  assert.equal(app.aria("mixed"), "mixed");
  console.log("✓ ARIA boolean values remain explicit true and false tokens");
}

if (!check || check === "foreign") {
  const { dispose, invoke, argument } = createRoot(dispose => {
    const app = createApp({});
    const calls = [];
    const client = new Proxy({}, {
      get(_target, key) {
        assert.equal(key, "call", "do not probe the foreign handle");
        return function (value) {
          assert.equal(this, client);
          calls.push(structuredClone(value));
        };
      },
    });
    const [field] = app.source("field", { value: 1 });
    const context = app.context("data", null);
    app.provide(context, { get: () => ({ client, reactiveField: field() }) });
    const owner = app.owner();
    const record = () => app.useGet(context, owner, "Child");
    const invoke = app.action(function* () {
      app.read(record).client.call(app.snapshot(() => app.read(record).reactiveField));
    });
    return { dispose, invoke, argument: calls };
  });
  try {
    await invoke();
    assert.deepEqual(argument, [{ value: 1 }]);
  } finally { dispose(); }
  console.log("✓ imperative context paths preserve the foreign receiver and snapshot the argument");
}

if (!check || check === "components") {
  const readView = value => {
    while (typeof value === "function") value = value();
    return value;
  };
  const { dispose, app, view, add, first, second, missing, Card } = createRoot(dispose => {
    const app = createApp({});
    const label = app.context("label", null);
    const absent = app.context("absent", null);
    app.provide(label, { value: "card" });
    const Card = app.componentValue(() => {
      const [count, write] = app.source("count", 0);
      return { label: app.useGet(label, app.owner(), "Card"), count, increment: () => write.set(n => n + 1) };
    }, "Card");
    const first = app.ComponentValue({ $component: Card });
    const second = app.ComponentValue({ $component: Card });
    const missing = app.componentValue(() => app.useGet(absent, app.owner(), "Missing"), "Missing");
    const [rows, write] = app.source("rows", [{ id: 1, view: Card }]);
    const view = For({
      get each() { return rows(); },
      keyed: row => row.id,
      children: row => app.ComponentValue({ get $component() { return row().view; } }),
    });
    return { dispose, app, view, add: () => write.set(old => [...old, { id: 2, view: Card }]), first, second, missing, Card };
  });
  try {
    const card = readView(first);
    card.increment();
    const row = readView(view()[0]);
    row.increment();
    flush();
    assert.equal(card.label, "card");
    assert.equal(card.count(), 1);
    assert.equal(readView(second).count(), 0);
    add();
    flush();
    assert.equal(view().length, 2);
    assert.equal(readView(view()[0]), row);
    assert.equal(row.count(), 1);
    assert.equal(readView(view()[1]).count(), 0);
    assert.throws(Card, /COMPONENT_AS_VALUE/);
    assert.throws(() => readView(app.ComponentValue({ $component: missing })), error => {
      assert.match(error.message, /CONTEXT_NOT_FOUND.*<Missing>.*absent/);
      assert.equal((error.cause ?? error).code, "CONTEXT_NOT_FOUND");
      return true;
    });
  } finally { dispose(); }
  console.log("✓ component values create independent regions, preserve keyed rows and resolve site context");
}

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
