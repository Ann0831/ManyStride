import { newestFirst, projectKey } from "../../shared/projects.js";
import { language } from "../../shared/i18n/index.js";

export function createWorkspace({
  mockMode,
  navigation,
  session,
  preferences,
}) {
  const projectFilters = new Map();
  let threadDate,
    selection,
    selectionBase,
    loaded = false,
    loading;
  let defaults = [];
  let pinnedProjects = preferences?.get("projects") ?? defaults;
  preferences?.listen((key, value) => {
    if (key === "projects") pinnedProjects = value ?? defaults;
  });
  function setPins(next) {
    preferences?.set("projects", next);
    pinnedProjects = preferences
      ? (preferences.get("projects") ?? defaults)
      : next;
  }
  function moveProject(dir, target) {
    const from = pinnedProjects.indexOf(dir);
    const to = pinnedProjects.indexOf(target);
    if (from < 0 || to < 0 || from === to) return false;
    // Move into the target's original slot, shifting the intervening cards.
    const next = [...pinnedProjects];
    next.splice(from, 1);
    next.splice(to, 0, dir);
    setPins(next);
    return true;
  }
  function toggle(dir, picking) {
    const list = picking ? selection : pinnedProjects;
    const add = !list.includes(dir);
    const next = add ? [...list, dir] : list.filter((path) => dir !== path);
    if (picking) selection = next;
    else setPins(next);
    return add;
  }
  function projects() {
    const groups = new Map();
    for (const t of [...session.threads.values()].sort(newestFirst)) {
      const dir = projectKey(t.cwd);
      if (!groups.has(dir)) groups.set(dir, []);
      groups.get(dir).push(t);
    }
    return groups;
  }
  function workspace() {
    const groups = projects();
    return pinnedProjects.map((dir) => [dir, groups.get(dir) || []]);
  }
  function watchedThreads() {
    const dirs = new Set(pinnedProjects);
    if (navigation.mode === "project") dirs.add(navigation.currentProject);
    const ids = new Set();
    for (const t of session.threads.values())
      if (dirs.has(projectKey(t.cwd))) ids.add(t.id);
    if (navigation.focusId) ids.add(navigation.focusId);
    return [...ids].filter((id) => !session.threads.get(id)?.draftCategory);
  }
  function splitThreads() {
    return workspace().flatMap(([, list]) => {
      const busy = list.filter(
        (t) => session.running(t.id) || session.pending(t.id).length,
      );
      return busy.length ? busy : list.slice(0, 1);
    });
  }
  const makeThreadDate = () =>
    new Intl.DateTimeFormat(language, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  return {
    projectFilters,
    projects,
    workspace,
    watchedThreads,
    splitThreads,
    moveProject,
    toggle,
    beginSelection() {
      selectionBase = pinnedProjects;
      selection = [...pinnedProjects];
    },
    applySelection() {
      // Preserve reorders and independent toggles made while the picker was open.
      const removed = new Set(
        selectionBase.filter((dir) => !selection.includes(dir)),
      );
      const added = selection.filter(
        (dir) => !selectionBase.includes(dir) && !pinnedProjects.includes(dir),
      );
      setPins([...pinnedProjects.filter((dir) => !removed.has(dir)), ...added]);
    },
    pin(dir) {
      if (!pinnedProjects.includes(dir)) setPins([...pinnedProjects, dir]);
    },
    seedMock(projects) {
      if (!mockMode || loaded) return;
      defaults = [...projects];
      pinnedProjects = preferences?.get("projects") ?? defaults;
    },
    makeThreadDate,
    get threadDate() {
      return threadDate;
    },
    set threadDate(value) {
      threadDate = value;
    },
    get selection() {
      return selection;
    },
    get pinnedProjects() {
      return pinnedProjects;
    },
    get loaded() {
      return loaded;
    },
    set loaded(value) {
      loaded = value;
    },
    get loading() {
      return loading;
    },
    set loading(value) {
      loading = value;
    },
  };
}
