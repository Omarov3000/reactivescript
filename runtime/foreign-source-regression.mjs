import assert from "node:assert/strict";
import { createRoot, flush } from "solid-js";
import { createApp } from "./dist/web.js";

class Document {
  #text;
  constructor(text) { this.#text = text; }
  toJSON() { return { text: this.#text }; }
}

const errors = [];
for (const [name, run] of [
  ["root Map", app => {
    const map = new Map([["key", "value"]]);
    const [value] = app.source("map", map);
    const color = value().get("key");
    assert.equal(color, "value");
    assert.equal(value(), map);
  }],
  ["nested document after whole write", app => {
    const doc = new Document("edited");
    const [sessions, write] = app.source("sessions", []);
    return () => {
      write.set([{ doc }]);
      flush();
      assert.deepEqual(sessions()[0].doc.toJSON(), { text: "edited" });
      assert.equal(sessions()[0].doc, doc);
    };
  }],
  ["nested document after indexed write", app => {
    const doc = new Document("edited");
    const [sessions, write] = app.source("sessions", [{ id: 1, doc: new Document("initial") }], false, "id");
    return () => {
      write.path([0], { id: 1, doc });
      flush();
      assert.equal(sessions()[0].doc, doc);
      assert.deepEqual(sessions()[0].doc.toJSON(), { text: "edited" });
    };
  }],
]) {
  const app = createApp({});
  try {
    const setup = createRoot(dispose => ({ dispose, checkWrite: run(app) }));
    try { setup.checkWrite?.(); } finally { setup.dispose(); }
  } catch (error) {
    errors.push(name + ": " + error.message);
  }
}
assert.deepEqual(errors, []);
console.log("✓ store writes preserve foreign class receivers");
