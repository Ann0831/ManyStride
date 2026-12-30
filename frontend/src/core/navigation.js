import { $$, $, btn, esc } from "../shared/dom.js";
import { appName, tr, localError } from "../shared/i18n/index.js";
import { icon } from "../shared/icons.js";
import { projectName, projectKey, threadName } from "../shared/projects.js";

// Fragments stay in the browser. Encode the entire project path as one segment.
function tabUrl(mode, id) {
  if (mode === "project") return "/#/projects/" + encodeURIComponent(id);
  if (mode === "focus") return "/#/sessions/" + encodeURIComponent(id);
  return "/";
}

export function tabRoute(hash) {
  if (!hash) return { mode: "home", id: "" };
  const match = /^#\/(projects|sessions)\/([^/]*)$/.exec(hash);
  if (!match) return;
  try {
    const id = decodeURIComponent(match[2]);
    if (match[1] === "projects") return { mode: "project", id };
    if (id && !id.startsWith("draft:")) return { mode: "focus", id };
  } catch {
    // Ignore malformed bookmarks.
  }
}

export function createShell({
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
}) {
  function refreshCategories() {
    cards.library();
    cards.renderIndex();
    for (const el of $$("article"))
      el.querySelector(".panelTitle").innerHTML = panels.panelTitle(
        el.dataset.id,
      );
  }
  // Keep the active session and any unsaved editor mounted behind Settings.
  const workspaceTitle = document.title;
  let pageTitle = workspaceTitle;
  function setPageTitle(title = pageTitle) {
    pageTitle = title;
    if (!dom.settingsPage.hidden) title = tr("設定") + " · " + appName;
    else if (navigation.mode === "focus") {
      const name = threadName(session.get(navigation.focusId)) || tr("新對話");
      title = projectName(navigation.currentProject) + " · " + name;
    }
    if (document.title !== title) document.title = title;
  }
  function setSettings(open) {
    if (matchMedia("(max-width:720px)").matches)
      document.body.classList.remove("mobile");
    dom.settingsPage.hidden = !open;
    dom.view.hidden = open;
    inboxUI.syncViewedSession();
    $("#settingsNav").classList.toggle("selected", open);
    $("#settingsNav").setAttribute("aria-expanded", String(open));
    setPageTitle();
    renderCrumb();
    if (open) {
      inboxUI.notificationLabel();
      dom.settingsPage.scrollTop = 0;
      $("#settingsHeading").focus();
    } else {
      $("#settingsNav").focus({ preventScroll: true });
    }
  }
  function renderTools() {
    $("#tools").innerHTML =
      btn(
        "home",
        tr("總覽"),
        icon("grid"),
        navigation.mode === "home" ? "on" : "",
      ) +
      btn(
        "split",
        tr("分割檢視"),
        icon("split"),
        navigation.mode === "split" ? "on" : "",
      );
  }
  function renderCrumb() {
    const crumb = $("#crumb");
    $("#skillNav").classList.toggle(
      "selected",
      dom.settingsPage.hidden && navigation.mode === "skills",
    );
    if (!dom.settingsPage.hidden) {
      crumb.innerHTML =
        btn(
          "backFromSettings",
          tr("返回上個畫面"),
          icon("back") + tr("返回上個畫面"),
        ) +
        icon("right") +
        tr("設定");
      return;
    }
    if (navigation.mode === "skills") {
      crumb.innerHTML =
        btn(
          "backFromSkills",
          tr("返回上個畫面"),
          icon("back") + tr("返回上個畫面"),
        ) +
        icon("right") +
        tr("Skills");
      return;
    }
    if (navigation.mode === "principles") {
      crumb.textContent = tr("長期 Agent 執行原則");
      return;
    }
    if (navigation.mode !== "focus" && navigation.mode !== "project") {
      crumb.textContent = tr("工作區");
      return;
    }
    const back = (action, symbol, label, full) =>
      btn(
        action,
        full,
        icon(symbol) +
          '<span class="returnFull">' +
          full +
          '</span><span class="returnShort">' +
          label +
          "</span>",
      );
    crumb.innerHTML =
      back("home", "back", tr("工作區"), tr("返回工作區")) +
      (navigation.mode === "focus"
        ? back("project", "folder", tr("本專案"), tr("返回本專案"))
        : "") +
      '<span class="crumbName">' +
      icon("right") +
      '<span class="clip" title="' +
      esc(navigation.currentProject) +
      '">' +
      esc(projectName(navigation.currentProject)) +
      "</span></span>";
  }
  function openTab(mode = navigation.mode, id) {
    if (!["home", "project", "focus"].includes(mode)) return;
    if (mode === "project") id ??= navigation.currentProject;
    if (mode === "focus") {
      id ??= navigation.focusId;
      if (!id) return;
      if (session.get(id).draftCategory)
        return dom.toast(
          tr("送出第一則訊息後才會建立對話。重新整理會清除這份草稿。"),
        );
    }
    window.open(tabUrl(mode, id), "_blank", "noopener");
  }
  function syncUrl(replace = false) {
    const { mode, focusId, currentProject } = navigation;
    // Blank drafts live only in this tab until Codex assigns a thread ID.
    const url =
      mode === "focus" && !session.get(focusId).draftCategory
        ? tabUrl("focus", focusId)
        : tabUrl(mode === "focus" ? "project" : mode, currentProject);
    if (location.pathname + location.search + location.hash === url) return;
    if (replace) history.replaceState(null, "", url);
    else history.pushState(null, "", url);
  }
  function show(next = "home", id = "", { fromUrl = false } = {}) {
    if (!dom.settingsPage.hidden) setSettings(false);
    if (next === "skills" && navigation.mode === "skills") {
      document.body.classList.remove("mobile");
      return;
    }
    const splitPanels = next === "split" ? workspace.splitThreads() : [];
    if (next === "split" && !splitPanels.length) {
      cards.choose();
      return;
    }
    if (navigation.mode === "principles" || navigation.mode === "skills") {
      if (!skillManager.mayLeaveSkill()) {
        if (fromUrl) syncUrl();
        return;
      }
      if (principles.editor?.dirty && !confirm(tr("捨棄尚未儲存的原則？")))
        return;
      principles.editor = null;
      skillManager.skillEditor = null;
      setPageTitle(workspaceTitle);
    }
    if (matchMedia("(max-width:720px)").matches)
      document.body.classList.remove("mobile");
    if (next === "skills")
      skillManager.skillsBack =
        navigation.mode === "principles"
          ? ["home"]
          : [
              navigation.mode,
              navigation.mode === "project"
                ? navigation.currentProject
                : navigation.focusId,
            ];
    navigation.mode = next;
    navigation.focusId = next === "focus" ? id : "";
    navigation.currentProject =
      next === "project" ? id : projectKey(session.get(navigation.focusId).cwd);
    if (!fromUrl) syncUrl();
    setPageTitle();
    panels.unmountPanels();
    cards.library();
    renderCrumb();
    renderTools();
    dom.view.className =
      next === "split" ? "split" : next === "project" ? "threadBoard" : "";
    if (next === "home" || next === "project") cards.renderIndex();
    else {
      cards.unmount();
      if (next === "skills") {
        skillManager.editSkill(skillManager.loadSkills()[0]);
        skillManager.syncSkills();
      } else
        dom.view.innerHTML = (id ? [id] : splitPanels.map((t) => t.id))
          .map(panels.panel)
          .join("");
      for (const el of $$("article")) {
        composer.configureControls(el);
        composer.attachment(el);
        panels.updatePanel(el, true);
      }
    }
    dom.view.scrollTop = 0;
    inboxUI.syncViewedSession();
    if (next === "project" && !fromUrl && !workspace.loading)
      directory.load(false).catch(dom.toast);
  }
  function desktopNotice() {
    const box = $("#desktopNotice");
    box.hidden = session.state.shared !== false;
    if (box.hidden) return;
    const pending = ["starting", "waiting"].includes(
      session.state.desktop?.phase,
    );
    box.innerHTML =
      "<span>" +
      esc(
        localError(session.state.desktop?.message) ||
          tr("獨立模式只能讀取桌面紀錄，無法接管桌面正在使用的對話。"),
      ) +
      "</span>" +
      (pending
        ? btn("cancelSwitch", tr("取消切換"), tr("取消切換"))
        : btn(
            "switchDesktop",
            tr("切換共用模式"),
            tr("切換共用模式"),
            "primary",
          ));
  }
  function switchDialog(id, conflict = false) {
    const waiting = ["waiting", "starting"].includes(
      session.state.desktop?.phase,
    );
    dom.popup(
      waiting
        ? tr("正在切換")
        : conflict
          ? tr("桌面正在使用這個對話")
          : tr("在兩邊操作同一個對話"),
      "<p>" +
        esc(
          waiting
            ? localError(session.state.desktop.message)
            : tr(
                "切換後，等手上的任務結束，在 ChatGPT 桌面版按 ⌘Q 完整退出。{appName} 會等待 10 分鐘，偵測到退出後自動重開一次。",
              ),
        ) +
        "</p>" +
        '<p class="hint">' +
        tr("保留這個網頁分頁。草稿不會自動送出。") +
        (id && !conflict && !waiting
          ? tr("如果這個對話沒有在桌面使用，也可只在網頁接續，允許寫入專案。")
          : "") +
        "</p>" +
        '<div class="actions">' +
        (waiting
          ? btn("close", tr("知道了"), tr("知道了"), "primary")
          : btn(
              "switchDesktop",
              tr("切換共用模式"),
              tr("切換共用模式"),
              "primary",
            )) +
        (id && !conflict && !waiting
          ? '<span data-id="' +
            esc(id) +
            '">' +
            btn("localSend", tr("只在網頁接續"), tr("只在網頁接續")) +
            "</span>"
          : "") +
        "</div>",
      "switch",
    );
  }
  function renderConnection() {
    const label = $("#connection");
    label.textContent = session.disconnected
      ? tr("連線中斷")
      : mockMode
        ? tr("Mock 模式 · 模擬資料")
        : session.state.shared == null
          ? tr("連線中")
          : session.state.shared
            ? tr("已連接桌面服務")
            : tr("獨立模式 · 未同步桌面");
    label.className = !session.disconnected && session.state.shared ? "ok" : "";
    if (!session.disconnected) label.removeAttribute("title");
  }

  function reconcileProject(id) {
    if (navigation.mode !== "focus" || id !== navigation.focusId) return;
    const project = projectKey(session.get(id).cwd);
    if (project !== navigation.currentProject) {
      navigation.currentProject = project;
      renderCrumb();
    }
    setPageTitle();
  }
  return {
    refreshCategories,
    setPageTitle,
    setSettings,
    renderTools,
    renderCrumb,
    openTab,
    syncUrl,
    show,
    desktopNotice,
    switchDialog,
    renderConnection,
    reconcileProject,
  };
}
