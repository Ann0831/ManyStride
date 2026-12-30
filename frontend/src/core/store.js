export function createStore(initialState) {
  let state = initialState;
  let depth = 0;
  let pending = false;
  let notifying = false;
  let disposed = false;
  const subscribers = new Set();

  function getState() {
    return state;
  }

  function setState(valueOrUpdater) {
    if (disposed) return;
    const next =
      typeof valueOrUpdater === "function"
        ? valueOrUpdater(state)
        : valueOrUpdater;
    if (Object.is(state, next)) return;
    state = next;
    pending = true;
    flush();
  }

  function flush() {
    if (depth || notifying || !pending) return;
    notifying = true;
    const errors = [];
    try {
      // Writes during delivery schedule another pass over the new snapshot.
      while (pending) {
        pending = false;
        const snapshot = state;
        for (const notify of [...subscribers]) {
          if (!subscribers.has(notify)) continue;
          try {
            notify(snapshot);
          } catch (error) {
            errors.push(error);
          }
        }
      }
    } finally {
      notifying = false;
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length)
      throw new AggregateError(errors, "Store subscribers failed");
  }

  function subscribe(selector, callback, equals = Object.is) {
    if (disposed) throw new Error("Store is disposed");
    let selected = selector(state);
    function notify(snapshot) {
      const next = selector(snapshot);
      if (equals(selected, next)) return;
      selected = next;
      callback(next);
    }
    subscribers.add(notify);
    try {
      callback(selected);
    } catch (error) {
      subscribers.delete(notify);
      throw error;
    }
    return () => subscribers.delete(notify);
  }

  // Batches defer notifications only. Reads see each write synchronously.
  function batch(fn) {
    if (disposed) return;
    depth++;
    try {
      return fn();
    } finally {
      depth--;
      flush();
    }
  }

  function dispose() {
    disposed = true;
    pending = false;
    subscribers.clear();
  }

  return { getState, setState, subscribe, batch, dispose };
}
