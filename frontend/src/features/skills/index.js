import { $ } from "../../shared/dom.js";
import { tr } from "../../shared/i18n/index.js";
import { createSkillCatalog } from "./catalog.js";
import { createSkillService } from "./service.js";
import { createSkillEditor } from "./editor.js";
import { createSkillLabels } from "./labels.js";
import {
  createSkillPicker,
  filterSkillList,
  newChatFolder,
  selectedSkillIds,
} from "./picker.js";

export function createSkills({
  mockMode,
  preferences,
  session,
  workspace,
  navigation,
  dom,
  api,
  toast,
  popup,
  setPageTitle,
  uiBus,
  domainBus,
  signal,
}) {
  const { dialog, skillDialog } = dom;
  let skillsBack;
  const catalog = createSkillCatalog({
    preferences,
    mockMode,
    session,
    api,
    domainBus,
    signal,
  });
  const labels = createSkillLabels({ workspace, catalog });
  const service = createSkillService({
    api,
    catalog,
    session,
    domainBus,
    confirm: (message) => window.confirm(message),
  });
  const editor = createSkillEditor({
    mockMode,
    session,
    workspace,
    dom,
    setPageTitle,
    uiBus,
    signal,
    labels,
    catalog,
    service,
    syncSkills,
  });
  const picker = createSkillPicker({
    session,
    navigation,
    dom,
    catalog,
    labels,
    toast,
    popup,
    syncSkills,
    uiBus,
    signal,
  });

  function showStatus(text) {
    const status = $("#syncStatus");
    if (status) status.textContent = text;
  }

  function refreshEditor() {
    const { draft } = editor;
    if (!draft || draft.dirty || draft.saving) return;
    if (!draft.original) return editor.renderSkills();
    const all = catalog.loadSkills();
    editor.editSkill(all.find((s) => s.id === draft.original.id) ?? all[0]);
  }

  async function syncSkills() {
    const dir = dialog.open
      ? ($("#applySkills")?.dataset.cwd ??
        $("#sessionSkills")?.dataset.project ??
        newChatFolder())
      : undefined;
    const { draft } = editor;
    const cwds = draft
      ? [
          ...workspace.projects().keys(),
          ...workspace.pinnedProjects,
          dir,
          draft.original?.catalogCwd,
        ].filter(Boolean)
      : [dir].filter(Boolean);
    showStatus(
      catalog.canReadSkills() ? tr("正在讀取…") : catalog.skillRestartHint(),
    );
    try {
      const refreshing = catalog.refresh(cwds, !!draft);
      const request = catalog.request;
      const data = await refreshing;
      if (!data || signal.aborted || request !== catalog.request) return;
      if (dialog.open) picker.refreshSkillOptions();
      refreshEditor();
      showStatus(data.errors ? tr("部分專案無法同步") : tr("已同步"));
      return data;
    } catch (error) {
      showStatus(tr("同步失敗"));
      if (editor.draft || (dialog.open && $("#body .skillChoices")))
        toast(error);
    }
  }

  // A nested editor must not discard the picker's draft or pending choices.
  skillDialog.addEventListener(
    "cancel",
    (event) => {
      if (!editor.mayLeaveSkill()) event.preventDefault();
    },
    { signal },
  );
  skillDialog.addEventListener(
    "close",
    () => {
      editor.draft = null;
      skillDialog.replaceChildren();
      if ($("#sessionSkills")) return picker.refreshSessionSkills();
      picker.refreshSkillOptions();
      $("#body .skillManage")?.focus();
    },
    { signal },
  );
  preferences.listen((key) => {
    if (key !== "skills") return;
    catalog.invalidate();
    if (
      !mockMode &&
      (editor.draft || (dialog.open && $("#body .skillChoices")))
    )
      syncSkills();
    picker.refreshSessionSkills();
    if (dialog.open) picker.refreshSkillOptions();
    if (editor.draft?.dirty) {
      $("#skillForm [role=status]").textContent = tr("其他分頁已更新 Skills");
      return;
    }
    refreshEditor();
  });

  return {
    get skillEditor() {
      return editor.draft;
    },
    set skillEditor(value) {
      editor.draft = value;
    },
    get skillsBack() {
      return skillsBack;
    },
    set skillsBack(value) {
      skillsBack = value;
    },
    get catalogVersion() {
      return catalog.version;
    },
    loadSkills: catalog.loadSkills,
    newChatFolder,
    syncSkills,
    skillInputs: catalog.skillInputs,
    assignedSkills: catalog.assignedSkills,
    assignProjectSkills(cwd, ids) {
      return catalog.assignProjectSkills(
        cwd,
        ids,
        $("#clearLegacyPins")?.checked,
      );
    },
    ...picker,
    filterSkillList,
    selectedSkillIds,
    mayLeaveSkill: editor.mayLeaveSkill,
    editSkill: editor.editSkill,
    renderSkillProjects: editor.renderSkillProjects,
    renderSkills: editor.renderSkills,
  };
}
