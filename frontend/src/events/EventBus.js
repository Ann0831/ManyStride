// The two buses share registration, but only the UI bus awaits an operation.
export function createRegistry({ single = false, onError } = {}) {
  const events = new Map();
  let disposed = false;

  function on(name, handler) {
    if (disposed) throw new Error("Event bus is disposed");
    if (typeof handler !== "function")
      throw new TypeError("Expected a handler");
    const handlers = events.get(name) ?? new Map();
    if (single && handlers.size) {
      throw new Error(`Duplicate UI handler for ${name}`);
    }
    if (handlers.has(handler)) return handlers.get(handler);
    const unsubscribe = () => {
      // A stale cleanup must not remove a later registration of the same function.
      if (events.get(name)?.get(handler) === unsubscribe) off(name, handler);
    };
    handlers.set(handler, unsubscribe);
    events.set(name, handlers);
    return unsubscribe;
  }

  function off(name, handler) {
    const handlers = events.get(name);
    if (!handlers?.delete(handler)) return false;
    if (!handlers.size) events.delete(name);
    return true;
  }

  function listeners(name) {
    return Array.from(events.get(name)?.keys() ?? []);
  }

  async function report(error, name, payload) {
    try {
      await onError?.(error, name, payload);
    } catch {
      // Reporting failures must not affect the caller or other listeners.
    }
  }

  function dispose() {
    disposed = true;
    events.clear();
  }

  return { on, off, listeners, report, dispose };
}
