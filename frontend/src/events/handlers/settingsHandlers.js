import { uiEvents } from "../eventNames.js";

export function createSettingsHandlers({
  preferences,
  api,
  dom,
  inboxUI,
  quota,
  session,
  settings,
  shell,
  syncer,
  uiBus,
}) {
  for (const op of ["switchDesktop", "cancelSwitch"]) {
    uiBus.on(uiEvents[op], async () => {
      const desktop = await api(op);
      if (dom.dialog.open) dom.dialog.close();
      session.commit({ ...session.state, desktop });
      await syncer.sync();
    });
  }
  uiBus.on(uiEvents.settings, () => shell.setSettings(true));
  uiBus.on(uiEvents.fontScale, ({ percent }) =>
    settings.changeFontScale(percent),
  );
  uiBus.on(uiEvents.resetFontScale, () => settings.changeFontScale());
  uiBus.on(uiEvents.backFromSettings, ({ newTab } = {}) =>
    newTab ? shell.openTab() : shell.setSettings(false),
  );
  uiBus.on(uiEvents.language, ({ preference }) => {
    preferences.set("language", preference);
    settings.changeLanguage(preferences.get("language"));
  });
  uiBus.on(uiEvents.quota, () => quota.refreshQuota(true));
  uiBus.on(uiEvents.notifications, () => inboxUI.toggleNotifications());
  uiBus.on(uiEvents.requestSound, async () => {
    preferences.set("sound", !inboxUI.soundEnabled());
    inboxUI.soundLabel();
    if (inboxUI.soundEnabled()) await inboxUI.enableAudio();
  });
  uiBus.on(uiEvents.previewSound, async () => {
    if (await inboxUI.enableAudio()) inboxUI.chime();
  });
  return {};
}
