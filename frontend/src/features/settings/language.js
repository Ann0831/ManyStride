import { $$, $ } from "../../shared/dom.js";
import {
  setLanguage,
  language,
  tr,
  localizeStatic,
  resolveLanguage,
} from "../../shared/i18n/index.js";
import { languagePicker } from "../../shared/i18n/picker.js";
import { createFontScale } from "./fontScale.js";
import { domainEvents } from "../../events/eventNames.js";
export function createSettings({
  preferences,
  cards,
  composer,
  domainBus,
  inboxUI,
  listen,
  panels,
  principles,
  quota,
  session,
  shell,
  skillManager,
  workspace,
}) {
  function relabelRequests() {
    const requests = new Map(
      session.state.requests.map((q) => [String(q.id), q]),
    );
    for (const box of $$("#requestList .request, .asks .request")) {
      const q = requests.get(box.dataset.key);
      if (!q) continue;
      const template = document.createElement("template");
      template.innerHTML = inboxUI.request(
        q,
        box.closest("#requestList") ? "inbox" : "inline",
      );
      const oldFields = box.querySelectorAll("input, textarea");
      template.content
        .querySelectorAll("input, textarea")
        .forEach((field, i) => {
          if (!oldFields[i]) return;
          if (field.type === "radio") field.checked = oldFields[i].checked;
          else field.value = oldFields[i].value;
        });
      box.replaceWith(template.content);
    }
  }
  function applyLanguage() {
    setLanguage(languagePicker.value);
    document.documentElement.lang = language;
    shell.setPageTitle();
    workspace.threadDate = workspace.makeThreadDate();
    quota.quotaDate = quota.makeQuotaDate();
    localizeStatic(document);
    localizeStatic($("#empty").content);
    shell.renderConnection();
    quota.renderQuota();
    inboxUI.renderReminder();
    inboxUI.notificationLabel();
    shell.desktopNotice();
    cards.library();
    shell.renderCrumb();
    shell.renderTools();
    cards.renderIndex();
    if (principles.editor) principles.renderRules();
    if (skillManager.skillEditor) skillManager.renderSkills();
    relabelRequests();
    // Keep the composer, its draft and attachments, and the current scroll position.
    for (const el of $$("article")) {
      el.querySelector(".panelTitle").innerHTML = panels.panelTitle(
        el.dataset.id,
      );
      const inputs = el.querySelector(".composer");
      // Preserve in-flight button states and the file input.
      for (const [selector, label] of [
        ["[data-action=image]", tr("附加檔案")],
        ["[data-action=send]", tr("送出")],
        [".model", tr("模型")],
        [".effort", tr("推理強度")],
      ]) {
        const control = inputs.querySelector(selector);
        control.title = label;
        control.setAttribute("aria-label", label);
      }
      inputs.querySelector("textarea").setAttribute("aria-label", tr("訊息"));
      composer.configureControls(el);
      composer.attachment(el);
      const progress = el.querySelector(".liveProgress");
      if (progress) {
        progress.setAttribute("aria-label", tr("目前進度"));
        progress.progress = null;
        panels.paintProgress(el);
      }
      panels.updatePanel(el);
    }
  }
  function followBrowser() {
    if (languagePicker.value !== "auto" || resolveLanguage("auto") === language)
      return;
    // A native modal blocks the picker. Defer a browser locale change until it closes.
    const open = $("dialog[open]");
    if (open) listen(open, "close", followBrowser, { once: true });
    else changeLanguage();
  }
  function changeLanguage(value = languagePicker.value) {
    languagePicker.value = value ?? "en";
    applyLanguage();
    domainBus.emit(domainEvents.languageChanged, { language });
  }
  listen(window, "languagechange", followBrowser);
  preferences.listen((key, value) => {
    if (key === "language") changeLanguage(value);
  });

  return {
    applyLanguage,
    changeLanguage,
    changeFontScale: createFontScale(preferences),
  };
}
