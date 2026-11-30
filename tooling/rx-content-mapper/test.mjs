import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "rx-content-mapper-"));
try {
  mkdirSync(join(dir, "node_modules"));
  const fileName = join(dir, "App.rx");
  const content = [
    "export default component App() {",
    "  source count := 0",
    "  double = count * 2",
    '  <button title="🙂" onClick={() => { double := 5 }}>{double}</button>',
    "}",
  ].join("\r\n");
  writeFileSync(fileName, "export default component App() { <div /> }");

  const requests = [
    ["initialize", {}],
    ["openProject", { projectId: 1 }],
    ["transform", { projectId: 1, fileName, content }],
    ["closeProject", { projectId: 1 }],
  ];
  const input = requests.map(([method, params], id) => {
    const body = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    return `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
  }).join("");
  const mapper = fileURLToPath(new URL("./mapper.mjs", import.meta.url));
  const child = spawnSync(process.execPath, [mapper], { input });
  assert.equal(child.status, 0, child.stderr?.toString());

  let remaining = child.stdout;
  const results = requests.map((_, id) => {
    const separator = remaining.indexOf("\r\n\r\n");
    const length = Number(remaining.toString("ascii", 0, separator).split(": ")[1]);
    const start = separator + 4;
    const { result, error, id: responseId } = JSON.parse(remaining.toString("utf8", start, start + length));
    remaining = remaining.subarray(start + length);
    assert.equal(responseId, id);
    assert.equal(error, undefined, error?.message);
    return result;
  });
  assert.equal(remaining.length, 0);
  assert.equal(results[0].positionEncoding, "utf-16");
  const { text, extension, mappings, diagnostics } = results[2];
  assert.equal(extension, ".tsx");
  assert.match(text, /🙂/);
  assert.ok(mappings.length > 0);
  for (const [generated, generatedLength, source, sourceLength, kind] of mappings) {
    assert.equal(kind, 0);
    assert.equal(text.slice(generated, generated + generatedLength), content.slice(source, source + sourceLength));
  }
  assert.equal(diagnostics.length, 1);
  assert.match(diagnostics[0].messageText, /^WRITE_TO_NON_SOURCE:/);
  assert.equal(diagnostics[0].start, content.indexOf("<button"));
  console.log("ReactiveScript mapper protocol, overlay, UTF-16 mappings and checker diagnostic passed");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
