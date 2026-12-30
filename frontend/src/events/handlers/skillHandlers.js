import { $, esc } from "../../shared/dom.js";
import { projectKey, projectName } from "../../shared/projects.js";
import { tr } from "../../shared/i18n/index.js";
import { uiEvents } from "../eventNames.js";

export function createSkillHandlers({
  dom,
  session,
  shell,
  skillManager,
  uiBus,
}) {
  uiBus.on(uiEvents.sessionSkills, async ({ id }) => {
    skillManager.openSessionSkills(id);
  });
  uiBus.on(uiEvents.manageSkills, async () => {
    if (dom.dialog.open) {
      dom.skillDialog.showModal();
      skillManager.editSkill(skillManager.loadSkills()[0]);
      skillManager.syncSkills();
      $("#closeSkills").focus();
    } else shell.show("skills");
  });
  uiBus.on(uiEvents.backFromSkills, async ({ newTab } = {}) => {
    if (newTab) return shell.openTab(...skillManager.skillsBack);
    shell.show(...skillManager.skillsBack);
  });
  uiBus.on(uiEvents.skills, async ({ id, dir }) => {
    const cwd = projectKey(id ? session.get(id).cwd : dir);
    if (!cwd) return dom.toast(tr("請輸入資料夾"));
    dom.popup(
      tr("專案 Skills") + " · " + projectName(cwd),
      '<small class="skillFolder">' +
        esc(cwd) +
        "</small>" +
        skillManager.skillOptions(cwd) +
        '<button type="button" class="primary" id="applySkills">' +
        tr("套用到整個專案") +
        "</button>",
      "skills",
    );
    $("#applySkills").dataset.cwd = cwd;
    skillManager.syncSkills();
    $("#applySkills").dataset.action = "applySkills";
  });
  uiBus.on(uiEvents.applySkills, async ({ cwd, ids }) => {
    const target = $("#applySkills");
    if (
      (await skillManager.assignProjectSkills(cwd, ids)) &&
      target === $("#applySkills")
    )
      dom.dialog.close();
  });
  return {};
}
