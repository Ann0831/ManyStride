import { $, $$ } from "../../shared/dom.js";
import { tr } from "../../shared/i18n/index.js";
import { uiEvents } from "../eventNames.js";

export function createWorkspaceHandlers({
  cards,
  preferences,
  conversations,
  directory,
  dom,
  draftStore,
  inboxUI,
  mockMode,
  navigation,
  panels,
  rules,
  session,
  shell,
  uiBus,
  workspace,
}) {
  uiBus.on(uiEvents.home, ({ newTab } = {}) =>
    newTab ? shell.openTab("home") : shell.show("home"),
  );
  uiBus.on(uiEvents.split, () => shell.show("split"));
  uiBus.on(uiEvents.moveProject, ({ dir, target }) => {
    if (navigation.mode === "home" && workspace.moveProject(dir, target))
      cards.renderIndex();
  });
  uiBus.on(uiEvents.project, async ({ dir, newTab }) => {
    if (newTab) return shell.openTab("project", dir);
    shell.show("project", dir);
  });
  uiBus.on(uiEvents.filterSessions, async ({ dir, filter }) => {
    workspace.projectFilters.set(dir, filter);
    cards.renderIndex();
    $('.sessionFilters [aria-pressed="true"]').focus({
      preventScroll: true,
    });
  });
  uiBus.on(uiEvents.discardDraft, async ({ id, dir }) => {
    if (!session.get(id).draftCategory || draftStore.isSending(id)) return;
    if (
      (draftStore.drafts.get(id) ||
        draftStore.attachments.has(id) ||
        preferences.get(rules.rulesKey(id))) &&
      !confirm(tr("捨棄草稿及其執行原則？"))
    )
      return;
    if (!await preferences.set(rules.rulesKey(id), null)) return;
    if (!session.threads.get(id)?.draftCategory || draftStore.isSending(id)) return;
    conversations.removeDraft(id);
    cards.library();
    if (navigation.mode === "focus") shell.show("project", dir);
    else if (navigation.mode === "split") shell.show("split");
    else cards.renderIndex();
  });
  uiBus.on(uiEvents.open, async ({ id, fromReminder, newTab }) => {
    if (newTab) return shell.openTab("focus", id);
    if (fromReminder) {
      const chat = inboxUI.persistentChats.find((t) => t.id === id);
      if (chat && !session.threads.has(id))
        session.upsert({ ...chat, untitled: !chat.name });
      inboxUI.dismissReminder();
    }
    shell.show("focus", id);
    if (navigation.focusId === id) inboxUI.dismissCompletion(id);
  });
  uiBus.on(uiEvents.reload, async () => {
    await directory.load();
    for (const p of $$("article")) panels.updatePanel(p, true);
    dom.toast(tr("已重新整理"));
  });
  uiBus.on(uiEvents.choose, async () => {
    cards.choose();
  });
  uiBus.on(uiEvents.apply, async () => {
    workspace.applySelection();
    dom.dialog.close();
    shell.show();
  });
  uiBus.on(uiEvents.toggle, async ({ dir }) => {
    const picking = dom.dialog.open && dom.modal === "choose";
    const added = workspace.toggle(dir, picking);
    cards.library();
    if (picking) return;
    if (navigation.mode === "home" || navigation.mode === "project")
      cards.renderIndex();
    else if (navigation.mode === "split")
      shell.show(workspace.pinnedProjects.length ? "split" : "home");
    else if (navigation.mode === "focus")
      shell.show(navigation.mode, navigation.focusId);
    dom.toast(
      added ? tr("專案已加入工作區") : tr("專案已移出工作區，對話與任務仍保留"),
    );
  });
  uiBus.on(uiEvents.help, async () => {
    if (mockMode) {
      dom.popup(
        tr("Mock 模式"),
        "<p>" +
          tr(
            "這裡使用模擬資料，不會連接 Codex、操作檔案或消耗額度。試著在不同對話送出訊息，觀察多個任務同時執行。重新啟動 Mock 後台可重設資料。",
          ) +
          "</p>",
        "help",
      );
      return;
    }
    dom.popup(
      tr("使用說明"),
      "<p>" +
        tr(
          "按專案旁的 ＋ 加入工作區，按 ✓ 移出。點開專案卡片可依更新時間查看對話。工作區儲存在這台電腦。可用右上角切換分割檢視。",
        ) +
        "</p><br><p>" +
        tr(
          "左下角顯示「已連接桌面服務」時，可在桌面和網頁開啟同一對話，任一端處理批准後，另一端會同步更新。按 ↗ 回到 Codex。若為獨立模式，請先完成任務，退出桌面 App 後雙擊 {appName}-macOS.command。",
        ) +
        "</p><br><p>" +
        tr("Enter 送出，Shift + Enter 換行。請保持啟動視窗開啟。") +
        "</p>",
      "help",
    );
  });
  uiBus.on(uiEvents.category, ({ id, value }) => {
    rules.setCategory(id, value);
    shell.refreshCategories();
  });
  uiBus.on(uiEvents.close, () => dom.dialog.close());
  uiBus.on(uiEvents.dismissPersistent, () => inboxUI.dismissReminder());
  uiBus.on(uiEvents.dismissCompletion, () => inboxUI.dismissCompletion());
  return {};
}
