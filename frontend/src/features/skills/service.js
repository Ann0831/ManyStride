import skillNames from "../../../../shared/skill-names.cjs";
import { tr } from "../../shared/i18n/index.js";
import { projectKey } from "../../shared/projects.js";
import { supportsProjectLinks, skillScope } from "./catalog.js";

// Editing is local until save. Native documents stay revision-checked by the API.
export function createSkillService({
  api,
  catalog,
  session,
  domainBus,
  confirm,
}) {
  const {
    canManageSkills,
    canScopeProjects,
    canAutoProjects,
    canSaveSkill,
    localSkills,
    loadSkills,
    savedSkills,
    skillRestartHint,
    storeSkills,
    publishSkill,
  } = catalog;

  function createDraft(skill, previous, saved) {
    const external = skill?.category === "native";
    const draft = {
      saved,
      selectedVersion:
        !saved && skill && previous?.original?.id === skill.id
          ? previous.selectedVersion
          : undefined,
      original: skill,
      name: skill?.name ?? "",
      description: skill?.description ?? "",
      includeDescription: !!skill?.includeDescription,
      body: skill?.body ?? "",
      projectDirs: new Set(skill?.allowedProjects),
      assignedProjects: new Set(skill?.assignedProjects),
      scope: skill ? skillScope(skill) : "all",
      implicit: skill?.implicit ?? !skill,
      projectAuto: skill?.allowedProjects ? !!skill.projectAuto : true,
      dirty: false,
      needsRestart: !canManageSkills(),
    };
    if (external) {
      draft.loading = true;
      draft.ref = { skillId: skill.id, cwd: skill.catalogCwd };
    }
    return draft;
  }

  async function readDocument(draft) {
    try {
      const data = await api("skillDocument", draft.ref);
      draft.data = data;
      draft.body = data.document;
      draft.implicit = !data.allowedProjects && data.implicit === true;
      if (data.editable && !draft.dirty) {
        draft.scope = skillScope(data);
        draft.projectAuto = data.allowedProjects ? !!data.projectAuto : true;
        draft.projectDirs = new Set(data.allowedProjects);
      }
    } catch (error) {
      draft.loadError = error;
    } finally {
      draft.loading = false;
    }
  }

  async function restore(draft, version) {
    const result = await api("skillHistory", { ...draft.ref, version });
    draft.body = result.document;
    draft.dirty = true;
  }

  function prepare(draft, remove) {
    const { original, needsRestart } = draft;
    const current = original?.id;
    const external = original?.category === "native";
    const threads = session.threads;
    if (
      !canSaveSkill(original) ||
      (!canManageSkills() && (remove || !needsRestart))
    )
      throw Error(skillRestartHint());
    // A legacy catalog lacks scope information. Keep other local records intact.
    const all = needsRestart ? localSkills() : loadSkills();
    const index = all.findIndex((s) => s.id === current);
    if (
      original &&
      savedSkills() !== null &&
      (original.name !== all[index]?.name ||
        !!original.includeDescription !== !!all[index]?.includeDescription ||
        original.revision !== all[index]?.revision ||
        (!external && original.body !== all[index]?.body) ||
        JSON.stringify(original.assignedProjects ?? []) !==
          JSON.stringify(all[index]?.assignedProjects ?? []) ||
        JSON.stringify(original.sessions) !==
          JSON.stringify(all[index]?.sessions)) &&
      !confirm(tr("另一個分頁已修改這個 Skill。仍要覆寫嗎？"))
    )
      return;
    let next;
    const assignedProjects = [...draft.assignedProjects].filter(
      (dir) => draft.scope === "all" || draft.projectDirs.has(dir),
    );
    // Preserve legacy pins without widening them to the whole project.
    const sessions = (all[index]?.sessions ?? []).filter(
      (id) =>
        !threads.has(id) ||
        (!assignedProjects.includes(projectKey(threads.get(id).cwd)) &&
          (draft.scope === "all" ||
            !canScopeProjects() ||
            draft.projectDirs.has(projectKey(threads.get(id).cwd)))),
    );
    const allowedProjects =
      draft.scope === "selected" ? [...draft.projectDirs].sort() : null;
    const projectAuto =
      !!allowedProjects &&
      canAutoProjects() &&
      supportsProjectLinks(draft) &&
      draft.projectAuto;
    const implicit = allowedProjects ? projectAuto : draft.implicit;
    const includeDescription = implicit && draft.includeDescription;
    if (!remove && allowedProjects && !canAutoProjects())
      throw Error(tr("請重啟 {appName} 後台以設定專案範圍。"));
    if (!remove && allowedProjects && !canScopeProjects())
      throw Error(tr("請重啟 {appName} 後台以設定專案範圍。"));
    if (!remove && allowedProjects && !allowedProjects.length)
      throw Error(tr("請至少選擇一個專案。"));
    if (remove) {
      if (
        !confirm(
          external
            ? tr("封存此 Skill 並解除所有指派？")
            : tr("刪除此 Skill 並解除所有指派？已送出的訊息會保留。"),
        )
      )
        return;
      if (index >= 0) all.splice(index, 1);
      next = all[0];
    } else if (external) {
      next = {
        ...original,
        includeDescription,
        sessions,
        assignedProjects,
        allowedProjects,
        projectAuto,
        allowedSessions: null,
      };
      if (index < 0) throw Error(tr("同步失敗"));
      all[index] = next;
    } else {
      const name = draft.name.trim(),
        description = draft.description.trim(),
        body = draft.body.trim();
      if (!name || !body) throw Error(tr("請填寫名稱和 Skill 指示。"));
      const nativeName =
        (name === original?.name && original.nativeName) ||
        skillNames.suggest(name === original?.name ? current : undefined, name);
      if (canManageSkills() && !skillNames.valid(nativeName))
        throw Object.assign(
          Error(
            tr("請使用中文或小寫字母命名，可搭配數字和連字號，最多 63 字元。"),
          ),
          { field: "skillName" },
        );
      if (
        all.some(
          (s) =>
            s.id !== current &&
            (s.name === name || (nativeName && s.nativeName === nativeName)),
        )
      )
        throw Object.assign(Error(tr("已有同名 Skill，請換個名稱。")), {
          field: "skillName",
        });
      next = {
        revision: original?.revision,
        id: current ?? crypto.randomUUID(),
        name,
        ...(description && { description }),
        includeDescription,
        nativeName,
        body,
        sessions,
        assignedProjects,
        allowedProjects,
        projectAuto,
        implicit,
        updatedAt:
          !original ||
          name !== original.name ||
          description !== (original.description ?? "") ||
          nativeName !== original.nativeName ||
          body !== original.body ||
          projectAuto !== !!original.projectAuto ||
          JSON.stringify(allowedProjects) !==
            JSON.stringify(original.allowedProjects ?? null)
            ? Date.now()
            : original.updatedAt,
      };
      if (index < 0) all.push(next);
      else all[index] = next;
    }

    return {
      all,
      current,
      index,
      next,
      external,
      needsRestart,
      implicit,
      allowedProjects,
      projectAuto,
    };
  }

  async function commit(draft, remove) {
    await catalog.requireCurrent();
    const previous = savedSkills();
    const prepared = prepare(draft, remove);
    if (!prepared) return;
    const {
      all,
      current,
      index,
      external,
      needsRestart,
      implicit,
      allowedProjects,
      projectAuto,
    } = prepared;
    let { next } = prepared;
    const personal = draft.data?.personal;
    const saveDocument =
      !remove &&
      external &&
      draft.data?.editable &&
      (draft.body !== draft.data.document ||
        (canScopeProjects() &&
          draft.data.implicit !== null &&
          (draft.data.needsProjectLinks ||
            implicit !== draft.data.implicit ||
            projectAuto !== !!draft.data.projectAuto ||
            draft.data.allowedSessions ||
            JSON.stringify(allowedProjects) !==
              JSON.stringify(draft.data.allowedProjects ?? null))));
    if (external && remove) {
      if (!personal) throw Error(tr("此 Skill 無法直接修改。"));
      await api("archiveSkill", {
        ...draft.ref,
        revision: draft.data.revision,
      });
      catalog.updateEntry(current, null);
    } else if (saveDocument) {
      const result = await api("saveSkillDocument", {
        ...draft.ref,
        revision: draft.data.revision,
        document: draft.body,
        ...(canScopeProjects() &&
          draft.data.implicit !== null && {
            implicit,
            allowedProjects,
            projectAuto,
          }),
      });
      next.updatedAt = result.updatedAt ?? next.updatedAt;
      Object.assign(next, {
        nativeName: result.nativeName ?? next.nativeName,
        path: result.path ?? next.path,
        originPath: result.originPath,
        catalogCwd: result.allowedProjects?.[0] ?? next.catalogCwd,
        implicit: result.implicit,
        projectAuto: result.projectAuto,
        allowedProjects: result.allowedProjects,
        allowedSessions: result.allowedSessions,
      });
      catalog.updateEntry(current, next);
    }
    if (!external && !remove && !needsRestart) {
      next = await publishSkill(next);
      all[index < 0 ? all.length - 1 : index] = next;
    }

    const saved = needsRestart
      ? await catalog.saveLocal(all, previous)
      : await storeSkills(all, previous);
    if (!saved) return;
    const skillId = remove ? current : next.id;
    domainBus.emit(remove ? "skill:removed" : "skill:saved", { skillId });
    const savedLocally =
      !remove &&
      external &&
      !saveDocument &&
      !!draft.original.includeDescription !== !!next.includeDescription;
    return { next, saved: savedLocally ? "local" : saveDocument };
  }

  return {
    createDraft,
    readDocument,
    restore,
    commit,
  };
}
