import { createStore } from "../../core/store.js";

// Only the active tab owns unsent text and attachments. Never persist them.
export function createDraftStore({ signal }) {
  const state = createStore(new Map());
  const outgoing = new Map();
  const sending = createStore(new Set());
  function markSending(id, busy) {
    sending.setState((current) => {
      const next = new Set(current);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  const attachments = new Map(),
    choicesByThread = new Map();
  const drafts = {
    get: (id) => state.getState().get(id)?.text,
    set(id, text) {
      const next = new Map(state.getState());
      next.set(id, { text, revision: (next.get(id)?.revision ?? 0) + 1 });
      state.setState(next);
    },
    delete(id) {
      const next = new Map(state.getState());
      next.delete(id);
      state.setState(next);
    },
  };
  // Local echoes are tab-only. They never enter saved history, card previews
  // or the list of items sent to Codex.
  function beginSend(id, message) {
    drafts.set(id, "");
    attachments.delete(id);
    const queue = outgoing.get(id) ?? [];
    if (message.turnId) {
      // Two identical steers may be submitted before either has echoed.
      for (const old of queue)
        if (old.turnId === message.turnId)
          message.index = Math.max(message.index, old.index + 1);
    }
    outgoing.set(id, [...queue, message]);
    markSending(id, true);
  }
  function finishSend(id, message) {
    if (!message.accepted) {
      const queue = outgoing.get(id) ?? [];
      outgoing.set(
        id,
        queue.filter((item) => item !== message),
      );
      if (!drafts.get(id)) drafts.set(id, message.text);
      if (message.file && !attachments.has(id))
        attachments.set(id, message.file);
    }
    markSending(id, false);
  }
  function echoes(id, turns, epoch) {
    const queue = outgoing.get(id);
    if (!queue) return [];
    const remaining = queue.filter((message) => {
      if (message.epoch !== epoch) return false;
      const turn = message.turnId
        ? turns?.find((t) => t.id === message.turnId)
        : turns?.at(-1);
      if (!turn || (!message.turnId && turn.id === message.previous))
        return true;
      const users = turn.items.filter((item) => item.type === "userMessage");
      if (message.accepted && turn.status && turn.status !== "inProgress")
        return false;
      return users.length <= message.index;
    });
    if (remaining.length) outgoing.set(id, remaining);
    else outgoing.delete(id);
    return remaining;
  }
  function moveEcho(from, to, turnId) {
    const queue = outgoing.get(from);
    if (!queue) return;
    outgoing.delete(from);
    outgoing.set(
      to,
      queue.map((message) => ({ ...message, accepted: true, turnId })),
    );
  }
  signal.addEventListener(
    "abort",
    () => {
      state.dispose();
      sending.dispose();
      outgoing.clear();
      attachments.clear();
      choicesByThread.clear();
    },
    { once: true },
  );
  return {
    attachments,
    choicesByThread,
    drafts,
    isSending: (id) => sending.getState().has(id),
    beginSend,
    finishSend,
    echoes,
    moveEcho,
    onSending: (notify) => sending.subscribe((ids) => ids, notify),
    models: [],
    revision: (id) => state.getState().get(id)?.revision ?? 0,
  };
}
