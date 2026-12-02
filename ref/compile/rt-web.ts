import { Portal, hydrate, render } from "@solidjs/web";
import { createClientApp, type App, type ClientOptions } from "./rt-client.ts";

export { ERR, Flight, PENDING_MARK, flush, fmt } from "./rt-client.ts";
export type { Acc, App, Entry, Writer } from "./rt-client.ts";

export function createApp(opts: ClientOptions): App {
  return createClientApp(opts, {
    Portal,
    mount: (view, root, hydrating) => hydrating ? hydrate(view as never, root) : render(view as never, root),
  });
}
