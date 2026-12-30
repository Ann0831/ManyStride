import history from "../shared/history-page.cjs";

// Probe once per bridge. Keep read access on older CLI versions, but don't
// turn a transient error into a much larger full-history request.
const legacy = new WeakSet();
export async function readPage(bridge, threadId, cursor) {
  if (!legacy.has(bridge)) {
    let page;
    try {
      page = await bridge.call("thread/turns/list", {
        threadId,
        cursor,
        limit: history.pageSize,
        sortDirection: "desc",
        itemsView: "full",
      });
    } catch (error) {
      if (
        !/method not found|unknown (?:method|variant)|unsupported method|not supported|not implemented/i.test(
          error.message,
        )
      )
        throw error;
    }
    if (Array.isArray(page?.data)) {
      const thread =
        cursor == null
          ? (
              await bridge.call("thread/read", {
                threadId,
                includeTurns: false,
              })
            ).thread
          : null;
      return {
        thread,
        turns: page.data.slice().reverse(),
        nextCursor: page.nextCursor ?? null,
      };
    }
    legacy.add(bridge);
  }
  const { thread } = await bridge.call("thread/read", {
    threadId,
    includeTurns: true,
  });
  return { thread, ...history.slicePage(thread.turns, cursor) };
}
