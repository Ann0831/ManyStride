import { tr, language } from "../../shared/i18n/index.js";
import { $, esc } from "../../shared/dom.js";

export function createQuota({ api, onChange }) {
  let quotaSnapshot, quotaDate;
  function quotaPeriod(minutes, index) {
    if (!Number.isFinite(minutes) || minutes <= 0)
      return index ? tr("次要額度") : tr("主要額度");
    if (minutes === 10080) return tr("每週");
    if (minutes % 1440 === 0) return tr("{n} 天", { n: minutes / 1440 });
    if (minutes % 60 === 0) return tr("{n} 小時", { n: minutes / 60 });
    return tr("{n} 分鐘", { n: minutes });
  }
  const makeQuotaDate = () =>
    new Intl.DateTimeFormat(language, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  async function refreshQuota(force = false) {
    const button = $("#refreshQuota");
    if (button.disabled || (document.hidden && !force)) return;
    button.disabled = true;
    try {
      quotaSnapshot = await api(
        "quota",
        { refresh: force },
        AbortSignal.timeout(15000),
      );
      renderQuota();
    } catch {
      quotaSnapshot = null;
      renderQuota();
    } finally {
      button.disabled = false;
    }
  }
  function renderQuota() {
    const output = $("#quota");
    if (!quotaSnapshot) {
      output.textContent =
        quotaSnapshot === null
          ? tr("暫時無法取得額度，請稍後重試")
          : tr("讀取中…");
      output.removeAttribute("title");
      onChange();
      return;
    }
    const { windows, balance, checkedAt } = quotaSnapshot;
    const rows = windows.map(({ remaining, minutes, resetsAt }, index) => {
      const period = quotaPeriod(minutes, index);
      const percent = Number(remaining.toFixed(1));
      const reset = Number.isFinite(resetsAt)
        ? resetsAt * 1000 > Date.now()
          ? tr("{date} 重置", { date: quotaDate.format(resetsAt * 1000) })
          : tr("等待額度更新")
        : "";
      return (
        '<div class="' +
        (percent <= 20 ? "low" : "") +
        '"><div class="bar">' +
        period +
        "<strong>" +
        percent +
        "%</strong></div>" +
        '<progress aria-label="' +
        tr("{period}剩餘額度", { period }) +
        '" max="100" value="' +
        percent +
        '"></progress>' +
        reset +
        "</div>"
      );
    });
    if (balance != null && balance !== "")
      rows.push(
        '<div class="bar">' +
          tr("點數餘額") +
          "<strong>" +
          esc(balance) +
          "</strong></div>",
      );
    output.innerHTML = rows.join("") || tr("此帳戶未提供額度資料");
    output.title = tr("上次更新 {date}", { date: quotaDate.format(checkedAt) });
    onChange();
  }
  return {
    refreshQuota,
    renderQuota,
    quotaPeriod,
    makeQuotaDate,
    get quotaSnapshot() {
      return quotaSnapshot;
    },
    set quotaDate(v) {
      quotaDate = v;
    },
  };
}
