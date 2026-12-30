import uploads from "../../../../shared/uploads.cjs";
import { projectKey } from "../../shared/projects.js";
import { $ } from "../../shared/dom.js";
import { tr } from "../../shared/i18n/index.js";

export function createConversations({
  api,
  preferences,
  cards,
  dom,
  draftStore,
  navigation,
  rules,
  session,
  shell,
  skillManager,
  syncer,
  workspace,
}) {
  function removeDraft(id) {
    session.remove(id);
    draftStore.choicesByThread.delete(id);
    draftStore.drafts.delete(id);
    draftStore.attachments.delete(id);
  }
  // A blank session stays in the tab until the first successful send. Only
  // the real thread ID returned by Codex may be watched, saved or opened natively.
  async function createSession({
    cwd,
    text,
    file,
    settings,
    kind,
    draftId,
    epoch,
    version,
    selection,
  }) {
    const blank = !text.trim() && !file;
    if (!blank) await preferences.requireCurrent();
    const project = projectKey(cwd);
    const selected = selection?.cwd === project ? selection.ids : null;
    const skills = selected
      ? skillManager.loadSkills().filter((s) => selected.includes(s.id))
      : skillManager.assignedSkills(undefined, project);
    const skillInput = blank
      ? null
      : await skillManager.skillInputs(skills, undefined, cwd);
    if (epoch !== session.state.epoch)
      throw Error(tr("連線已更新，請確認後再送出"));
    const { id, turn } = blank
      ? { id: "draft:" + crypto.randomUUID() }
      : await api("send", {
          cwd,
          epoch,
          ...uploads.messageFields(text, (message) =>
            rules.withRules(draftId, message),
          ),
          ...skillInput,
          image: file?.url,
          upload: file?.upload,
          ...settings,
        });
    // Keep edits made while Codex was starting the first turn.
    if (draftId) {
      draftStore.moveEcho(draftId, id, turn);
      kind = rules.category(draftId);
      const next = draftStore.drafts.get(draftId);
      if (next && draftStore.revision(draftId) !== version)
        draftStore.drafts.set(id, next);
      const nextFile = draftStore.attachments.get(draftId);
      if (nextFile && nextFile !== file) {
        nextFile.owner = id;
        draftStore.attachments.set(id, nextFile);
      }
      const choice = draftStore.choicesByThread.get(draftId);
      if (
        choice &&
        (choice.model !== settings.model ||
          choice.effort !== settings.effort ||
          choice.collaborationMode !== settings.collaborationMode)
      )
        draftStore.choicesByThread.set(id, choice);
    }
    session.upsert({
      id,
      cwd,
      name: text.slice(0, 80) || file?.name || tr("新對話"),
      model: settings.model,
      reasoningEffort: settings.effort,
      updatedAt: Date.now() / 1000,
      ...(blank && { untitled: true, draftCategory: kind }),
    });
    if (blank) draftStore.choicesByThread.set(id, settings);
    else {
      rules.created(id, kind, draftId);
      workspace.pin(project);
    }
    if (selected) {
      // A failed local preference write must not invite a duplicate first send.
      skillManager.assignProjectSkills(project, selected).catch(dom.toast);
    }
    if (
      workspace.projectFilters.get(project) &&
      workspace.projectFilters.get(project) !== "all"
    )
      workspace.projectFilters.set(project, kind);
    if (draftId) {
      removeDraft(draftId);
    } else {
      draftStore.attachments.delete(dom.dialog);
      dom.dialog.close();
    }
    cards.library();
    if (!draftId || navigation.focusId === draftId) {
      shell.show("focus", id);
      if (blank) $("article textarea").focus();
    } else if (navigation.mode === "split") shell.show("split");
    else cards.renderIndex();
    if (!blank) await syncer.sync();
  }
  return { removeDraft, createSession };
}
