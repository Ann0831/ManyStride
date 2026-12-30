// Each message is a full public progress snapshot, never a token delta.
export function createProgressStream({
  session,
  signal,
  Source = globalThis.EventSource,
}) {
  let source, key;
  function close() {
    source?.close();
    source = null;
    key = null;
  }
  function connect(state) {
    if (
      !Source ||
      !state.progressStream ||
      !state.active.length ||
      signal.aborted
    )
      return close();
    const nextKey = JSON.stringify([state.epoch, state.turns]);
    if (key === nextKey) return;
    close();
    const current = new Source("/progress");
    source = current;
    key = nextKey;
    current.onmessage = (event) => {
      if (current !== source || signal.aborted) return;
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      if (typeof data?.text === "string")
        session.setProgress(data.threadId, data.turnId, data.text, data.card);
    };
  }
  signal.addEventListener("abort", close, { once: true });
  return { connect, close, streamConnected: () => source?.readyState === 1 };
}
