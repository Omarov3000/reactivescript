import { createClientApp, type App, type ClientHost, type ClientOptions } from "./rt-client.ts";

export { ERR, Flight, PENDING_MARK, flush, fmt } from "./rt-client.ts";
export type { Acc, App, ClientHost, Entry, Writer } from "./rt-client.ts";

/** Universal app. Supply host mount and Portal implementations when the view needs them. */
export function createApp(opts: ClientOptions & ClientHost): App {
  return createClientApp(opts, opts);
}
