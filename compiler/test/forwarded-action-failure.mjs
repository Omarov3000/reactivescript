import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { analyze } = createRequire(import.meta.url)("../index.js");
const source = `
import pure { read } from "./api"
component Tree(props: { rows: string[] }) {
  source dismissed := 0
  action dismiss() { ACTION }
  <button onClick={dismiss}>{props.rows.length}:{dismissed}</button>
}
component Content(props: { rows: string[] }) {
  errored fallback(error) { <p>{error.message}</p> } { FORWARD }
}
export default component App() {
  rows = await read() -> []
  <Content rows={rows} />
}
`;
const diagnostics = (forward, action) => JSON.parse(analyze("forwarded.rx", source.replace("FORWARD", forward).replace("ACTION", action), "")).diagnostics;
for (const forward of ["<Tree {...props} />", "<Tree rows={props.rows} />"]) {
  const refused = diagnostics(forward, "dismissed := props.rows.length");
  assert.deepEqual(refused.map(({ code }) => code), ["UNCAUGHT_ACTION_FAILURE"]);
  assert.match(refused[0].message, /action dismiss on line 5 reads a value supplied through <Content rows=\{…\}>/);
  assert.match(refused[0].message, /Catch the failure inside the action/);
  const caught = diagnostics(forward, "try { dismissed := props.rows.length } catch (error) { dismissed := 0 }");
  assert.deepEqual(caught, []);
}
console.log("✓ forwarded failure diagnostic names the action declaration and the supplying application");
