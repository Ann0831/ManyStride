import { tr } from "../../shared/i18n/index.js";
import { esc, btn, $ } from "../../shared/dom.js";
import { icon } from "../../shared/icons.js";
import { uiEvents } from "../eventNames.js";

export function createCreationHandlers({
  api,
  composer,
  conversations,
  dom,
  draftStore,
  mockMode,
  navigation,
  rules,
  session,
  skillManager,
  uiBus,
  workspace,
}) {
  uiBus.on(uiEvents.new, async ({ dir }) => {
    draftStore.attachments.delete(dom.dialog);
    dom.popup(
      tr("新增對話"),
      '<label for="cwd">' +
        tr("專案資料夾") +
        '</label><div class="folderField"><input class="field" id="cwd" list="dirs" value="' +
        esc(navigation.currentProject || session.state.cwd) +
        '">' +
        (session.state.folderPicker
          ? btn(
              "chooseFolder",
              tr("選擇資料夾"),
              icon("folder") + tr("選擇資料夾"),
            )
          : "") +
        '</div><datalist id="dirs">' +
        [...new Set([...session.threads.values()].map((t) => t.cwd))]
          .map((d) => '<option value="' + esc(d) + '">')
          .join("") +
        '</datalist><div class="newCategory"><label>' +
        tr("對話分類") +
        rules.categorySelect(
          navigation.mode === "project"
            ? workspace.projectFilters.get(dir)
            : "normal",
        ) +
        "</label><small>" +
        tr("分類僅供整理，不會啟動持續模式。") +
        '</small></div><textarea class="field" rows="5" id="prompt" placeholder="' +
        tr("希望 Codex 完成什麼？") +
        '"></textarea>' +
        composer.attachmentFields +
        composer.fileInput +
        btn("image", tr("附加檔案"), icon("plus") + " " + tr("附加檔案")) +
        '<details class="newSkills"><summary>' +
        tr("專案 Skills") +
        "</summary>" +
        skillManager.skillOptions(
          navigation.currentProject || session.state.cwd,
        ) +
        "</details>" +
        composer.modelControls() +
        (mockMode
          ? '<p class="hint">' + tr("僅建立模擬對話，不會讀寫專案。") + "</p>"
          : '<p class="hint">' +
            tr("可寫入專案 · 依請求批准。送出後會將所屬專案加入工作區。") +
            "</p>") +
        btn("create", tr("開啟空白對話"), tr("開啟空白對話"), "primary"),
      "new",
    );
    composer.configureControls(dom.dialog);
    skillManager.syncSkills();
  });
  uiBus.on(uiEvents.folderChanged, () => {
    skillManager.refreshSkillOptions();
    return skillManager.syncSkills();
  });
  uiBus.on(uiEvents.chooseFolder, async () => {
    const input = $("#cwd");
    const create = $('#body [data-action="create"]');
    if (create.disabled) return;
    input.readOnly = create.disabled = true;
    try {
      const { cwd } = await api("chooseFolder", {
        cwd: skillManager.newChatFolder(),
      });
      if (!cwd || !dom.dialog.open || !input.isConnected) return;
      input.dataset.picked = input.value = cwd;
      input.scrollLeft = input.scrollWidth;
      skillManager.refreshSkillOptions();
      await skillManager.syncSkills();
    } catch (error) {
      if (dom.dialog.open && input.isConnected) dom.toast(error);
    } finally {
      input.readOnly = create.disabled = false;
    }
  });
  uiBus.on(
    uiEvents.create,
    async ({ cwd, text, settings, kind, selection, epoch }) => {
      if (!cwd) return dom.toast(tr("請輸入資料夾"));
      const file = draftStore.attachments.get(dom.dialog);
      if (file && !file.url && !file.upload)
        return dom.toast(tr("正在讀取圖片，請稍候再送出。"));
      await conversations.createSession({
        cwd,
        text,
        file,
        settings,
        kind,
        selection,
        epoch,
      });
    },
  );
}
