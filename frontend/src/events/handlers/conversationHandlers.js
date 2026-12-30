import uploads from "../../../../shared/uploads.cjs";
import { uiEvents } from "../eventNames.js";
import { tr } from "../../shared/i18n/index.js";

export function createConversationHandlers({
  uiBus,
  preferences,
  api,
  session,
  draftStore,
  dom,
  shell,
  rules,
  skillManager,
  conversations,
  syncer,
  signal,
}) {
  const { attachments, drafts, choicesByThread } = draftStore;
  uiBus.on(uiEvents.draft, ({ id, text }) => drafts.set(id, text));
  uiBus.on(uiEvents.options, ({ id, settings }) => {
    choicesByThread.set(id, settings);
    if (session.running(id))
      dom.toast(tr("下一回合開始時套用，這一輪的追加指令會沿用原設定。"));
  });
  uiBus.on(uiEvents.clear, ({ id }) => attachments.delete(id || dom.dialog));
  uiBus.on(uiEvents.stop, async ({ id, turnId, epoch }) => {
    if (
      !session.running(id) ||
      session.state.epoch !== epoch ||
      session.state.turns?.[id] !== turnId
    )
      return dom.toast(tr("此回合已結束"));
    await api("stop", { id, turnId, epoch });
    await syncer.sync();
  });
  async function send(
    { id, text, settings, epoch, turnId, previous, userCount = 0 },
    local,
  ) {
    if (draftStore.isSending(id) || signal.aborted) return;
    if (session.state.epoch !== epoch)
      return dom.toast(tr("連線已更新，請確認後再送出"));
    if (session.state.turns?.[id] !== turnId)
      return dom.toast(tr("回合已結束，請重新送出"));
    const file = attachments.get(id);
    if (file && !file.url && !file.upload)
      return dom.toast(tr("正在讀取圖片，請稍候再送出。"));
    if (!text.trim() && !file) return dom.toast(tr("請輸入訊息或附加檔案"));
    const draft = session.get(id);
    const state = session.state;
    if (
      !draft.draftCategory &&
      !state.shared &&
      !local &&
      (!state.owned.includes(id) ||
        ["starting", "waiting"].includes(state.desktop?.phase))
    )
      return shell.switchDialog(id);
    const message = {
      text,
      file,
      epoch,
      turnId,
      previous,
      index: turnId ? userCount : 0,
    };
    draftStore.beginSend(id, message);
    const version = draftStore.revision(id);
    try {
      if (draft.draftCategory) {
        await conversations.createSession({
          cwd: draft.cwd,
          text,
          file,
          settings,
          kind: draft.draftCategory,
          draftId: id,
          version,
          epoch,
        });
        message.accepted = true;
        return;
      }
      const steer = session.running(id);
      const choice = choicesByThread.get(id);
      if (!steer && preferences) await preferences.requireCurrent();
      const skills = steer
        ? {}
        : await skillManager.skillInputs(skillManager.assignedSkills(id), id);
      if (signal.aborted) return;
      if (session.state.epoch !== epoch)
        return dom.toast(tr("連線已更新，請確認後再送出"));
      if (session.state.turns?.[id] !== turnId || steer !== session.running(id))
        return dom.toast(tr("回合已結束，請重新送出"));
      const result = await api("send", {
        id,
        ...uploads.messageFields(
          text,
          steer ? null : (message) => rules.withRules(id, message),
        ),
        ...skills,
        steer,
        epoch,
        turnId,
        image: file?.url,
        upload: file?.upload,
        ...(!steer && (settings?.collaborationMode ? settings : choice)),
      });
      message.accepted = true;
      message.turnId ??= result?.turn;
      if (!steer && choice === choicesByThread.get(id))
        choicesByThread.delete(id);
      if (draftStore.revision(id) === version) drafts.delete(id);
      await syncer.sync();
      return { sent: true };
    } catch (error) {
      if (!state.shared && /持有這個對話|active writer/.test(error.message))
        return shell.switchDialog(id, true);
      throw error;
    } finally {
      draftStore.finishSend(id, message);
    }
  }
  uiBus.on(uiEvents.send, (payload) => send(payload, false));
  uiBus.on(uiEvents.localSend, (payload) => {
    dom.dialog.close();
    return send(payload, true);
  });
}
