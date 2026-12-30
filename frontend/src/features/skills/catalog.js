import { tr } from "../../shared/i18n/index.js";
import { projectKey, newestFirst } from "../../shared/projects.js";
import { createStore } from "../../core/store.js";

export const supportsProjectLinks = (draft) =>
  draft.original?.category !== "native" || !!draft.data?.personal;
export const isBrowserTemplate = (s) =>
  s?.category !== "native" && !s?.revision;
export const skillScope = (s) =>
  s.allowedProjects || s.allowedSessions ? "selected" : "all";
export function skillAvailable(s, cwd) {
  return !s.cwds || (cwd ? s.cwds.includes(projectKey(cwd)) : !!s.cwds.length);
}

export function createSkillCatalog({
  mockMode,
  preferences,
  session,
  api,
  domainBus,
  signal,
}) {
  const initial = { entries: new Map(), loaded: false, version: undefined };
  const store = createStore(initial);
  let catalogRequest = 0;
  signal.addEventListener("abort", store.dispose, { once: true });
  const savedSkills = () => preferences.get("skills");
  // Older servers can list and read native skills but cannot enforce session scopes.
  const canManageSkills = () =>
    mockMode ||
    !!(session.state.skillScopes && session.state.semanticSkillNames);
  const canScopeProjects = () => mockMode || !!session.state.skillProjectScopes;
  const canAutoProjects = () =>
    mockMode || !!session.state.nativeProjectSkillLinks;
  const canIncludeDescription = () =>
    mockMode || !!session.state.skillDescriptionContext;
  const canReadSkills = () => canManageSkills() || !!session.state.nativeSkills;
  const canSaveSkill = (s) =>
    canManageSkills() || (canReadSkills() && isBrowserTemplate(s));
  const skillRestartHint = () =>
    canReadSkills()
      ? tr(
          "範本可編輯並儲存在這台電腦。請重啟 {appName} 後台以寫入 Codex、指派或設定範圍。",
        )
      : tr("請先重啟 {appName} 後台以啟用 Skills 同步。");
  const allowedIn = (s, id, cwd = session.threads.get(id)?.cwd) =>
    (!s.allowedProjects || s.allowedProjects.includes(projectKey(cwd))) &&
    (!s.allowedSessions || s.allowedSessions.includes(id));
  function localSkills() {
    const saved = savedSkills();
    if (saved !== null) return structuredClone(saved);
    if (!mockMode) return [];
    return [
      [
        "article",
        tr("文章撰寫"),
        tr(
          "先想清楚讀者想解決的問題。用具體情境開場，每一節聚焦一個觀點，以例子或證據支撐。結尾回到開頭的問題，給讀者一個實用的下一步。不要編造數字、引言或出處。",
        ),
      ],
      [
        "science",
        tr("科普解說"),
        tr(
          "為沒有相關背景的讀者寫作。從日常可觀察的現象切入，先建立直覺再介紹術語。使用類比時說明它的限制，區分觀測結果、模型假設和推測。",
        ),
      ],
      [
        "polish",
        tr("文字潤飾"),
        tr(
          "保留作者的立場、語氣、事實與引用。刪去重複和空泛的句子，調整段落順序與銜接，使行文自然。除非另有要求，只輸出修訂後的文章。",
        ),
      ],
    ].map(([id, name, body]) => ({
      id,
      name,
      body,
      sessions: [],
    }));
  }
  function loadSkills() {
    const { entries: catalogSkills, loaded: catalogLoaded } = store.getState();
    const saved = localSkills();
    const all = new Map(saved.map((s) => [s.id, s]));
    if (catalogLoaded)
      for (const s of saved) {
        if ((s.category === "native" || s.revision) && !catalogSkills.has(s.id))
          s.cwds = [];
      }
    for (const [id, entry] of catalogSkills) {
      const alias = "native:" + (entry.originPath ?? entry.path);
      const old = all.get(id);
      const previous = id !== alias ? all.get(alias) : null;
      // Never replace a local template with someone else's edit.
      if (
        old &&
        !old.revision &&
        old.category !== "native" &&
        entry.category !== "native" &&
        (old.name !== entry.name || old.body !== entry.body)
      )
        continue;
      if (previous) all.delete(alias);
      const sessions = [
        ...new Set([...(old?.sessions ?? []), ...(previous?.sessions ?? [])]),
      ];
      all.set(id, {
        ...entry,
        includeDescription: !!(
          old?.includeDescription || previous?.includeDescription
        ),
        assignedProjects: [
          ...new Set([
            ...(old?.assignedProjects ?? []),
            ...(previous?.assignedProjects ?? []),
          ]),
        ].filter((cwd) => allowedIn(entry, undefined, cwd)),
        sessions: sessions.filter(
          (t) => !session.threads.has(t) || allowedIn(entry, t),
        ),
      });
    }
    return [...all.values()];
  }

  function invalidate() {
    if (mockMode) {
      // The mock catalog is fixed; another tab only changed local records.
      store.setState({ ...store.getState() });
      return;
    }
    ++catalogRequest;
    store.setState({ ...initial, version: store.getState().version });
  }

  function updateEntry(id, entry) {
    ++catalogRequest;
    const { entries } = store.getState();
    const updated = new Map(entries);
    if (entry) updated.set(id, entry);
    else updated.delete(id);
    store.setState({ ...store.getState(), entries: updated });
  }

  async function refresh(cwds, editing) {
    const request = ++catalogRequest;
    if (!canReadSkills()) return;
    try {
      const data = await api("skills", { cwds });
      // Legacy catalogs only return timestamps in the automatic skill list.
      if (
        !signal.aborted &&
        editing &&
        !canManageSkills() &&
        session.state.cwd &&
        request === catalogRequest
      ) {
        const automatic = await api("automaticSkills", {
          cwd: session.state.cwd,
        }).catch(() => null);
        const dates = new Map(
          automatic?.skills?.map((s) => [s.path, s.updatedAt]),
        );
        for (const s of data.skills) s.updatedAt ??= dates.get(s.path);
      }
      if (signal.aborted || request !== catalogRequest) return;

      store.setState({
        version: data.skillsVersion,
        entries: new Map(data.skills.map((s) => [s.id, s])),
        loaded: true,
      });
      return data;
    } catch (error) {
      if (!signal.aborted && request === catalogRequest) throw error;
    }
  }
  async function publishSkill(s) {
    if (mockMode || s.category === "native") return s;
    if (!canManageSkills()) throw Error(skillRestartHint());
    if (s.allowedSessions || (s.allowedProjects && !canScopeProjects()))
      throw Error(tr("請重新選擇可用專案，或選擇全部專案。"));
    const {
      id,
      name,
      description,
      nativeName,
      body,
      implicit,
      allowedProjects,
      projectAuto,
    } = s;
    const result = await api("publishSkill", {
      skill: {
        id,
        name,
        description,
        nativeName,
        body,
        implicit,
        allowedProjects,
        projectAuto,
      },
    });
    updateEntry(id, result);
    return { ...s, ...result };
  }
  async function skillInputs(selected, threadId, cwd) {
    // A description can be useful even when no skill is pinned. Resolve it
    // at first send so an existing blank draft sees the latest preferences.
    const context = {};
    if (!threadId && cwd && canIncludeDescription()) {
      const assigned = new Set(selected.map((s) => s.id));
      const ids = loadSkills()
        .filter(
          (s) =>
            s.includeDescription &&
            !assigned.has(s.id) &&
            allowedIn(s, undefined, projectKey(cwd)),
        )
        .map((s) => s.id);
      if (ids.length) context.skillDescriptionIds = ids;
    }
    if (!selected.length) return context;
    if (selected.some((s) => !allowedIn(s, threadId, cwd)))
      throw Error(tr("指定的 Skill 在此專案無法使用。請重新同步或解除指派。"));
    if (!canManageSkills()) throw Error(skillRestartHint());
    for (const skill of selected) {
      if (mockMode || skill.category === "native" || skill.revision) continue;
      const synced = await publishSkill(skill);
      const all = localSkills();
      const old = all.find((s) => s.id === skill.id);
      if (
        old &&
        old.body === skill.body &&
        old.name === skill.name &&
        old.description === skill.description
      ) {
        Object.assign(old, synced, { sessions: old.sessions });
        if (!(await storeSkills(all)))
          throw Error(tr("其他視窗已更新設定，請確認後再試。"));
      }
    }
    return {
      ...context,
      skills: selected.map((s) => s.id),
      skillProject: projectKey(cwd ?? session.get(threadId).cwd),
    };
  }
  // Store one folder per assignment. Resolve it at send time, including for
  // first turns and drafts created before the project settings changed.
  function assignedSkills(id, cwd = session.get(id).cwd) {
    const dir = projectKey(cwd);
    return loadSkills().filter(
      (s) =>
        allowedIn(s, id, dir) &&
        (s.assignedProjects?.includes(dir) || (id && s.sessions.includes(id))),
    );
  }

  function saveLocal(records, previous) {
    const result = preferences.set("skills", records, previous);
    // Assignment changes also affect the project summary when the catalog is unchanged.
    store.setState({ ...store.getState() });
    return result;
  }
  function storeSkills(skills, previous) {
    const records = skills
      .filter(
        (s) =>
          s.category !== "native" ||
          s.includeDescription ||
          s.sessions.length ||
          s.assignedProjects?.length,
      )
      .map(
        ({
          id,
          category,
          name,
          description,
          includeDescription,
          nativeName,
          body,
          sessions,
          assignedProjects,
          revision,
          updatedAt,
          allowedProjects,
          projectAuto,
          allowedSessions,
          implicit,
        }) => ({
          id,
          name,
          sessions,
          ...(includeDescription && { includeDescription: true }),
          ...(assignedProjects?.length && { assignedProjects }),
          ...(allowedSessions && { allowedSessions }),
          ...(allowedProjects && { allowedProjects }),
          ...(allowedProjects && projectAuto && { projectAuto: true }),
          ...((!mockMode || implicit === true) &&
            category !== "native" &&
            typeof implicit === "boolean" && { implicit }),
          // Only external documents need a marker. Drop old "text" tags on save.
          ...(category === "native"
            ? { category }
            : { body, description, nativeName, revision, updatedAt }),
        }),
      );
    return saveLocal(records, previous);
  }
  async function assignProjectSkills(cwd, ids, clearLegacy = false) {
    const dir = projectKey(cwd);
    if (!dir) throw Error(tr("請輸入資料夾"));
    const skills = loadSkills();
    const selected = new Set(ids);
    for (const s of skills) {
      const dirs = new Set(s.assignedProjects);
      if (selected.has(s.id)) {
        if (!allowedIn(s, undefined, dir))
          throw Error(
            tr("指定的 Skill 在此專案無法使用。請重新同步或解除指派。"),
          );
        dirs.add(dir);
      } else dirs.delete(dir);
      if (selected.has(s.id) || clearLegacy)
        s.sessions = s.sessions.filter(
          (id) => projectKey(session.threads.get(id)?.cwd) !== dir,
        );
      s.assignedProjects = [...dirs];
    }
    if (!(await storeSkills(skills))) return false;
    domainBus.emit("skill:assignmentsChanged", { projectKey: dir });
    return true;
  }

  async function sessionSkills(id, dir, catalog) {
    // A project pin can also reference a global skill. Only explicitly scoped
    // skills belong in the session list, regardless of how they are invoked.
    const scoped = loadSkills().filter(
      (s) =>
        s.allowedProjects?.includes(dir) &&
        !s.allowedSessions &&
        skillAvailable(s, dir),
    );
    const fixed = (s) => s.assignedProjects?.includes(dir);
    const automatic = scoped.filter((s) => !fixed(s) && s.projectAuto);
    let skipped = !!catalog.errors;
    let eligible;
    if (!mockMode && automatic.length) {
      const source = session.get(id).draftCategory ? { cwd: dir } : { id };
      const data = await api("automaticSkills", source).catch(() => null);

      skipped ||= !data || !!data.skipped;
      eligible = new Set(
        data?.skills
          .filter((s) => s.projectAuto && s.allowedProjects?.includes(dir))
          .map((s) => s.id),
      );
    }
    const skills = [
      ...scoped.filter(fixed),
      ...automatic.filter((s) => !eligible || eligible.has(s.id)),
    ].sort(newestFirst);
    return { skills, fixed, skipped };
  }

  return {
    savedSkills,
    requireCurrent: preferences.requireCurrent,
    canManageSkills,
    canReadSkills,
    canScopeProjects,
    canAutoProjects,
    canIncludeDescription,
    canSaveSkill,
    skillRestartHint,
    localSkills,
    loadSkills,
    publishSkill,
    storeSkills,
    saveLocal,
    skillInputs,
    assignedSkills,
    assignProjectSkills,
    sessionSkills,
    allowedIn,
    refresh,
    invalidate,
    updateEntry,
    subscribe: (callback) => store.subscribe((state) => state, callback),
    get request() {
      return catalogRequest;
    },
    get version() {
      return store.getState().version;
    },
  };
}
