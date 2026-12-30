import { createRegistry } from "./EventBus.js";

export function createDomainEventBus({ onError } = {}) {
  const { on, off, listeners, report, dispose } = createRegistry({ onError });

  async function notify(listener, name, payload) {
    try {
      await listener(payload);
    } catch (error) {
      void report(error, name, payload);
    }
  }

  function emit(name, payload) {
    // Snapshot registration order before any listener can change it.
    for (const listener of listeners(name))
      void notify(listener, name, payload);
  }

  return { on, off, emit, dispose };
}
