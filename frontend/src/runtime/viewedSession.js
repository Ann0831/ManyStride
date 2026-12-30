import { storageKey } from "../shared/storage.js";
// A shared Web Lock advertises the foreground conversation to sibling tabs.
// Closing a tab releases it without saving any viewing history in storage.
export function trackViewedSession(view, signal) {
  const lockName = (id) => storageKey("-viewing:") + id;
  let splitPanel, heldId, release;

  function current() {
    if (view.hidden || document.hidden || !document.hasFocus()) return;
    const panel = view.classList.contains("split")
      ? splitPanel
      : view.querySelector(":scope > article[data-id]");
    if (panel && view.contains(panel)) return panel.dataset.id;
  }
  function clear() {
    release?.();
    release = heldId = undefined;
  }
  function sync() {
    if (splitPanel && !view.contains(splitPanel)) splitPanel = undefined;
    const id = current();
    if (id === heldId) return;
    clear();
    if (!id || !navigator.locks) return;
    heldId = id;
    const untilBlur = new Promise((resolve) => {
      release = resolve;
    });
    void navigator.locks
      .request(lockName(id), { mode: "shared", signal }, () => untilBlur)
      .catch(() => {}); // Local filtering still works if locks are unavailable.
  }
  function selectPanel(event) {
    if (!view.classList.contains("split")) return;
    const panel = event.target.closest("article[data-id]");
    if (panel) {
      splitPanel = panel;
      sync();
    }
  }
  view.addEventListener("pointerdown", selectPanel, { signal });
  view.addEventListener("focusin", selectPanel, { signal });
  window.addEventListener("focus", sync, { signal });
  window.addEventListener("blur", clear, { signal });
  document.addEventListener("visibilitychange", sync, { signal });
  signal.addEventListener("abort", clear, { once: true });

  async function unviewed(turns) {
    const locks = await navigator.locks?.query?.().catch(() => null);
    const local = current();
    return turns.filter(({ threadId, source }) => {
      const target = source?.parentId ?? threadId;
      return (
        target !== local &&
        !locks?.held.some(({ name }) => name === lockName(target))
      );
    });
  }
  return { sync, unviewed };
}
