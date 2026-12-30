import { createRegistry } from "./EventBus.js";

export function createUIEventBus({ onError } = {}) {
  const { on, off, listeners, report, dispose } = createRegistry({
    single: true,
    onError,
  });

  async function emit(name, payload) {
    try {
      const [handler] = listeners(name);
      if (!handler) {
        const error = new Error(`Missing UI handler for ${name}`);
        error.code = "MISSING_HANDLER";
        throw error;
      }
      // Invoke now so an input event commits its draft before the next keypress.
      return { ok: true, value: await handler(payload) };
    } catch (error) {
      const code = error?.code ?? "HANDLER_ERROR";
      void report(error, name, payload);
      return { ok: false, code };
    }
  }

  return { on, off, emit, dispose };
}
