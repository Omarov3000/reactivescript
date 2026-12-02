/** Install one listener and select its callback at dispatch time. */
export function event(read: () => unknown) {
  return function (this: unknown, value: unknown): unknown {
    const handler = read();
    if (typeof handler === "function") return handler.call(this, value);
    if (Array.isArray(handler)) return handler[0].call(this, handler[1], value);
    if (handler && typeof handler === "object" && "handleEvent" in handler) {
      const listener = handler as { handleEvent(value: unknown): unknown };
      return listener.handleEvent(value);
    }
  };
}
