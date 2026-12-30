import { appName, tr } from "../../shared/i18n/index.js";
import { threadName, folder } from "../../shared/projects.js";
import { icon } from "../../shared/icons.js";
import { esc, btn, $ } from "../../shared/dom.js";
import { uiEvents } from "../../events/eventNames.js";

export function createPrinciples({
  directory,
  preferences,
  dom,
  listen,
  onRefresh,
  onTitle,
  rules,
  session,
  skillManager,
  uiBus,
  signal,
}) {
  let editor;
  function openRulesUrl() {
    const match = /^#\/sessions\/([^/]+)\/principles$/.exec(location.hash);
    let id;
    try {
      if (match) id = decodeURIComponent(match[1]);
    } catch {}
    if (id?.startsWith("draft:") && rules.savedRules(id).movedTo) {
      id = rules.savedRules(id).movedTo;
      history.replaceState(null, "", rules.rulesUrl(id));
    }
    if (!id || (!session.threads.has(id) && !id.startsWith("draft:"))) {
      dom.view.innerHTML =
        '<div class="overview"><p>' + tr("找不到這個對話。") + "</p></div>";
      return;
    }
    // Reserve a key even while the draft editor has unsaved changes, so the
    // originating tab can redirect it when Codex assigns the real thread ID.
    if (id.startsWith("draft:") && !preferences.get(rules.rulesKey(id)))
      preferences.set(rules.rulesKey(id), {});
    const original = JSON.stringify(preferences.get(rules.rulesKey(id)));
    editor = { id, original, values: rules.savedRules(id), dirty: false };
    renderRules();
  }
  function renderRules() {
    const { id, values, dirty } = editor;
    const draft = id.startsWith("draft:");
    const t = session.threads.get(id);
    const name = draft
      ? tr("新對話") + " · " + id.slice(-6)
      : threadName(session.get(id));
    const label = draft ? tr("草稿") : folder(t || session.get(id));
    onTitle(name + " · " + tr("管理執行原則") + " · " + appName);
    dom.view.className = "ruleBoard";
    dom.view.innerHTML =
      '<div class="rulePage"><div class="ruleHeading"><div><div class="ruleProject">' +
      icon(draft ? "chat" : "folder") +
      esc(label) +
      "</div><h1>" +
      esc(name) +
      "</h1></div>" +
      (draft
        ? ""
        : '<div data-id="' +
          esc(id) +
          '">' +
          btn("open", tr("開啟對話"), icon("chat") + tr("開啟對話")) +
          "</div>") +
      '</div><form id="ruleForm"><div class="ruleGrid">' +
      rules
        .ruleFields()
        .map(
          ([key, title, placeholder], i) =>
            "<label><span><b>0" +
            (i + 1) +
            "</b>" +
            title +
            '</span><textarea name="' +
            key +
            '" rows="4" placeholder="' +
            esc(placeholder) +
            '"></textarea></label>',
        )
        .join("") +
      '</div><div class="ruleFooter"><div><label><input type="checkbox" name="attach">' +
      esc(tr("在 {appName} 送出新回合時附上原則")) +
      "</label><p>" +
      tr("僅套用於此長時間對話。儲存不會啟動任務、修改權限或中斷目前回合。") +
      '</p></div><div class="ruleButtons"><small role="status"></small>' +
      '<button type="button" id="clearRules">' +
      tr("清除原則") +
      "</button>" +
      '<button type="button" id="copyRules">' +
      icon("copy") +
      tr("複製") +
      '</button><button class="primary" type="submit">' +
      icon("check") +
      tr("儲存原則") +
      "</button></div></div></form></div>";
    const form = $("#ruleForm");
    form.dataset.sessionId = id;
    for (const field of form.querySelectorAll("textarea"))
      field.value = values[field.name] || "";
    form.elements.attach.checked = !!values.attach;
    const status = form.querySelector('[role="status"]');
    const clear = $("#clearRules");
    clear.disabled = !values.attach && !rules.rulesText(values);
    status.textContent = dirty
      ? tr("尚未儲存")
      : editor.original !== "null" && editor.original !== "{}"
        ? tr("已儲存於這台電腦")
        : "";
  }

  // Keep the listeners on the stable host when language or session IDs change.
  listen(dom.view, "input", ({ target }) => {
    if (target.form?.id !== "ruleForm") return;
    uiBus.emit(uiEvents.editRules, {
      id: target.form.dataset.sessionId,
      field: target.name,
      value: target.type === "checkbox" ? target.checked : target.value,
    });
  });
  listen(dom.view, "submit", (event) => {
    if (event.target.id !== "ruleForm") return;
    event.preventDefault();
    uiBus.emit(uiEvents.saveRules, { id: event.target.dataset.sessionId });
  });
  listen(dom.view, "click", ({ target }) => {
    const button = target.closest("#clearRules, #copyRules");
    if (button?.form?.id !== "ruleForm") return;
    const name =
      button.id === "clearRules" ? uiEvents.clearRules : uiEvents.copyRules;
    uiBus.emit(name, { id: button.form.dataset.sessionId });
  });

  const fields = new Set([
    "attach",
    ...rules.ruleFields().map(([name]) => name),
  ]);
  const cleanups = [
    uiBus.on(uiEvents.editRules, ({ id, field, value }) => {
      if (!editor || editor.id !== id || !fields.has(field)) return;
      editor.values[field] = value;
      editor.dirty = true;
      $("#clearRules").disabled = false;
      $("#ruleForm [role=status]").textContent = tr("尚未儲存");
    }),
    uiBus.on(uiEvents.saveRules, async ({ id }) => {
      const target = editor;
      if (!target || target.id !== id) return;
      const key = rules.rulesKey(id);
      if (
        JSON.stringify(preferences.get(key)) !== target.original &&
        !confirm(tr("另一個分頁已更新原則，仍要覆寫嗎？"))
      )
        return;
      const values = structuredClone(target.values);
      if (
        !(await preferences.set(key, values)) ||
        editor !== target ||
        editor.id !== id
      )
        return;
      editor.original = JSON.stringify(values);
      if (editor.original !== JSON.stringify(editor.values)) return;
      editor.dirty = false;
      $("#ruleForm [role=status]").textContent = tr("已儲存於這台電腦");
    }),
    uiBus.on(uiEvents.clearRules, async ({ id }) => {
      if (!editor || editor.id !== id) return;
      if (!confirm(tr("清除此對話的執行原則？已送出的訊息會保留。"))) return;
      const target = editor,
        before = JSON.stringify(editor.values);
      const value = id.startsWith("draft:") ? {} : null;
      if (
        !(await preferences.set(rules.rulesKey(id), value)) ||
        editor !== target ||
        editor.id !== id
      )
        return;
      if (JSON.stringify(editor.values) === before) openRulesUrl();
      else editor.original = JSON.stringify(value);
    }),
    uiBus.on(uiEvents.copyRules, async ({ id }) => {
      if (!editor || editor.id !== id) return;
      const text = rules.rulesText(editor.values);
      if (!text) return dom.toast(tr("請先填寫執行原則"));
      await navigator.clipboard.writeText(text);
      if (!signal.aborted && editor?.id === id) dom.toast(tr("已複製"));
    }),
  ];
  signal.addEventListener(
    "abort",
    () => {
      for (const off of cleanups) off();
    },
    { once: true },
  );
  listen(window, "beforeunload", (event) => {
    if (!editor?.dirty && !skillManager.skillEditor?.dirty) return;
    event.preventDefault();
    event.returnValue = true;
  });
  preferences.listen((key, value) => {
    if (
      key.startsWith(rules.categoryPrefix) ||
      key.startsWith(rules.rulesKey(""))
    )
      onRefresh();
    if (!editor || key !== rules.rulesKey(editor.id)) return;
    if (editor.id.startsWith("draft:")) {
      if (!value) {
        editor = null;
        dom.view.textContent = tr("草稿已捨棄。");
        return;
      }
      const { movedTo } = value;
      if (movedTo) {
        editor.id = movedTo;
        editor.original = JSON.stringify(
          preferences.get(rules.rulesKey(movedTo)),
        );
        if (!editor.dirty) editor.values = rules.savedRules(movedTo);
        history.replaceState(null, "", rules.rulesUrl(movedTo));
        renderRules();
        directory
          .load(false)
          .then(() => {
            if (editor?.id === movedTo) renderRules();
          })
          .catch(dom.toast);
        return;
      }
    }
    if (!editor.dirty) openRulesUrl();
  });
  return {
    openRulesUrl,
    renderRules,
    get editor() {
      return editor;
    },
    set editor(v) {
      editor = v;
    },
  };
}
