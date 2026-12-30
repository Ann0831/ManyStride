// Thread turns stay intact so follow-ups, tool output and the final reply travel together.
const pageSize = 10;

// For Mock and older hosts without thread/turns/list. Anchor to a turn ID so
// new messages at the end don't shift an earlier page.
function slicePage(turns, cursor) {
  const end =
    cursor == null ? turns.length : turns.findIndex((t) => t.id === cursor);
  if (end < 0) throw Error("狀態更新失敗");
  const start = Math.max(0, end - pageSize);
  return {
    turns: turns.slice(start, end),
    nextCursor: start > 0 ? turns[start].id : null,
  };
}
module.exports = { pageSize, slicePage };
