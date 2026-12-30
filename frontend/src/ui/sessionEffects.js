import { $, $$ } from "../shared/dom.js";
import { tr, localError } from "../shared/i18n/index.js";

export function createEffects({
  cards,
  composer,
  directory,
  dom,
  inboxUI,
  navigation,
  panels,
  session,
  shell,
  skillManager,
  stream,
  workspace,
}) {
  function onState(next, previous) {
    const switched = previous.shared === false && next.shared;
    if (
      !skillManager.skillEditor?.saving &&
      ((previous.skillsVersion !== session.state.skillsVersion &&
        skillManager.catalogVersion !== session.state.skillsVersion) ||
        previous.epoch !== session.state.epoch ||
        previous.nativeSkills !== session.state.nativeSkills ||
        previous.skillDescriptionContext !==
          session.state.skillDescriptionContext ||
        previous.managedSkillEditing !== session.state.managedSkillEditing ||
        previous.semanticSkillNames !== session.state.semanticSkillNames ||
        previous.skillProjectScopes !== session.state.skillProjectScopes ||
        previous.nativeProjectSkillLinks !==
          session.state.nativeProjectSkillLinks ||
        previous.skillScopes !== session.state.skillScopes)
    ) {
      if (
        skillManager.skillEditor ||
        (dom.dialog.open && $("#body .skillChoices"))
      )
        skillManager.syncSkills();
      else if (dom.dialog.open && dom.modal === "sessionSkills")
        skillManager.refreshSessionSkills();
    }
    if (switched) {
      if (dom.dialog.open && dom.modal === "switch") dom.dialog.close();
      dom.toast(tr("已連接桌面服務。確認草稿後即可送出。"));
    }
    shell.renderConnection();
    inboxUI.syncRequests(previous);
    shell.desktopNotice();
    cards.renderIndex();
    if (
      workspace.loaded &&
      JSON.stringify(previous.active) !== JSON.stringify(next.active)
    )
      directory.load(false).catch(dom.toast);
  }
  function refreshViews() {
    for (const el of $$("article")) panels.updatePanel(el);
    if (
      (navigation.mode === "home" || navigation.mode === "project") &&
      (!session.state.cardProgressStream || !stream.streamConnected())
    )
      return cards.refreshLiveCards();
  }
  function onDisconnect(e) {
    inboxUI.hideReminder();
    inboxUI.nextCheck = 0;
    for (const badge of $$(".card[data-id] .running")) {
      badge.classList.remove("running");
      badge.textContent = tr("連線中斷");
    }
    shell.renderConnection();
    for (const el of $$("article")) {
      panels.showActivity(el);
      composer.renderMode(el);
    }

    if (!workspace.loaded) dom.toast(e);
    $("#connection").title = localError(e.message);
  }
  return { onState, refreshViews, onDisconnect };
}
