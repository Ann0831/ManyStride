import { createStore } from "../../core/store.js";

// The server gives a changed request a new ID. A new connection invalidates
// every old ID, even when a test backend reuses one.
export function createInboxStore() {
  const store = createStore(null);

  function sync({ epoch, requests }, previous) {
    const before = store.getState() ?? previous ?? { requests: [] };
    const reset = before.epoch !== epoch;
    const known = new Map(
      reset ? [] : before.requests.map((q) => [q.id, q.syncing]),
    );
    const added = [];
    let changed = false;
    for (const { id, syncing } of requests) {
      if (known.get(id) !== syncing) changed = true;
      if (!known.delete(id)) added.push(id);
    }
    if (!reset && !changed && !added.length && !known.size && store.getState())
      return;

    const next = { epoch, requests, added, removed: [...known.keys()], reset };
    store.setState(next);
    return next;
  }

  return {
    sync,
    getState: store.getState,
    subscribe: store.subscribe,
    dispose: store.dispose,
  };
}
