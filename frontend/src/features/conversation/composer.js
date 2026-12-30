import uploads from "../../../../shared/uploads.cjs";
import { tr } from "../../shared/i18n/index.js";
import { icon } from "../../shared/icons.js";
import { $$, esc, btn, $ } from "../../shared/dom.js";
import { imageButton } from "../../shared/media/preview.js";

export function createComposer({ dom, draftStore, session }) {
  const effortNames = new Map(
    Object.entries({
      none: "停用推理",
      minimal: "最低",
      low: "低",
      medium: "中",
      high: "高",
      xhigh: "特高",
      max: "最大",
      ultra: "Ultra",
    }),
  );
  function effortName(key) {
    if (key === "persistent") return "∞ " + tr("Persistent");
    return effortNames.has(key) ? tr(effortNames.get(key)) : key;
  }
  // The category is for organization. The picker edits the next turn, so it
  // must not override the running turn's badge when the user changes effort.
  function renderMode(el) {
    const id = el.dataset.id;
    const active = session.running(id);
    const toggle = el.querySelector(".planMode");
    const plan = session.state.planModes?.[id];
    const choice = draftStore.choicesByThread.get(id);
    toggle.checked = choice?.collaborationMode
      ? choice.collaborationMode === "plan"
      : !!plan;
    toggle.nextElementSibling.textContent = active
      ? tr("下輪規劃")
      : tr("規劃模式");
    const planning = active ? !!plan : toggle.checked;
    const level = el.querySelector(".effort");
    const current = session.get(id).reasoningEffort;
    const effort = active
      ? (el.liveEffort ?? plan?.effort ?? current)
      : level.value || current;
    const kind =
      active && session.disconnected
        ? "unknown"
        : effort === "persistent"
          ? "persistent"
          : planning
            ? "plan"
            : effort
              ? "normal"
              : "unknown";
    const badge = el.querySelector(".modeBadge");
    const composer = el.querySelector(".composer");
    const label =
      kind === "persistent"
        ? (planning ? tr("規劃模式") + " · " : "") + tr("Persistent")
        : kind === "plan"
          ? tr("規劃模式")
          : kind === "normal"
            ? tr("一般模式")
            : active
              ? tr("模式未確認")
              : tr("預設模式");
    const text = active ? tr("本輪") + " · " + label : label;
    if (composer.dataset.mode !== kind || badge.textContent !== text) {
      composer.dataset.mode = kind;
      badge.innerHTML =
        icon(
          kind === "persistent"
            ? "infinity"
            : kind === "normal" || kind === "plan"
              ? "chat"
              : "help",
        ) + text;
    }
  }
  function modelControls() {
    return (
      '<div class="model-controls"><select title="' +
      tr("模型") +
      '" aria-label="' +
      tr("模型") +
      '" class="model"></select><label class="effort-label"><span>' +
      tr("推理強度") +
      '</span><select aria-label="' +
      tr("推理強度") +
      '" class="effort"></select></label><label class="planToggle"><input type="checkbox" class="planMode"><span>' +
      tr("規劃模式") +
      "</span></label></div>"
    );
  }
  function configureControls(el, selection) {
    const id = el.dataset.id;
    const thread = session.get(id);
    const saved = selection ?? draftStore.choicesByThread.get(id);
    const plan = session.state.planModes?.[id];
    const modelSelect = el.querySelector(".model");
    const level = el.querySelector(".effort");
    const fallback =
      draftStore.models.find((m) => m.isDefault) ?? draftStore.models[0];
    const modelName =
      saved?.model || plan?.model || thread.model || fallback?.model || "";
    const model = draftStore.models.find((m) => m.model === modelName);
    const options = draftStore.models.map(
      (m) => new Option(m.displayName || m.model, m.model),
    );
    if (!model)
      options.unshift(new Option(modelName || tr("預設模型"), modelName));
    modelSelect.replaceChildren(...options);
    modelSelect.value = modelName;
    const supported = model?.supportedReasoningEfforts || [];
    const current = modelName === thread.model ? thread.reasoningEffort : null;
    const preferred =
      saved?.effort || plan?.effort || current || model?.defaultReasoningEffort;
    const levels = supported.map(({ reasoningEffort: key, description }) => {
      const option = new Option(
        effortName(key) +
          (key === model.defaultReasoningEffort ? tr("（預設）") : ""),
        key,
      );
      option.title = description || key;
      return option;
    });
    if (!levels.length)
      levels.push(new Option(effortName(current) || tr("預設"), ""));
    level.replaceChildren(...levels);
    level.disabled = !supported.length;
    level.value =
      supported.find((c) => c.reasoningEffort === preferred)?.reasoningEffort ??
      model?.defaultReasoningEffort ??
      "";
    if (level.selectedIndex < 0) level.selectedIndex = 0;
    level.title = level.disabled
      ? tr("此模型未提供強度選項，可切換其他模型")
      : tr("調整下一回合的推理強度");
    const toggle = el.querySelector(".planMode");
    if (id || saved)
      toggle.checked = saved?.collaborationMode
        ? saved.collaborationMode === "plan"
        : !!plan;
    toggle.disabled = !session.state.planModes || !modelName;
    toggle.parentElement.title = !session.state.planModes
      ? tr("請重新啟動 {appName} 後台以使用規劃模式。")
      : !modelName
        ? tr("請先選擇模型與有效的模式。")
        : tr("先討論並提出計畫。關閉規劃模式後，再送出執行指令。");
    if (saved && id) draftStore.choicesByThread.set(id, selectedSettings(el));
    if (id) renderMode(el);
  }
  function selectedSettings(el) {
    const planning = el.querySelector(".planMode").checked;
    return {
      model: el.querySelector(".model").value,
      effort: el.querySelector(".effort").value,
      ...((planning || session.state.planModes?.[el.dataset.id]) && {
        collaborationMode: planning ? "plan" : "default",
      }),
    };
  }
  function refreshControls() {
    for (const el of $$("article")) configureControls(el);
    if (dom.dialog.open && dom.modal === "new") configureControls(dom.dialog);
  }
  function updateInputHint(input) {
    const hint = input.nextElementSibling;
    if (!hint?.classList.contains("longInputHint")) return;
    const label = uploads.isLongInput(input.value)
      ? tr("送出時會將完整訊息存成 input.txt")
      : "";
    if (hint.textContent !== label) hint.textContent = label;
  }
  function attachment(el) {
    const input = el.querySelector(".composer textarea, #prompt");
    if (input) updateInputHint(input);
    const file = draftStore.attachments.get(el.dataset.id || dom.dialog);
    if (el === dom.dialog && dom.modal === "new") updateCreateLabel();
    const box = el.querySelector(".attachment");
    if (!box) return;
    if (!file) {
      box.replaceChildren();
      return;
    }
    const { name, upload, url } = file;
    const preview = upload
      ? uploads.videoType(name)
        ? btn("previewUpload", tr("影片預覽"), icon("play"))
        : icon("file")
      : url
        ? imageButton(url, name)
        : tr("讀取中…");
    const size =
      upload &&
      (upload.size >= 1e6
        ? (upload.size / 1e6).toFixed(1) + " MB"
        : Math.ceil(upload.size / 1000) + " KB");
    box.innerHTML =
      preview +
      '<span class="clip" title="' +
      esc(name) +
      '">' +
      esc(name) +
      "</span>" +
      (size ? '<span class="fileSize">' + size + "</span>" : "") +
      btn("clear", tr("移除附件"), icon("x"));
  }
  function attachFile(el, file) {
    if (!file) return;
    const id = el.dataset.id || dom.dialog;
    const draft = { name: file.name || tr("圖片"), owner: id };
    if (/^image\/(png|jpeg|webp)$/.test(file.type)) {
      if (file.size > 6000000) return dom.toast(tr("圖片請小於 6 MB"));
    } else {
      if (file.type.startsWith("image/"))
        return dom.toast(tr("請選擇 PNG、JPEG 或 WebP 圖片。"));
      if (!uploads.validName(file.name))
        return dom.toast(tr("附件格式不支援或檔名無效。"));
      if (!file.size || file.size > uploads.maxBytes)
        return dom.toast(tr("附件不可為空，且不得超過 250 MB。"));
      draft.upload = file;
    }
    draftStore.attachments.set(id, draft);
    attachment(el);
    if (draft.upload) return;
    const reader = new FileReader();
    const refresh = () => {
      const panel =
        draft.owner === dom.dialog
          ? dom.dialog
          : $$("article").find((p) => p.dataset.id === draft.owner);
      if (panel) attachment(panel);
    };
    const failed = () => {
      if (draftStore.attachments.get(draft.owner) !== draft) return;
      draftStore.attachments.delete(draft.owner);
      refresh();
      dom.toast(tr("無法讀取這張圖片。"));
    };
    reader.onerror = failed;
    reader.onload = async () => {
      if (draftStore.attachments.get(draft.owner) !== draft) return;
      const image = new Image();
      image.src = reader.result;
      try {
        await image.decode();
      } catch {
        return failed();
      }
      if (draftStore.attachments.get(draft.owner) !== draft) return;
      draft.url = reader.result;
      refresh();
    };
    reader.readAsDataURL(file);
  }
  function attachmentTarget(target) {
    if (target.closest("article .composer")) return target.closest("article");
    if (dom.dialog.open && dom.modal === "new" && dom.dialog.contains(target))
      return dom.dialog;
  }
  function updateCreateLabel() {
    const action = $('#body [data-action="create"]');
    if (!action) return;
    const label =
      $("#prompt").value.trim() || draftStore.attachments.has(dom.dialog)
        ? tr("建立並送出")
        : tr("開啟空白對話");
    action.textContent = action.title = label;
    action.setAttribute("aria-label", label);
  }
  return {
    updateInputHint,
    attachmentFields:
      '<small class="longInputHint" role="status"></small><small class="attachment"></small>',
    fileInput: '<input type="file" accept="' + uploads.accept + '" hidden>',
    modelControls,
    selectedSettings,
    configureControls,
    refreshControls,
    renderMode,
    attachment,
    attachFile,
    attachmentTarget,
    updateCreateLabel,
  };
}
