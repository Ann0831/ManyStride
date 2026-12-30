import { btn } from "../shared/dom.js";
import { tr } from "../shared/i18n/index.js";
import { icon } from "../shared/icons.js";

export function createStatusView({ inboxUI, mockMode, session }) {
  const native = (id) =>
    session.threads.get(id)?.draftCategory
      ? btn("discardDraft", tr("捨棄草稿"), icon("x"))
      : mockMode
        ? '<a href="#" data-mock-desktop title="' +
          tr("模擬模式不連接桌面") +
          '" aria-label="' +
          tr("模擬模式不連接桌面") +
          '">' +
          icon("external") +
          "</a>"
        : '<a href="codex://threads/' +
          encodeURIComponent(id) +
          '" title="' +
          tr("在 Codex 開啟") +
          '" aria-label="' +
          tr("在 Codex 開啟") +
          '">' +
          icon("external") +
          "</a>";
  function activityLabel(last) {
    if (
      last?.type === "imageGeneration" &&
      !["completed", "failed"].includes(last.status)
    )
      return tr("正在生成圖片…");
    if (last?.type === "imageView") return tr("正在查看圖片…");
    if (
      last?.type === "agentMessage" &&
      (last.hasText || last.text) &&
      ["final_answer", "partial_answer"].includes(last.phase)
    )
      return tr("正在回覆…");
    if (
      last?.status === "inProgress" &&
      ["commandExecution", "fileChange", "mcpToolCall", "webSearch"].includes(
        last.type,
      )
    )
      return tr("正在執行…");
    return tr("思考中…");
  }
  const status = (id) =>
    session.threads.get(id)?.draftCategory
      ? '<span class="dot">' + tr("草稿") + "</span>"
      : inboxUI.blocked(id)
        ? '<span class="dot waiting">' +
          (session
            .pending(id)
            .some((q) => q.method?.endsWith("/requestApproval"))
            ? tr("等待批准")
            : tr("等待回覆")) +
          "</span>"
        : session.running(id)
          ? '<span class="dot running">' +
            activityLabel(session.state.activity?.[id]) +
            "</span>"
          : '<span class="dot">' +
            (session.state.syncErrors?.[id]
              ? tr("同步失敗")
              : mockMode
                ? tr("已完成")
                : session.state.owned.includes(id)
                  ? session.state.shared
                    ? tr("已同步")
                    : tr("已結束")
                  : tr("本機紀錄")) +
            "</span>";
  return { native, activityLabel, status };
}
