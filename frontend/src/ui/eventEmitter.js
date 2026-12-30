import uploads from "../../../shared/uploads.cjs";
import { $, $$ } from "../shared/dom.js";
import { tr } from "../shared/i18n/index.js";
import { uiEvents } from "../events/eventNames.js";
import { installProjectReorder } from "./projectReorder.js";

function answersFor(box) {
  const answers = Object.create(null);
  for (const field of box.querySelectorAll("fieldset[data-q]")) {
    const input =
      field.querySelector("input:checked") ||
      field.querySelector("input:not([type=radio])");
    if (!input?.value.trim()) {
      field.setAttribute("aria-invalid", "true");
      (input || field.querySelector("input"))?.focus({ preventScroll: true });
      field.scrollIntoView({ block: "center" });
      return null;
    }
    answers[field.dataset.q] = input.value;
  }
  return answers;
}
const linkKinds = ["image", "text", "video", "presentation", "html"];
const linkSelector = linkKinds.map((kind) => "a[data-" + kind + "]").join(",");
const tabActions = new Set([
  "home",
  "project",
  "open",
  "inspect",
  "backFromSkills",
  "backFromSettings",
]);
function navigationCard(target) {
  if (
    target.closest(
      "a,button,select,input,textarea,label,summary,[contenteditable]",
    )
  )
    return null;
  return target.closest(".card");
}
const lockDuringRequest = new Set([
  "create",
  "chooseFolder",
  "switchDesktop",
  "cancelSwitch",
  "stop",
  "accept",
  "acceptForSession",
  "decline",
  "cancel",
]);

export function installUI({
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
}) {
  const emit = (action, payload) => uiBus.emit(uiEvents[action], payload);
  installProjectReorder({
    view: dom.view,
    listen,
    signal,
    move: (payload) => emit("moveProject", payload),
  });
  const findPanel = (id) => $$("article").find((el) => el.dataset.id === id);
  function showImage(url) {
    $("#imageViewer img").src = url;
    $("#imageViewer").showModal();
  }
  async function openLink(link) {
    const { id, documentHref } =
      link.closest("article[data-id], .card[data-id], #textPreview")?.dataset ??
      {};
    if (!id || link.ariaBusy === "true") return;
    const kind = linkKinds.find((key) => link.dataset[key]);
    link.ariaBusy = "true";
    try {
      const result = await emit("file", {
        id,
        kind,
        href: link.dataset[kind],
        documentHref,
      });
      if (result.ok && kind === "image" && link.isConnected) {
        delete link.dataset.previewError;
        showImage(result.value);
      }
    } finally {
      link.ariaBusy = "false";
    }
  }
  async function submit(action, payload) {
    const { id } = payload;
    const el = findPanel(id);
    if (!el || draftStore.isSending(id)) return;
    const input = el.querySelector(".composer textarea");
    const last = el.history?.at(-1);
    const result = await emit(action, {
      previous: last?.id,
      userCount:
        last?.id === payload.turnId
          ? last?.items.filter((item) => item.type === "userMessage").length
          : 0,
      ...payload,
      ...el.renderedTurn,
      text: input.value,
      settings: composer.selectedSettings(el),
    });
    if (result.value?.sent && !signal.aborted) {
      const current = findPanel(id);
      if (!current) return;
      current.revision = null;
      panels.updatePanel(current);
    }
  }
  async function click(e, newTab = false) {
    const target = e.target;
    const card = navigationCard(target);
    if (card && (newTab || !window.getSelection().toString())) {
      return card.classList.contains("threadCard")
        ? emit("open", { id: card.dataset.id, newTab })
        : emit("project", { dir: card.dataset.project, newTab });
    }
    const historyToggle = target.closest(
      ".turnResult > .process:not([open]) > summary",
    );
    if (historyToggle) {
      // When the collapsed row is pinned, its body opens above the viewport.
      // Reveal the first step in this panel only, after the native toggle.
      const details = historyToggle.parentElement;
      const box = details.closest(".history");
      requestAnimationFrame(() => {
        if (!details.isConnected || !details.open || !box) return;
        const offset =
          details.getBoundingClientRect().top - box.getBoundingClientRect().top;
        if (offset < 0) box.scrollTop += offset;
      });
      return;
    }
    if (target.closest("a[data-mock-desktop]")) {
      e.preventDefault();
      return dom.toast(tr("模擬模式不會開啟桌面對話。"));
    }
    const video = target.closest("a[data-upload-video]");
    if (video) {
      e.preventDefault();
      return media.showVideo(null, null, {
        url: video.href,
        name: video.download,
      });
    }
    const link = target.closest(linkSelector);
    if (link) {
      e.preventDefault();
      return openLink(link);
    }
    const b = target.closest("button[data-action]");
    if (!b || b.disabled) return;
    const action = b.dataset.action;
    if (action === "projectGrip") return dom.toast(b.title);
    const id = b.closest("[data-id]")?.dataset.id;
    const el = b.closest("article") || dom.dialog;
    if (action === "sidebar") return document.body.classList.toggle("mobile");
    if (action === "previewUpload") {
      const file = draftStore.attachments.get(id || dom.dialog)?.upload;
      if (file) return media.showVideo(null, null, file);
      return;
    }
    if (action === "image")
      return el.querySelector('input[type="file"]').click();
    if (action === "enlarge") return showImage(b.querySelector("img").src);
    if (action === "copyBlock") {
      const result = await emit(action, {
        text: media.blockText(b.previousElementSibling),
      });
      if (result.value) media.markCopied(b);
      return;
    }
    if (!Object.hasOwn(uiEvents, action)) return;
    const payload = {
      id,
      dir:
        b.closest("[data-project]")?.dataset.project ??
        navigation.currentProject,
      epoch: session.state.epoch,
      turnId: session.state.turns?.[id],
    };
    if (newTab) payload.newTab = true;
    if (action === "send" || action === "localSend")
      return submit(action, payload);
    if (action === "stop") Object.assign(payload, el.renderedTurn);
    if (action === "create") {
      const choices = $("#body .skillChoices");
      const changed =
        choices &&
        [...choices.querySelectorAll("input[type=checkbox]")].some(
          (el) => el.checked !== el.defaultChecked,
        );
      Object.assign(payload, {
        cwd: skillManager.newChatFolder(),
        text: $("#prompt").value,
        settings: composer.selectedSettings(dom.dialog),
        kind: $("#body .sessionCategory").value,
        selection: changed
          ? { cwd: choices.dataset.cwd, ids: skillManager.selectedSkillIds() }
          : null,
      });
    }
    if (action === "open")
      payload.fromReminder = !!b.closest("#persistentNotice");
    if (action === "filterSessions") payload.filter = b.dataset.filter;
    if (action === "applySkills")
      Object.assign(payload, {
        cwd: b.dataset.cwd,
        ids: skillManager.selectedSkillIds(),
      });
    const box = b.closest(".request");
    if (box) {
      payload.epoch = box.parentElement.requestEpoch;
      payload.key = box.dataset.key;
      payload.answers = action === "answer" ? answersFor(box) : {};
      if (!payload.answers) return dom.toast(tr("請回答所有問題"));
    }
    if (box && (action === "answer" || action === "skipQuestion")) {
      const controls = box.querySelectorAll("fieldset, .actions button");
      const label = b.textContent;
      box.setAttribute("aria-busy", "true");
      for (const control of controls) control.disabled = true;
      b.textContent = tr("送出中…");
      if (dom.approvalDialog.open) $("#approvalError").textContent = "";
      try {
        await emit(action, payload);
      } finally {
        b.textContent = label;
        for (const control of controls) control.disabled = false;
        box.removeAttribute("aria-busy");
      }
      return;
    }
    const lock = lockDuringRequest.has(action);
    if (lock) b.disabled = true;
    try {
      await emit(action, payload);
      if (action === "clear") composer.attachment(el);
    } finally {
      if (lock) b.disabled = false;
    }
  }
  listen(document, "click", (e) => {
    if (e.button === 0) return click(e).catch(dom.toast);
  });
  // Suppress middle-button autoscroll only on navigation targets. Open once
  // on release, leaving links and other controls to their native behavior.
  function middleClick(e) {
    if (e.button !== 1) return;
    const button = e.target.closest("button[data-action]:enabled");
    if (!tabActions.has(button?.dataset.action) && !navigationCard(e.target))
      return;
    e.preventDefault();
    if (e.type === "auxclick") return click(e, true).catch(dom.toast);
  }
  listen(document, "mousedown", middleClick);
  listen(document, "auxclick", middleClick);
  listen($("#imageViewer"), "close", () =>
    $("#imageViewer img").removeAttribute("src"),
  );
  listen(dom.dialog, "close", () => {
    if (!dom.dialog.open) draftStore.attachments.delete(dom.dialog);
  });
  listen(document, "input", ({ target }) => {
    if (target.id === "fontScale")
      return emit("fontScale", { percent: target.valueAsNumber });
    if (target.matches(".findOption"))
      skillManager.filterSkillList(target, "#body .skillOptions label");
    const field = target.closest("fieldset[data-q]");
    if (field) {
      field.removeAttribute("aria-invalid");
      const other = field.querySelector("input:not([type=radio])");
      const radio = field.querySelector("input:checked");
      if (target === radio && other) other.value = "";
      if (target === other && radio) radio.checked = false;
    }
    if (target.id === "query" || target.id === "filter") cards.library();
    if (target.matches("#prompt,article .composer textarea"))
      composer.updateInputHint(target);
    if (target.id === "prompt") composer.updateCreateLabel();
    if (target.matches("article .composer textarea"))
      void emit("draft", {
        id: target.closest("article").dataset.id,
        text: target.value,
      });
  });
  uiBus.on(uiEvents.attach, ({ id, file }) => {
    const panel = id ? findPanel(id) : dom.dialog;
    if (panel) composer.attachFile(panel, file);
  });
  const attach = (el, file) => emit("attach", { id: el.dataset.id, file });
  listen(document, "change", ({ target }) => {
    if (target.id === "language")
      return emit("language", { preference: target.value });
    if (target.id === "cwd") return emit("folderChanged", {});
    if (target.matches(".sessionCategory")) {
      const id = target.closest("[data-id]")?.dataset.id;
      if (id) void emit("category", { id, value: target.value });
      return;
    }
    const el = target.closest("article,dialog");
    if (!el) return;
    if (target.matches(".model,.effort,.planMode")) {
      if (target.matches(".model"))
        composer.configureControls(el, composer.selectedSettings(el));
      if (el.dataset.id) {
        void emit("options", {
          id: el.dataset.id,
          settings: composer.selectedSettings(el),
        });
        composer.renderMode(el);
      }
    }
    if (target.type === "file") {
      const file = target.files[0];
      target.value = "";
      void attach(el, file);
    }
  });
  listen(document, "keydown", (e) => {
    if (dom.approvalDialog.open || e.isComposing || e.keyCode === 229) return;
    if ((e.metaKey || e.ctrlKey) && e.key === "k") {
      e.preventDefault();
      document.body.classList.toggle(
        "mobile",
        matchMedia("(max-width:720px)").matches,
      );
      $("#query").focus();
    }
    if (
      e.target.matches("article .composer textarea") &&
      e.key === "Enter" &&
      !e.shiftKey
    ) {
      e.preventDefault();
      e.target.closest("article").querySelector("[data-action=send]").click();
    }
  });
  listen(document, "pointerdown", ({ target }) => {
    if (
      matchMedia("(max-width:720px)").matches &&
      !target.closest("aside,dialog,[data-action=sidebar]")
    )
      document.body.classList.remove("mobile");
  });
  listen(document, "paste", (e) => {
    if (e.defaultPrevented || !e.clipboardData) return;
    const el = composer.attachmentTarget(e.target);
    if (!el) return;
    let file = e.clipboardData.files[0];
    if (!file) {
      // If the attachment slot is in use, leave plain text paste to the
      // browser. The normal long-message path can still send both together.
      if (
        !e.target.matches("#prompt, article .composer textarea") ||
        draftStore.attachments.has(el.dataset.id || dom.dialog)
      )
        return;
      const text = e.clipboardData.getData("text/plain");
      if (!uploads.isLongPaste(text)) return;
      file = new File([text], "pasted-text.txt", { type: "text/plain" });
    }
    e.preventDefault();
    void attach(el, file);
  });
  for (const event of ["dragover", "drop"])
    listen(document, event, (e) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      if (event !== "drop") return;
      const el =
        composer.attachmentTarget(e.target) || e.target.closest("article");
      if (el) void attach(el, e.dataTransfer.files[0]);
    });
}
