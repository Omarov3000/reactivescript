#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { analyze, projectionPrelude } from "@reactivescript/compiler";

const preludes = new Set();
function preludeFor(fileName) {
  let dir = dirname(fileName);
  while (!existsSync(join(dir, "node_modules")) && dirname(dir) !== dir) dir = dirname(dir);
  const path = join(dir, "node_modules", ".reactivescript", "tsrs-prelude");
  if (!preludes.has(path)) {
    const text = projectionPrelude();
    const file = path + ".d.ts";
    if (!existsSync(file) || readFileSync(file, "utf8") !== text) {
      mkdirSync(dirname(file), { recursive: true });
      const temp = file + "." + randomUUID();
      try {
        writeFileSync(temp, text);
        renameSync(temp, file);
      } finally {
        rmSync(temp, { force: true });
      }
    }
    preludes.add(path);
  }
  // Keep the declaration in the consumer's module tree so it resolves the same Solid types.
  return path.replaceAll("\\", "/");
}

function transform({ fileName, content }) {
  const projection = JSON.parse(analyze(fileName, content, preludeFor(fileName)));
  const diagnostics = projection.diagnostics.filter(diagnostic => diagnostic.file === fileName);
  const lineStarts = [0];
  if (diagnostics.some(diagnostic => diagnostic.range)) {
    for (const { index } of content.matchAll(/\n/g)) lineStarts.push(index + 1);
  }
  const offset = ({ line, column }) => lineStarts[line - 1] + column;
  return {
    text: projection.code ?? "export {};",
    extension: ".tsx",
    // The compiler's exact spans are disjoint in the generated text. tsrs uses kind 0 for verbatim spans.
    mappings: (projection.mappings ?? []).map(([generated, source, length]) =>
      [generated, length, source, length, 0]),
    diagnostics: diagnostics.map(({ code, message, range }) => {
      const start = range ? offset(range.start) : 0;
      const length = range ? offset(range.end) - start : 0;
      return { start, length, code: 1, messageText: `${code}: ${message}` };
    }),
  };
}

const handlers = {
  initialize: () => ({ positionEncoding: "utf-16", diagnosticSource: "reactivescript" }),
  openProject: () => ({}),
  transform,
  closeProject: () => null,
};

// JSON-RPC frames are delimited by their UTF-8 byte length, like the tsrs header-mapper example.
let buffer = Buffer.alloc(0);
for await (const chunk of process.stdin) {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const separator = buffer.indexOf("\r\n\r\n");
    if (separator < 0) break;
    const header = buffer.toString("ascii", 0, separator);
    const length = /^Content-Length: (\d+)$/im.exec(header)?.[1];
    if (length === undefined) throw new Error("Missing Content-Length header");
    const start = separator + 4;
    const end = start + Number(length);
    if (buffer.length < end) break;

    const { id, method, params } = JSON.parse(buffer.toString("utf8", start, end));
    buffer = buffer.subarray(end);
    if (id === undefined) continue;

    const response = { jsonrpc: "2.0", id };
    if (Object.hasOwn(handlers, method)) {
      try {
        response.result = handlers[method](params);
      } catch (error) {
        response.error = { code: -32603, message: error.message };
      }
    } else {
      response.error = { code: -32601, message: `Unknown method: ${method}` };
    }
    const body = Buffer.from(JSON.stringify(response));
    process.stdout.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]));
  }
}
