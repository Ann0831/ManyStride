import { $ } from "../../shared/dom.js";
import { tr } from "../../shared/i18n/index.js";
import { createSkillView } from "./view.js";

export function createSkillEditor(options) {
  const { uiBus, signal, service, catalog, syncSkills, dom } = options;
  let draft;
  const view = createSkillView({ ...options, getDraft: () => draft });
  const current = (target) => !signal.aborted && draft === target;

  function mayLeaveSkill() {
    if (draft?.saving) return false;
    return !draft?.dirty || confirm(tr("捨棄尚未儲存的 Skill 變更？"));
  }

  function editSkill(skill, saved = false) {
    const target = service.createDraft(skill, draft, saved);
    draft = target;
    view.renderSkills();
    if (target.loading) {
      return service.readDocument(target).then(() => {
        if (current(target)) view.updateSkillTools(target);
      });
    }
  }

  function lookup(skillId) {
    const skill = catalog.loadSkills().find((s) => s.id === skillId);
    if (!skill && skillId) throw Error(tr("無法使用"));
    return skill;
  }

  function changed(field) {
    draft.dirty = true;
    view.showDraftChange(draft, field);
  }

  async function whileSaving(operation) {
    const target = draft;
    if (!target || target.loading || target.saving) return;
    target.saving = true;
    view.setSaving(true);
    let focus;
    try {
      return await operation(target);
    } catch (error) {
      focus = error?.field;
      throw error;
    } finally {
      target.saving = false;
      if (current(target)) {
        view.setSaving(false);
        if (focus) view.focus(focus);
      }
    }
  }

  function commit({ skillId, revision }, remove) {
    if (
      !draft ||
      skillId !== draft.original?.id ||
      revision !== (draft.data?.revision ?? draft.original?.revision)
    )
      return;
    return whileSaving(async (target) => {
      const result = await service.commit(target, remove);
      if (result && current(target)) editSkill(result.next, result.saved);
    });
  }

  const handlers = {
    "skill:open"({ skillId }) {
      const skill = lookup(skillId);
      dom.skillDialog.showModal();
      editSkill(skill);
      $("#closeSkills").focus();
      return syncSkills();
    },
    "skill:close"() {
      if (mayLeaveSkill()) dom.skillDialog.close();
    },
    "skill:sync"() {
      if (!mayLeaveSkill()) return;
      if (draft?.dirty) editSkill(draft.original);
      return syncSkills();
    },
    "skill:create"() {
      if (!mayLeaveSkill()) return;
      view.openEditor(true);
      editSkill();
      view.focus("skillName");
    },
    "skill:edit"({ skillId }) {
      const change = skillId !== draft?.original?.id;
      if (change && !mayLeaveSkill()) return;
      view.openEditor();
      if (change) return editSkill(lookup(skillId));
    },
    "skill:updateDraft"({ field, value }) {
      if (!draft || draft.saving) return;
      if (field === "implicit" && draft.scope === "selected") {
        draft.projectAuto = value;
      } else if (
        [
          "name",
          "body",
          "description",
          "scope",
          "implicit",
          "includeDescription",
        ].includes(field)
      ) {
        draft[field] = value;
      } else return;
      changed(field);
    },
    "skill:setProject"({ projectKey, selected }) {
      if (!draft || draft.saving) return;
      if (selected) draft.projectDirs.add(projectKey);
      else {
        draft.projectDirs.delete(projectKey);
        draft.assignedProjects.delete(projectKey);
      }
      changed("project");
    },
    "skill:pin"({ projectKey, pinned }) {
      if (!draft?.projectDirs.has(projectKey) || draft.saving) return;
      if (pinned) draft.assignedProjects.add(projectKey);
      else draft.assignedProjects.delete(projectKey);
      changed("pin");
    },
    "skill:version"({ version }) {
      draft.selectedVersion = version;
    },
    "skill:restore"({ version }) {
      if (!version || !draft?.data || draft.saving) return;
      if (draft.body !== draft.data.document && !mayLeaveSkill()) return;
      return whileSaving(async (target) => {
        await service.restore(target, version);
        if (current(target)) view.showRestored(target);
      });
    },
    "skill:save": (intent) => commit(intent, false),
    "skill:remove": (intent) => commit(intent, true),
  };
  const cleanups = Object.entries(handlers).map(([name, handler]) =>
    uiBus.on(name, handler),
  );
  signal.addEventListener(
    "abort",
    () => {
      for (const off of cleanups) off();
    },
    { once: true },
  );

  return {
    get draft() {
      return draft;
    },
    set draft(value) {
      if (!value) view.unmount();
      draft = value;
    },
    mayLeaveSkill,
    editSkill,
    renderSkills: view.renderSkills,
    renderSkillProjects: view.renderSkillProjects,
  };
}
