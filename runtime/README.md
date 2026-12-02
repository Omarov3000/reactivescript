# @reactivescript/runtime

ReactiveScript's runtime (spec/11 CP-4a): `createApp` and the `__rt` helpers
that compiled `.rx` calls, over Solid. Each helper is a Solid primitive, a
composition of them, or plain JavaScript; nothing in it adds run-time
behaviour beyond Solid.

There is a browser build and a server build, chosen by export condition as
`@solidjs/web` chooses (`browser` → the browser build; `node`, `deno`,
`worker` → the server build; `./web` and `./server` name one explicitly).
Both create the same owners in the same order, so a page the server streamed
hydrates (spec/10).

```js
import { createApp } from "@reactivescript/runtime";
import main from "./app.rx";   // compiled by @reactivescript/compiler (Solid's Vite plugin loads it)

const app = createApp({ root: document.getElementById("app") });
app.mount(main(app));
```

Solid is a peer: `solid-js`, `@solidjs/web` and `@solidjs/signals` (the
runtime reads owner context from `@solidjs/signals`, which `solid-js` runs on;
with pnpm, add it to the app).

For compiler target `universal`, import `createApp` from
`@reactivescript/runtime/universal`. Use Solid's client build and supply the
renderer selected by the compiler's host module. You can call that renderer
with `main(app)` directly or pass its mount function to `createApp`.
The universal entry has no web renderer imports. An element containing only
text and interpolations can update one text node through the host's
`replaceText` operation. A run containing a rendered view keeps the host's
ordinary child reconciliation.

The source is the reference's runtime under `ref/compile/`. Web and
universal share `rt-client.ts`. `npm run build` transpiles the entry points
to `dist/` with their declarations. `npm test` checks the entry points and renders
a program compiled by the crate on the server build (it needs the compiler's
Node-API build: `npm run build` in `../compiler`).

Not yet: the server build's `stream` takes no request (it provides a
placeholder one); a framework's request handling is to come.

Releases: as `@reactivescript/compiler`'s (`../compiler/README.md`,
Releasing), by the `runtime` workflow, tagged `runtime-v<version>`.
