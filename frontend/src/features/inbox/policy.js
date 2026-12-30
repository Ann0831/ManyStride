export const isApproval = (q) => !q.p.questions;
export const isOptional = (q) => !isApproval(q) && q.p.isBlocking === false;

export function canAnswer(q, decision) {
  if (q.syncing) return false;
  if (decision === "answer") return !isApproval(q);
  if (decision === "skipQuestion") return isOptional(q);
  return isApproval(q) && (!q.decisions || q.decisions.includes(decision));
}
