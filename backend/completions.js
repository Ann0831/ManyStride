// Child threads are usually absent from the user's thread/list. Keep only
// routing metadata, never the spawn prompt, turn items or agent output.
export function createCompletions(readThread) {
  const recent = new Map();
  const threads = new Map();
  const loading = new Map();

  function remember(id, info) {
    if (!id) return;
    threads.delete(id);
    threads.set(id, info);
    if (threads.size > 2048) threads.delete(threads.keys().next().value);
  }

  function observeThread(thread) {
    if (!thread?.id) return;
    const { id, source, cwd, name, preview } = thread;
    // The app server and persisted session sources use different spellings.
    const subAgent = source?.subAgent ?? source?.subagent;
    const spawn = subAgent?.thread_spawn ?? subAgent?.threadSpawn;
    const old = threads.get(id);
    // forkedFromId and attachedToThreadId don't imply a subagent relationship.
    const parentId =
      thread.parentThreadId ||
      spawn?.parent_thread_id ||
      spawn?.parentThreadId ||
      old?.parentId;
    if (
      (parentId && parentId !== id) ||
      subAgent ||
      thread.agentNickname ||
      thread.agentRole ||
      old?.isAgent
    ) {
      remember(id, {
        isAgent: true,
        parentId: parentId !== id ? parentId : undefined,
        agent:
          spawn?.agent_path ||
          spawn?.agentPath ||
          old?.agent ||
          thread.agentNickname ||
          spawn?.agent_nickname ||
          spawn?.agentNickname ||
          thread.agentRole,
      });
    } else {
      remember(id, {
        cwd: cwd || old?.cwd,
        name: name || preview?.slice(0, 100) || old?.name,
        incomplete:
          (!source || source === "unknown") &&
          !name &&
          !preview &&
          !old?.name &&
          !thread.forkedFromId &&
          !thread.attachedToThreadId,
      });
    }
  }

  function observeItem(threadId, item) {
    function link(id, parentId, path) {
      if (!id || id === parentId) return;
      // A named agent can be recognized before we know who spawned it.
      if (!parentId && !path?.startsWith("/root/")) return;
      const old = threads.get(id);
      remember(id, {
        isAgent: true,
        parentId: old?.parentId || parentId,
        agent: path || old?.agent,
      });
    }
    // "interacted" can point back to /root or across to a sibling. Only
    // lifecycle events establish ownership, never the recipient of a message.
    if (item?.type === "subAgentActivity" && item.agentPath !== "/root") {
      const owns = item.kind === "started" || item.kind === "completed";
      link(item.agentThreadId, owns ? threadId : undefined, item.agentPath);
    }
    if (item?.type === "collabAgentToolCall" && item.tool === "spawnAgent")
      for (const id of item.receiverThreadIds ?? [])
        link(id, item.senderThreadId || threadId);
  }

  // After reconnect the spawn event may have been missed. Share a metadata
  // lookup across simultaneous siblings without resuming any thread.
  function lookup(id) {
    if (loading.has(id)) return loading.get(id);
    const request = readThread(id)
      .then((thread) => {
        if (loading.get(id) === request && thread?.id === id)
          observeThread(thread);
      })
      .catch(() => {}) // Ephemeral threads may already have been removed.
      .finally(() => {
        if (loading.get(id) === request) loading.delete(id);
      });
    loading.set(id, request);
    return request;
  }

  async function resolve(threadId, entry) {
    const seen = new Set();
    let id = threadId;
    while (id && !seen.has(id) && seen.size < 12) {
      seen.add(id);
      const known = threads.get(id);
      if (!known || known.incomplete || (known.isAgent && !known.parentId))
        await lookup(id);
      if (recent.get(threadId) !== entry) return;
      id = threads.get(id)?.parentId;
    }
    entry.ready = true;
  }

  function origin(threadId) {
    const child = threads.get(threadId);
    let id = child?.parentId;
    if (!id) return child?.isAgent ? { agent: child.agent } : undefined;
    // Prefer the outermost session, even for nested subagents.
    const seen = new Set([threadId]);
    while (threads.get(id)?.parentId) {
      // Keep the child cue, but never offer navigation to an ambiguous owner.
      if (seen.has(id) || seen.size >= 12) return { agent: child.agent };
      seen.add(id);
      id = threads.get(id).parentId;
    }
    const parent = threads.get(id);
    return {
      parentId: id,
      name: parent?.name,
      cwd: parent?.cwd,
      agent: child.agent,
    };
  }

  return {
    observeThread,
    observeItem,
    record(threadId, turn) {
      if (turn.status !== "completed" || turn.error || !turn.id) return;
      const entry = { id: turn.id, at: Date.now(), ready: !readThread };
      recent.set(threadId, entry);
      if (readThread) void resolve(threadId, entry);
    },
    snapshot() {
      const now = Date.now();
      const completedTurns = Object.create(null);
      const completionSources = Object.create(null);
      for (const [threadId, turn] of recent) {
        // Missing metadata often means the parent activity will arrive next.
        // Give it the same short grace period as a pending thread/read.
        const thread = threads.get(threadId);
        const identified = thread && !thread.incomplete;
        if (now - turn.at > 10000) recent.delete(threadId);
        else if (
          (turn.ready && (!readThread || identified)) ||
          now - turn.at >= 1500
        ) {
          completedTurns[threadId] = turn.id;
          const source = origin(threadId);
          if (source) completionSources[threadId] = source;
        }
      }
      return { completedTurns, completionSources };
    },
    clear() {
      recent.clear();
      threads.clear();
      loading.clear();
    },
  };
}
