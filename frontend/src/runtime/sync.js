// Polls never overlap. A mutation while a poll is in flight needs a fresh
// snapshot after that poll, even if the old response has yet to arrive.
export function createSync({
  session,
  preferences,
  api,
  stream,
  workspace,
  effects,
  inboxUI,
  signal,
}) {
  let pending,
    followUp = false,
    lastKey;
  let previous = session.state;
  const off = session.subscribe(
    (state) => state,
    (next) => {
      if (previous === next) return;
      const before = previous;
      previous = next;
      effects.onState(next, before);
    },
  );
  signal.addEventListener("abort", off, { once: true });
  async function poll() {
    let next;
    try {
      next = await api("state", { watch: workspace.watchedThreads() });
    } catch (error) {
      if (signal.aborted) return;
      lastKey = undefined;
      session.disconnect();
      stream.close();
      effects.onDisconnect(error);
      return;
    }
    if (signal.aborted) return;
    if (next.preferencesRevision !== undefined)
      void preferences?.refresh(next.preferencesRevision);
    const before = session.state;
    const key = JSON.stringify(next);
    if (key !== lastKey || before !== lastSnapshot) {
      session.commit(next);
      lastKey = key;
      lastSnapshot = next;
    }
    stream.connect(next);
    if (next.epoch)
      void inboxUI.checkPersistent(
        before.epoch !== next.epoch ||
          JSON.stringify(before.turns) !== JSON.stringify(next.turns),
      );
    await effects.refreshViews();
  }
  let lastSnapshot;
  async function drain() {
    try {
      do {
        followUp = false;
        await poll();
      } while (followUp && !signal.aborted);
    } finally {
      pending = null;
    }
  }
  function sync(force = true) {
    if (signal.aborted) return Promise.resolve();
    if (pending) {
      if (force) followUp = true;
      return pending;
    }
    pending = drain();
    return pending;
  }
  return { sync };
}
