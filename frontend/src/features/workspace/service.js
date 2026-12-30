import { $$, $ } from "../../shared/dom.js";
import { threadName } from "../../shared/projects.js";

export function createDirectory({
  api,
  cards,
  dom,
  mockMode,
  navigation,
  onFocusUpdate,
  session,
  skillManager,
  workspace,
}) {
  async function load(full = true) {
    if (workspace.loading) {
      await workspace.loading;
      if (!full) return;
    }
    workspace.loading = loadPages(full || !workspace.loaded);
    try {
      await workspace.loading;
    } finally {
      workspace.loading = null;
    }
  }
  async function loadPages(full) {
    const pages = new Set();
    let cursor = null;
    const fetched = new Map();
    do {
      pages.add(cursor);
      const page = await api("list", { cursor });
      if (mockMode && !cursor) workspace.seedMock(page.projects);
      for (const t of page.data) if (!fetched.has(t.id)) fetched.set(t.id, t);
      cursor = page.nextCursor;
    } while (full && cursor && !pages.has(cursor));
    const changed =
      session.mergeThreads(fetched, { full, focusId: navigation.focusId }) ||
      !workspace.loaded;
    if (!changed && !full) return;
    if (navigation.focusId && fetched.has(navigation.focusId))
      onFocusUpdate(navigation.focusId);
    if (dom.approvalDialog.open) {
      for (const box of $$("#requestList .request")) {
        const q = session.state.requests.find(
          (r) => String(r.id) === box.dataset.key,
        );
        if (q)
          box.querySelector("strong").textContent = threadName(
            session.get(q.p.threadId),
          );
      }
    }
    workspace.loaded = true;
    cards.library();
    cards.renderIndex();
    if (skillManager.skillEditor && !$("#projectPicker").hidden)
      skillManager.renderSkillProjects();
    if (full && skillManager.skillEditor) skillManager.syncSkills();
  }
  return { load };
}
