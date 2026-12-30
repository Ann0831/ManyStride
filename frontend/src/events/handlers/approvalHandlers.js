import { tr } from "../../shared/i18n/index.js";
import { uiEvents } from "../eventNames.js";

export function createApprovalHandlers({
  uiBus,
  session,
  api,
  syncer,
  inboxUI,
  shell,
  dom,
  signal,
}) {
  // The dialog and the inline form can both represent the same request.
  const sending = new Set();

  function findRequest({ id, key, epoch }) {
    const { state } = session;
    if (signal.aborted || state.epoch !== epoch) return;
    return state.requests.find(
      (q) => String(q.id) === key && (!id || String(q.p.threadId) === id),
    );
  }

  uiBus.on(uiEvents.inbox, () => inboxUI.inbox());
  uiBus.on(uiEvents.closeApprovals, () => dom.approvalDialog.close());
  uiBus.on(uiEvents.inspect, (payload) => {
    const q = findRequest(payload);
    if (!q) return;
    if (payload.newTab) return shell.openTab("focus", q.p.threadId);
    dom.approvalDialog.close();
    return shell.show("focus", q.p.threadId);
  });

  async function submit(decision, payload) {
    const q = findRequest(payload);
    const question = decision === "answer" || decision === "skipQuestion";
    if (!q) throw Error(tr("請求已結束"));
    if (!inboxUI.canAnswer(q, decision)) throw Error(tr("此請求不支援該決定"));
    const { epoch, answers = {} } = payload;
    const token = JSON.stringify([epoch, q.id]);
    if (sending.has(token)) throw Error(tr("正在送出"));
    sending.add(token);
    try {
      if (session.disconnected) {
        // Retry only the status read. Never replay an answer or approve after reconnecting.
        if (!question) throw Error(tr("連線中斷，正在重新連線…"));
        await syncer.sync();
        if (signal.aborted) return;
        if (session.disconnected)
          throw Error(tr("連線中斷，答案尚未送出。請在重新連線後再試。"));
        const current = findRequest(payload);
        if (
          !current ||
          current.p.threadId !== q.p.threadId ||
          current.p.turnId !== q.p.turnId ||
          !inboxUI.canAnswer(current, decision)
        )
          throw Error(tr("請求已結束"));
      }
      // A lost HTTP response is ambiguous. Leave the form intact for review
      // and never retry a write automatically.
      try {
        await api(
          "answer",
          { key: q.id, epoch, decision, answers },
          question ? AbortSignal.timeout(20000) : undefined,
        );
      } catch (error) {
        if (
          question &&
          (error.name === "TimeoutError" || error instanceof TypeError)
        )
          throw Error(
            tr("無法確認答案是否送達。請先查看對話，再決定是否重試。"),
          );
        throw error;
      }
      if (!signal.aborted && session.state.epoch === epoch) await syncer.sync();
    } finally {
      sending.delete(token);
    }
  }

  for (const decision of [
    "answer",
    "skipQuestion",
    "accept",
    "acceptForSession",
    "decline",
    "cancel",
  ]) {
    uiBus.on(uiEvents[decision], (payload) => submit(decision, payload));
  }
}
