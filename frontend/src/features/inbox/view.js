import { $, btn, esc } from "../../shared/dom.js";
import { icon } from "../../shared/icons.js";
import { tr } from "../../shared/i18n/index.js";
import { folder, threadName } from "../../shared/projects.js";
import { isApproval, isOptional } from "./policy.js";

export function renderRequest(q, thread, location = "inline") {
  const p = q.p,
    qs = p.questions;
  const heading =
    '<div class="request" data-key="' +
    esc(q.id) +
    '"><strong>' +
    esc(threadName(thread) || folder(thread)) +
    "</strong>" +
    btn(
      "inspect",
      tr("查看相關對話"),
      tr("查看相關對話") + " " + icon("right"),
    );
  if (q.syncing)
    return (
      heading +
      '<p class="hint" role="status" data-syncing>' +
      tr("答案已送出，等待 Codex 同步…") +
      "</p></div>"
    );
  if (qs) {
    const optional = isOptional(q);
    return (
      heading +
      '<p class="hint">' +
      (optional ? tr("可略過，Codex 會繼續執行") : tr("需要你的回答才能繼續")) +
      "</p>" +
      qs
        .map((question, index) =>
          questionField(question, location + "-" + q.id + "-" + index),
        )
        .join("") +
      '<div class="actions">' +
      btn("answer", tr("送出"), tr("送出"), "primary") +
      (optional
        ? btn("skipQuestion", tr("略過，不送出訊息"), tr("略過"))
        : "") +
      "</div></div>"
    );
  }
  const choice = (key, label, css = "") =>
    !q.decisions || q.decisions.includes(key)
      ? btn(key, label, label, css)
      : "";
  return (
    heading +
    "<p>" +
    esc(
      p.reason ||
        (p.permissions ? tr("允許此回合使用以下權限？") : null) ||
        (p.networkApprovalContext
          ? tr("允許網路存取？")
          : p.command
            ? tr("允許執行指令？")
            : tr("允許修改檔案？")),
    ) +
    "</p>" +
    "<pre>" +
    esc(
      [
        p.cwd,
        p.command,
        p.grantRoot,
        p.permissions && JSON.stringify(p.permissions, null, 2),
        p.networkApprovalContext && JSON.stringify(p.networkApprovalContext),
        p.additionalPermissions && JSON.stringify(p.additionalPermissions),
      ]
        .filter(Boolean)
        .join("\n") || tr("請先在對話中查看檔案差異"),
    ) +
    '</pre><div class="actions">' +
    choice(
      "accept",
      p.permissions ? tr("本回合允許") : tr("批准一次"),
      "primary",
    ) +
    choice("acceptForSession", tr("本次工作階段允許")) +
    choice("decline", tr("拒絕")) +
    choice("cancel", tr("取消回合")) +
    "</div>" +
    "</div>"
  );
}
function questionField(x, group) {
  const options = x.options || [];
  const custom = !options.length || x.isOther;
  return (
    '<fieldset data-q="' +
    esc(x.id) +
    '"><legend>' +
    (x.header ? "<small>" + esc(x.header) + "</small>" : "") +
    esc(x.question) +
    "</legend>" +
    options
      .map(
        (o) =>
          '<label class="questionOption"><input type="radio" name="' +
          esc(group) +
          '" value="' +
          esc(o.label) +
          '"><span>' +
          esc(o.label) +
          (o.description ? "<small>" + esc(o.description) + "</small>" : "") +
          "</span></label>",
      )
      .join("") +
    (custom
      ? '<input autocomplete="off" type="' +
        (x.isSecret ? "password" : "text") +
        '" aria-label="' +
        esc(x.question) +
        '" placeholder="' +
        (options.length ? tr("或自行輸入答案") : tr("輸入答案")) +
        '">'
      : "") +
    "</fieldset>"
  );
}

// Each list owns its inputs. Keep the existing nodes for still-pending
// requests so a second request can't interrupt an answer or reset focus.
export function patchRequests(list, requests, epoch, render) {
  if (list.requestEpoch !== epoch) {
    list.replaceChildren();
    list.requestEpoch = epoch;
  }
  const pending = new Map(requests.map((q) => [String(q.id), q]));
  for (const box of [...list.children]) {
    const q = pending.get(box.dataset.key);
    if (!q) box.remove();
    else {
      pending.delete(box.dataset.key);
      if (!!q.syncing !== !!box.querySelector("[data-syncing]"))
        box.outerHTML = render(q);
    }
  }
  for (const q of pending.values())
    list.insertAdjacentHTML("beforeend", render(q));
}

export function renderInbox({
  approvalDialog,
  requests,
  epoch,
  show,
  request,
  notificationLabel,
}) {
  const list = $("#requestList");
  patchRequests(list, requests, epoch, (q) => request(q, "inbox"));
  if (!show) return;
  if (!requests.length && approvalDialog.open) {
    approvalDialog.close();
    return;
  }
  $("#emptyInbox").hidden = requests.length > 0;
  $("#approvalTitle").textContent =
    (requests.length && requests.every(isApproval)
      ? tr("等待批准")
      : tr("待處理請求")) +
    (requests.length ? tr("（{n}）", { n: requests.length }) : "");
  if (!approvalDialog.open) {
    $("#approvalError").textContent = "";
    notificationLabel();
    approvalDialog.showModal();
    list.scrollTop = 0;
  }
}
