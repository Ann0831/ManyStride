export function liveComment(turn) {
  const last = turn?.items.findLast(
    (i) => i.type === "agentMessage" && i.text?.trim(),
  );
  return last && (!last.phase || last.phase === "commentary") ? last : null;
}
export function publicReply(i, index, t) {
  if (i.type === "plan") return !!i.text?.trim();
  if (i.type !== "agentMessage") return false;
  if (i.phase) return ["final_answer", "partial_answer"].includes(i.phase);
  // Older histories can omit phase. Keep their terminal reply visible.
  return (
    index === t.items.length - 1 && (!t.status || t.status === "completed")
  );
}
