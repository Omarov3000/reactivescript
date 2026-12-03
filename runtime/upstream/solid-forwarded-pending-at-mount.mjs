// Bundle with the browser and development export conditions and load in a browser.
// Reproduces on Solid 2.0.0-rc.23 and 2.0.4. The seed stays visible while a
// mount effect rekeys the stream. Loading has shown content and forwards the
// pending status. The root still logs ASYNC_OUTSIDE_LOADING_BOUNDARY.
// @solidjs/signals/dist/dev-shared.js:2861 (rc.23), :2878 (2.0.4) marks the
// status unhandled. dist/dev.js:1915 (rc.23), :1551 (2.0.4) emits the warning.
import { action, createEffect, createMemo, createSignal } from "@solidjs/signals";
import { createComponent, effect, insert, Loading, ref, render, Show } from "@solidjs/web";

const subscriptions = [];

function stream(key) {
  subscriptions.push(key);
  return {
    [Symbol.asyncIterator]() {
      let finish;
      return {
        next: () => new Promise(resolve => { finish = resolve; }),
        return() {
          const done = { done: true };
          finish?.(done);
          return Promise.resolve(done);
        },
      };
    },
  };
}

function Label(props) {
  const [, setNode] = createSignal();
  const capture = action(function* (node) { setNode(node); });
  const button = document.createElement("button");
  button.textContent = "Open";
  effect(() => props.text, value => button.setAttribute("aria-label", value));
  const label = document.createElement("span");
  ref(() => capture, label);
  insert(label, () => props.text);
  return [button, label];
}

function Row() {
  const [started, setStarted] = createSignal(false);
  createEffect(() => [], { effect: () => { setStarted(true); } });
  const section = document.createElement("section");
  insert(section, createComponent(Loading, {
    fallback: "Loading",
    get children() {
      const rows = createMemo(() => stream(started() ? "actual" : "seed"), { loadingValue: [] });
      const text = createMemo(() => rows()[0] ?? "Preparing");
      return createComponent(Label, { get text() { return text(); } });
    },
  }));
  return section;
}

const root = document.createElement("div");
document.body.append(root);
render(() => {
  const [mounted, setMounted] = createSignal(false);
  createEffect(() => [], { effect: () => { setMounted(true); } });
  return createComponent(Show, {
    get when() { return mounted(); },
    // The argument makes this a Show render callback in the owning pass.
    children: (_mounted) => createComponent(Row, {}),
    get fallback() { return null; },
  });
}, root);

if (subscriptions.join(",") !== "seed,actual" || root.querySelector("span")?.textContent !== "Preparing") {
  throw new Error("Expected the requery to start while the seed stayed visible");
}
