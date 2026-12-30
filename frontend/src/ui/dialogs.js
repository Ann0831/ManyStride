import { $ } from "../shared/dom.js";
import { localError } from "../shared/i18n/index.js";

export function createDom({ signal }) {
  const dialog = $("dialog"),
    skillDialog = $("#skillDialog"),
    approvalDialog = $("#approvalDialog"),
    settingsPage = $("#settingsPage"),
    view = $("#view");
  let notice,
    modal = "";
  function toast(e) {
    const t = approvalDialog.open
      ? $("#approvalError")
      : skillDialog.open
        ? $("#skillError")
        : dialog.open
          ? $("#error")
          : $("#toast");
    t.textContent = e.message ? localError(e.message) : e;
    t.hidden = false;
    clearTimeout(notice);
    notice = setTimeout(() => (t.hidden = true), 5000);
  }
  function popup(title, html, name) {
    modal = name;
    $("#title").textContent = title;
    $("#body").innerHTML = html + '<div id="error"></div>';
    dialog.showModal();
  }
  signal.addEventListener("abort", () => clearTimeout(notice), { once: true });
  return {
    dialog,
    skillDialog,
    approvalDialog,
    settingsPage,
    view,
    toast,
    popup,
    get modal() {
      return modal;
    },
  };
}
