import {
  isNewerRelease,
  releaseLine,
  releaseRepository,
} from "../../../shared/versions.js";
import { uiEvents } from "../events/eventNames.js";
import { $, esc } from "../shared/dom.js";
import { tr } from "../shared/i18n/index.js";
import { icon } from "../shared/icons.js";

function notice(response) {
  if (response?.status === "current") return response;
  if (response?.status !== "update") return { status: "unavailable" };
  const { current, latest } = response;
  const installed = releaseLine(current);
  const available = releaseLine(latest);
  if (!installed || !available) {
    // Older servers report commit IDs. Ask for a restart instead of alerting.
    const sha = /^[a-f0-9]{40}$/;
    return {
      status: sha.test(current) && sha.test(latest) ? "legacy" : "unavailable",
    };
  }
  if (!isNewerRelease(installed, available)) return { status: "current" };
  return { ...response, line: available.major + "." + available.minor };
}

export function createNotices({
  preferences,
  api,
  dom,
  listen,
  every,
  mockMode,
  signal,
  uiBus,
}) {
  const badge = $("#noticeBadge");
  const readKey = "seen:";
  let result, checking;
  const visible = () => dom.dialog.open && dom.modal === "notices";

  function content() {
    if (result?.status !== "update") {
      if (!result) return '<p class="hint">' + tr("載入中…") + "</p>";
      if (result.status === "unavailable")
        return '<p class="hint">' + tr("暫時無法檢查更新") + "</p>";
      const hint =
        result.status === "legacy"
          ? "<small>" +
            esc(tr("請重新啟動 {appName} 後台以檢查更新。")) +
            "</small>"
          : "";
      return "<p>" + tr("無通知") + "</p>" + hint;
    }
    return `<div class="updateNotice">
      <strong>${icon("up")}${esc(tr("{appName} 有新版本可更新"))}</strong>
      <code>main · ${result.current} → ${result.latest}</code>
      <p>${esc(tr("請等任務完成後，關閉後台，更新原專案資料夾，再從桌面捷徑啟動。"))}</p>
      <a href="https://github.com/${releaseRepository}/commits/main/" target="_blank" rel="noopener noreferrer">${tr("在 GitHub 查看更新")}${icon("external")}</a>
    </div>`;
  }

  function markVisible() {
    if (result?.status !== "update") {
      badge.hidden = true;
      return;
    }
    const key = readKey + result.line;
    if (visible() && !document.hidden && !dom.approvalDialog.open) {
      preferences.set(key, true);
    }
    badge.hidden = preferences.get(key) === true;
  }

  async function refresh() {
    if (checking || document.hidden) return;
    checking = true;
    try {
      const next = await api("updates");
      if (signal.aborted) return;
      result = notice(next);
    } catch (error) {
      if (signal.aborted) return;
      result = {
        status: error.message === "未知操作" ? "legacy" : "unavailable",
      };
    } finally {
      checking = false;
    }
    if (visible()) $("#noticeList").innerHTML = content();
    markVisible();
  }

  uiBus.on(uiEvents.openNotices, () => {
    dom.popup(
      tr("通知"),
      '<div id="noticeList" aria-live="polite">' + content() + "</div>",
      "notices",
    );
    markVisible();
    refresh();
  });
  if (mockMode) {
    $("#noticeNav").hidden = true;
    return;
  }
  preferences.listen((key) => {
    if (key.startsWith(readKey)) markVisible();
  });
  listen(dom.approvalDialog, "close", markVisible);
  listen(document, "visibilitychange", () => {
    markVisible();
    refresh();
  });
  every(refresh, 15 * 60000);
  refresh();
}
