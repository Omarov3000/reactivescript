import { createRenderEffect } from "solid-js";
export { createComponent, Errored, For, Loading } from "solid-js";

export const calls = [];
export function createElement(tag, props) {
  return { tag, props, children: [] };
}
export function createTextNode(value) {
  calls.push("createTextNode");
  return { text: String(value) };
}
export function insertNode(parent, node, marker) {
  const index = marker ? parent.children.indexOf(marker) : parent.children.length;
  parent.children.splice(index, 0, node);
}
export function insert(parent, value, marker) {
  let current;
  const apply = next => {
    if (current && marker === undefined) {
      calls.push("replaceText");
      current.text = String(next);
      return;
    }
    if (current) parent.children.splice(parent.children.indexOf(current), 1);
    current = createTextNode(next);
    insertNode(parent, current, marker);
  };
  if (typeof value === "function") createRenderEffect(value, apply);
  else apply(value);
}
