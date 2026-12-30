import historyPages from "../../../shared/history-page.cjs";
import { createStore } from "../core/store.js";
import { tr } from "../shared/i18n/index.js";
import progressPreview from "../../../shared/card-progress.cjs";
import { liveComment, publicReply } from "./selectors.js";
import { domainEvents } from "../events/eventNames.js";

// A single writer per tab. Components subscribe independently of the polling interval.
export function createSessions({ api, domainBus, signal }) {
  const snapshot = createStore({ active: [], owned: [], requests: [] });
  const progress = createStore(new Map());
  const threads = new Map(),
    historyCache = new Map(),
    previews = new Map();
  const inflight = new Map();
  // Keep one last visible turn while the desktop persists completed history.
  const lastLive = new Map();
  const handoff = new Map();
  const versions = new Map();
  let disconnected = false;
  const state = snapshot.getState;
  const get = (id) => threads.get(id) || { id, name: tr("載入對話…"), cwd: "" };
  const running = (id) => state().active.includes(id);
  const pending = (id) => state().requests.filter((r) => r.p.threadId === id);
  const stamp = (id) =>
    JSON.stringify([
      state().epoch,
      state().turns?.[id],
      running(id),
      state().revisions?.[id],
      versions.get(id),
    ]);
  const isCurrent = (id, token) => !signal.aborted && token === stamp(id);
  function invalidate(id) {
    versions.set(id, (versions.get(id) || 0) + 1);
    historyCache.delete(id);
    previews.delete(id);
  }
  function remove(id) {
    threads.delete(id);
    handoff.delete(id);
    lastLive.delete(id);
    invalidate(id);
  }
  function mergeThreads(fetched, { full, focusId }) {
    let changed = false;
    for (const [id, t] of fetched) {
      const old = threads.get(id);
      if (
        old &&
        ["updatedAt", "reasoningEffort", "cwd", "untitled", "name"].every(
          (k) => old[k] === t[k],
        )
      )
        continue;
      threads.set(id, t);
      if (old && old.updatedAt !== t.updatedAt) invalidate(id);
      changed = true;
    }
    if (full)
      for (const [id, t] of threads) {
        if (
          !fetched.has(id) &&
          !running(id) &&
          id !== focusId &&
          !t.draftCategory
        ) {
          remove(id);
          changed = true;
        }
      }
    return changed;
  }
  function setProgress(id, turnId, text, card) {
    if (!running(id) || (state().turns?.[id] && state().turns[id] !== turnId))
      return;
    const old = progress.getState().get(id);
    if (
      (old?.text || "") === text &&
      JSON.stringify(old?.card) === JSON.stringify(card)
    )
      return;
    const updated = new Map(progress.getState());
    if (text || card) updated.set(id, { text, card });
    else updated.delete(id);
    progress.setState(updated);
  }
  function commit(next) {
    const previous = state();
    const switched = previous.epoch !== next.epoch;
    const reconnecting = disconnected;
    if (switched) {
      historyCache.clear();
      previews.clear();
      lastLive.clear();
      handoff.clear();
    }
    for (const [id, turn] of lastLive) {
      if (next.active.includes(id) && next.turns?.[id] === turn.id) continue;
      lastLive.delete(id);
      if (!next.active.includes(id) && previous.turns?.[id] === turn.id) {
        if (handoff.size >= 8) handoff.delete(handoff.keys().next().value);
        handoff.set(id, { turn, attempts: 0 });
      }
    }
    for (const id of next.active) handoff.delete(id);
    const progressBefore = progress.getState();
    const sameTurn = (id) =>
      !switched && previous.turns?.[id] === next.turns?.[id];
    for (const id of next.active)
      if (!running(id) || !sameTurn(id)) previews.delete(id);
    const retained = new Map(
      [...progressBefore].filter(
        ([id]) => next.active.includes(id) && sameTurn(id),
      ),
    );
    disconnected = false;
    progress.batch(() =>
      snapshot.batch(() => {
        snapshot.setState(next);
        if (retained.size !== progressBefore.size) progress.setState(retained);
      }),
    );
    // Approval dialogs have already synced. Initial loads and reconnects
    // establish a baseline rather than replaying earlier completions.
    if (
      !switched &&
      !reconnecting &&
      previous.completedTurns &&
      next.completedTurns
    ) {
      const turns = Object.entries(next.completedTurns)
        .filter(([id, turnId]) => previous.completedTurns[id] !== turnId)
        .map(([threadId, turnId]) => {
          const source = next.completionSources?.[threadId];
          return source ? { threadId, turnId, source } : { threadId, turnId };
        });
      if (turns.length)
        domainBus.emit(domainEvents.turnsSucceeded, {
          epoch: next.epoch,
          turns,
        });
    }
    for (const [before, after, event] of [
      [previous, next, domainEvents.turnCompleted],
      [next, previous, domainEvents.turnStarted],
    ]) {
      for (const threadId of before.active) {
        if (after.active.includes(threadId) && sameTurn(threadId)) continue;
        if (event === domainEvents.turnCompleted && switched) continue;
        domainBus.emit(event, {
          epoch: before.epoch,
          threadId,
          turnId: before.turns?.[threadId],
        });
      }
    }
  }
  // A revision change gets its own request. A late response cannot replace a newer snapshot.
  function fetchOnce(op, id, token, cursor) {
    const key = JSON.stringify([op, id, token, cursor]);
    if (!inflight.has(key)) {
      const request = api(op, {
        id,
        ...(op === "read" && { paged: true, cursor }),
      }).finally(() => inflight.delete(key));
      inflight.set(key, request);
    }
    return inflight.get(key);
  }
  async function readPage(id, cursor, token = stamp(id)) {
    const page = await fetchOnce("read", id, token, cursor);
    // A tab can receive the new bundle before the local backend restarts.
    if (!Object.hasOwn(page, "nextCursor"))
      return { ...page, ...historyPages.slicePage(page.turns, cursor) };
    return page;
  }
  async function read(id, previewOnly = false) {
    const token = stamp(id);
    const {
      turns: history,
      nextCursor,
      ...info
    } = await readPage(id, undefined, token);
    if (!isCurrent(id, token)) return false;
    let turns = history;
    const bridge = handoff.get(id);
    if (bridge && !previewOnly) {
      const saved = history.find((t) => t.id === bridge.turn.id);
      if (!saved || saved.status === "inProgress") {
        turns = [...history.filter((t) => t !== saved), bridge.turn];
        bridge.attempts++;
      } else if (!saved.planSteps && bridge.turn.planSteps?.length) {
        // Plan notifications can be live-only. Keep the last observed snapshot
        // when the matching completed turn replaces its streaming version.
        turns = history.map((turn) =>
          turn === saved ? { ...turn, planSteps: bridge.turn.planSteps } : turn,
        );
        handoff.delete(id);
      }
      if (turns === history || bridge.attempts >= 3) handoff.delete(id);
    }
    const preview = turns
      .flatMap((t) => t.items.filter((item, i) => publicReply(item, i, t)))
      .at(-1)
      ?.text?.slice(0, 4096);
    previews.set(id, preview);
    if (!previewOnly) {
      if (info.id) threads.set(id, info);
      historyCache.set(id, { turns, ...(nextCursor && { nextCursor }) });
    }
    return true;
  }
  async function live(id) {
    const token = stamp(id);
    const turn = await fetchOnce("live", id, token);
    if (
      !isCurrent(id, token) ||
      (turn && state().turns?.[id] && state().turns[id] !== turn.id)
    )
      return null;
    if (turn?.id && running(id) && state().turns?.[id] === turn.id)
      lastLive.set(id, turn);
    return turn;
  }
  function timeline(id, current) {
    const history = historyCache.get(id)?.turns ?? [];
    return current
      ? [...history.filter((t) => t.id !== current.id), current]
      : history;
  }
  signal.addEventListener(
    "abort",
    () => {
      snapshot.dispose();
      progress.dispose();
      inflight.clear();
      lastLive.clear();
      handoff.clear();
    },
    { once: true },
  );
  return {
    get state() {
      return state();
    },
    get disconnected() {
      return disconnected;
    },
    disconnect() {
      disconnected = true;
    },
    get progress() {
      return progress.getState();
    },
    subscribe: snapshot.subscribe,
    onProgress(fn) {
      let last = progress.getState();
      return progress.subscribe(
        (s) => s,
        (current) => {
          const ids = new Set([...last.keys(), ...current.keys()]);
          for (const id of ids)
            if (last.get(id) === current.get(id)) ids.delete(id);
          last = current;
          if (ids.size) fn(ids);
        },
      );
    },
    threads,
    historyCache,
    previews,
    get,
    pending,
    running,
    read,
    readPage,
    live,
    timeline,
    awaitingHistory: (id) => handoff.has(id),
    stamp,
    isCurrent,
    mergeThreads,
    remove,
    upsert(thread) {
      threads.set(thread.id, thread);
    },
    setProgress,
    setLiveProgress(id, live) {
      setProgress(
        id,
        live.id,
        liveComment(live)?.text || "",
        progressPreview.cardProgress(live),
      );
    },
    commit,
  };
}
