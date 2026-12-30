import { tr } from "../../shared/i18n/index.js";
import { esc } from "../../shared/dom.js";
import { icon } from "../../shared/icons.js";

export function createRules({ preferences, session }) {
  const categoryPrefix = "long:";
  const rulesKey = (id) => "rules:" + id;
  const rulesUrl = (id) =>
    "/#/sessions/" + encodeURIComponent(id) + "/principles";
  // Categories belong to ManyStride. They never change a turn's effort or permissions.
  function category(id) {
    return (
      session.threads.get(id)?.draftCategory ??
      (preferences.get(categoryPrefix + id) ? "long" : "normal")
    );
  }
  function setCategory(id, value) {
    const t = session.threads.get(id);
    if (t?.draftCategory) session.upsert({ ...t, draftCategory: value });
    else preferences.set(categoryPrefix + id, value === "long" ? true : null);
  }
  function created(id, kind, draftId) {
    if (!draftId || !preferences.get(rulesKey(draftId)))
      return setCategory(id, kind);
    // Redirect any open draft editor in the same write as the category.
    return preferences.update({
      [rulesKey(draftId)]: { movedTo: id },
      [categoryPrefix + id]: kind === "long" ? true : null,
    });
  }
  function categorySelect(value) {
    return (
      '<select class="sessionCategory" aria-label="' +
      tr("對話分類") +
      '" title="' +
      tr("分類僅供整理，不會啟動持續模式。") +
      '">' +
      '<option value="normal">' +
      tr("一般") +
      "</option>" +
      '<option value="long"' +
      (value === "long" ? " selected" : "") +
      ">" +
      tr("長時間") +
      "</option></select>"
    );
  }
  function rulesLink(id) {
    if (category(id) !== "long") return "";
    const values = savedRules(id);
    const enabled = values.attach && rulesText(values);
    return (
      '<a class="rulesLink' +
      (enabled ? " attached" : "") +
      '" target="_blank" rel="noopener" href="' +
      esc(rulesUrl(id)) +
      '" title="' +
      tr("在新分頁管理執行原則") +
      '">' +
      icon("sliders") +
      tr("管理執行原則") +
      icon("external") +
      "</a>"
    );
  }
  // Keep the editor on a hash route so a bookmarked URL also works on an
  // existing ManyStride server. Only the session identifier goes in the URL.
  function ruleFields() {
    return [
      ["outcome", tr("最終目標"), tr("希望完成什麼成果？")],
      ["verification", tr("驗收標準"), tr("用哪些測試、指標或證據確認完成？")],
      ["constraints", tr("執行限制"), tr("哪些行為、資料或相容性必須保留？")],
      [
        "boundaries",
        tr("權限與資源"),
        tr("可使用哪些工具？哪些操作或支出要先批准？"),
      ],
      [
        "iteration",
        tr("迭代策略"),
        tr("每輪如何評估結果、記錄進度並決定下一步？"),
      ],
      ["stop", tr("停損與請示"), tr("達到哪些條件就要暫停並請你決定？")],
    ];
  }
  function savedRules(id) {
    return structuredClone(preferences.get(rulesKey(id)) ?? {});
  }
  function rulesText(values) {
    return ruleFields()
      .flatMap(([key, label]) => {
        const text = values[key]?.trim();
        return text ? ["### " + label + "\n" + text] : [];
      })
      .join("\n\n");
  }
  function withRules(id, text) {
    if (!id || category(id) !== "long") return text;
    const values = savedRules(id);
    const rules = values.attach && rulesText(values);
    return rules
      ? [text, "## " + tr("長期 Agent 執行原則"), rules]
          .filter(Boolean)
          .join("\n\n")
      : text;
  }
  return {
    categoryPrefix,
    rulesKey,
    rulesUrl,
    category,
    created,
    setCategory,
    categorySelect,
    rulesLink,
    ruleFields,
    savedRules,
    rulesText,
    withRules,
  };
}
