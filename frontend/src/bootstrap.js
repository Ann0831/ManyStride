import "katex/dist/katex.min.css";
import "./style.css";
import { createClient } from "./api/client.js";
import { createProgressStream } from "./api/progress.js";
import { createUIEventBus } from "./events/uiEventBus.js";
import { createDomainEventBus } from "./events/domainEventBus.js";
import { createSessions } from "./runtime/sessions.js";
import { createPreferences } from "./runtime/preferences.js";
import { initLanguage } from "./shared/i18n/picker.js";
import { createSync } from "./runtime/sync.js";
import { createDraftStore } from "./features/conversation/store.js";
import { createSkills } from "./features/skills/index.js";
import { createInbox } from "./features/inbox/index.js";
import { createNotices } from "./features/notices.js";
import { createConversationHandlers } from "./events/handlers/conversationHandlers.js";
import { createApprovalHandlers } from "./events/handlers/approvalHandlers.js";
import { createMediaHandlers } from "./events/handlers/mediaHandlers.js";
import { installUI } from "./ui/eventEmitter.js";
import { tr } from "./shared/i18n/index.js";
import { icons } from "./shared/icons.js";
import { createDom } from "./ui/dialogs.js";
import { createStatusView } from "./ui/status.js";
import { createRules } from "./features/principles/rules.js";
import { createWorkspace } from "./features/workspace/store.js";
import { createCards } from "./features/workspace/view.js";
import { createDirectory } from "./features/workspace/service.js";
import { createQuota } from "./features/settings/quota.js";
import { createMedia } from "./shared/media/viewers.js";
import { createComposer } from "./features/conversation/composer.js";
import { createPanels, renderDocument } from "./features/conversation/view.js";
import { createShell, tabRoute } from "./core/navigation.js";
import { createPrinciples } from "./features/principles/view.js";
import { createSettings } from "./features/settings/language.js";
import { createEffects } from "./ui/sessionEffects.js";
import { createConversations } from "./features/conversation/service.js";
import { createWorkspaceHandlers } from "./events/handlers/workspaceHandlers.js";
import { createSettingsHandlers } from "./events/handlers/settingsHandlers.js";
import { createSkillHandlers } from "./events/handlers/skillHandlers.js";
import { createCreationHandlers } from "./events/handlers/creationHandlers.js";

let instance;
export async function bootstrap() {
  if (instance) return instance;
  const controller = new AbortController();
  const { signal } = controller;
  const listen = (target, name, fn, opt = {}) =>
    target.addEventListener(name, fn, { ...opt, signal });
  const mockMode = document.body.hasAttribute("data-mock");
  const navigation = {
    mode: /^#\/sessions\/[^/]+\/principles$/.test(location.hash)
      ? "principles"
      : "home",
    currentProject: "",
    focusId: "",
  };
  const dom = createDom({ signal });
  const onError = (error) => {
    if (!signal.aborted) dom.toast(error);
  };
  const domainBus = createDomainEventBus({ onError });
  const uiBus = createUIEventBus({ onError });
  const mockInputs = mockMode ? new Map() : null;
  const api = createClient({ mockMode, mockInputs, signal });
  const preferences = createPreferences({ api, signal, onError });
  document.body.inert = true;
  await preferences.refresh();
  document.body.inert = false;
  initLanguage(preferences.get("language"));
  const session = createSessions({ api, domainBus, signal });
  const stream = createProgressStream({ session, signal });
  const draftStore = createDraftStore({ signal });
  const workspace = createWorkspace({ mockMode, navigation, session, preferences });
  const quota = createQuota({ api, onChange: () => inboxUI.renderReminder() });
  const inboxUI = createInbox({
    preferences,
    session,
    mockMode,
    dom,
    api,
    toast: dom.toast,
    workspace,
    quota,
    domainBus,
    uiBus,
    signal,
  });
  const skillManager = createSkills({
    preferences,
    mockMode,
    session,
    workspace,
    navigation,
    dom,
    api,
    toast: dom.toast,
    popup: dom.popup,
    setPageTitle: (title) => shell.setPageTitle(title),
    uiBus,
    domainBus,
    signal,
  });
  const statusView = createStatusView({ inboxUI, mockMode, session });
  const rules = createRules({ preferences, session });
  const cards = createCards({
    dom,
    inboxUI,
    mockMode,
    navigation,
    rules,
    session,
    signal,
    skillManager,
    statusView,
    stream,
    workspace,
  });
  preferences.listen((key) => {
    if (key !== "projects") return;
    cards.library();
    cards.renderIndex();
    if (navigation.mode === "split")
      shell.show(workspace.pinnedProjects.length ? "split" : "home");
  });
  const directory = createDirectory({
    api,
    cards,
    dom,
    mockMode,
    navigation,
    onFocusUpdate: (id) => shell.reconcileProject(id),
    session,
    skillManager,
    workspace,
  });
  const media = createMedia({ api, dom, session, signal, renderDocument });
  const composer = createComposer({ dom, draftStore, session });
  const panels = createPanels({
    cards,
    composer,
    draftStore,
    inboxUI,
    media,
    mockInputs,
    mockMode,
    navigation,
    onRead: (id) => shell.reconcileProject(id),
    rules,
    session,
    signal,
    statusView,
    stream,
  });
  const principles = createPrinciples({
    preferences,
    directory,
    dom,
    listen,
    onRefresh: () => shell.refreshCategories(),
    onTitle: (title) => shell.setPageTitle(title),
    rules,
    session,
    skillManager,
    uiBus,
    signal,
  });
  const shell = createShell({
    cards,
    composer,
    directory,
    dom,
    inboxUI,
    mockMode,
    navigation,
    panels,
    principles,
    session,
    skillManager,
    workspace,
  });
  const settings = createSettings({
    preferences,
    cards,
    composer,
    domainBus,
    inboxUI,
    listen,
    panels,
    principles,
    quota,
    session,
    shell,
    skillManager,
    workspace,
  });
  const effects = createEffects({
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
  });
  const syncer = createSync({
    preferences,
    session,
    api,
    stream,
    workspace,
    effects,
    inboxUI,
    signal,
  });
  const conversations = createConversations({
    preferences,
    api,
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
  });

  createWorkspaceHandlers({
    preferences,
    cards,
    conversations,
    directory,
    dom,
    draftStore,
    inboxUI,
    mockMode,
    navigation,
    panels,
    rules,
    session,
    shell,
    uiBus,
    workspace,
  });
  createSettingsHandlers({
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
  });
  createSkillHandlers({ dom, session, shell, skillManager, uiBus });
  createCreationHandlers({
    api,
    composer,
    conversations,
    dom,
    draftStore,
    mockMode,
    navigation,
    rules,
    session,
    skillManager,
    uiBus,
    workspace,
  });
  createConversationHandlers({
    preferences,
    uiBus,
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
  });
  createApprovalHandlers({
    uiBus,
    session,
    api,
    syncer,
    inboxUI,
    shell,
    dom,
    signal,
  });
  createMediaHandlers({ uiBus, api, media });
  installUI({
    listen,
    uiBus,
    dom,
    cards,
    skillManager,
    navigation,
    session,
    composer,
    panels,
    draftStore,
    media,
    signal,
  });

  const timers = [];
  const every = (fn, ms) => timers.push(setInterval(fn, ms));
  createNotices({ preferences, api, dom, listen, every, mockMode, signal, uiBus });
  function dispose() {
    if (signal.aborted) return;
    timers.forEach(clearInterval);
    controller.abort();
    uiBus.dispose();
    domainBus.dispose();
    instance = null;
  }
  instance = { dispose };
  listen(window, "pagehide", (event) => {
    if (!event.persisted) dispose();
  });
  async function restoreTab() {
    const hash = location.hash;
    const route = tabRoute(hash);
    if (!route) return;
    const { mode, id } = route;
    if (
      mode === "project" &&
      !workspace.pinnedProjects.includes(id) &&
      !workspace.projects().has(id)
    ) {
      shell.syncUrl(true);
      return dom.toast(tr("此專案目前沒有對話。"));
    }
    // A request or completion can refer to a thread before it appears in list.
    if (mode === "focus" && !session.threads.has(id)) {
      await session.read(id).catch(() => false);
      if (signal.aborted || location.hash !== hash) return;
      if (!session.threads.has(id)) {
        shell.syncUrl(true);
        return dom.toast(tr("找不到這個對話。"));
      }
    }
    shell.show(mode, id, { fromUrl: true });
  }
  listen(window, "hashchange", () => {
    if (tabRoute(location.hash) && navigation.mode !== "principles") {
      if (workspace.loaded) restoreTab().catch(onError);
      return;
    }
    if (
      navigation.mode !== "principles" &&
      !location.hash.startsWith("#/sessions/")
    )
      return;
    if (!skillManager.mayLeaveSkill()) {
      history.replaceState(null, "", "/");
      return;
    }
    const { editor } = principles;
    if (editor?.dirty && !confirm(tr("捨棄尚未儲存的原則？"))) {
      history.replaceState(null, "", rules.rulesUrl(editor.id));
      return;
    }
    principles.editor = null;
    skillManager.skillEditor = null;
    location.reload();
  });
  settings.applyLanguage();
  if (location.hash === "#/skills") {
    history.replaceState(null, "", "/");
    shell.show("skills");
  }
  icons();
  const poll = () => syncer.sync(false).catch(onError);
  poll();
  every(poll, 850);
  quota.refreshQuota();
  every(() => quota.refreshQuota(), 60000);
  listen(document, "visibilitychange", () => quota.refreshQuota());
  listen(window, "focus", () => {
    inboxUI.notificationLabel();
    inboxUI.clearApprovalNotice();
    poll();
  });
  directory
    .load()
    .then(async () => {
      if (signal.aborted) return;
      if (navigation.mode === "principles") principles.openRulesUrl();
      else if (navigation.mode === "home" && location.hash) await restoreTab();
      if (signal.aborted) return;
      return syncer.sync();
    })
    .catch(onError);
  api("models")
    .then((data) => {
      if (signal.aborted) return;
      draftStore.models = data;
      composer.refreshControls();
    })
    .catch(onError);
  every(() => {
    if (
      !workspace.loading &&
      (!document.hidden || workspace.pinnedProjects.length)
    )
      directory.load(false).catch(onError);
  }, 15000);
  return instance;
}

bootstrap();
