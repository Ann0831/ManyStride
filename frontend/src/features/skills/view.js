import { $, $$, esc } from "../../shared/dom.js";
import { icons } from "../../shared/icons.js";
import {
  appName,
  tr,
  localizeStatic,
  localError,
  language,
} from "../../shared/i18n/index.js";
import { isBrowserTemplate, skillScope } from "./catalog.js";
import { skillSources, skillSource } from "./labels.js";
import { filterSkillList } from "./picker.js";
import { createProjectPicker } from "./projects.js";
function setSkillLibrary(page, open) {
  page.querySelector("#skillLibrary").hidden = !open;
  page.querySelector("#toggleSkillList").setAttribute("aria-expanded", open);
}

export function createSkillView({
  getDraft,
  catalog,
  session,
  workspace,
  dom,
  labels,
  mockMode,
  uiBus,
  signal,
  setPageTitle,
}) {
  const {
    canManageSkills,
    canReadSkills,
    canSaveSkill,
    skillRestartHint,
    savedSkills,
    loadSkills,
  } = catalog;
  const { skillDialog, view } = dom;
  const { skillLabel, skillTime } = labels;
  const projectPicker = createProjectPicker({
    getDraft,
    workspace,
    catalog,
    mockMode,
    uiBus,
  });
  const { renderScope } = projectPicker;

  let pageEvents;
  function unmount() {
    pageEvents?.abort();
  }
  function listen(element, name, fn) {
    element.addEventListener(name, fn, { signal: pageEvents.signal });
  }

  // A narrow view shows the list or the editor, never a second horizontal strip.
  const skillResize = new ResizeObserver((entries) => {
    for (const { target, contentRect } of entries) {
      const page = target.querySelector(".skillPage");
      if (!page || !contentRect.width) continue;
      const narrow = contentRect.width <= 650;
      if (page.classList.contains("narrow") === narrow) continue;
      page.classList.toggle("narrow", narrow);
      setSkillLibrary(page, !narrow);
    }
  });
  skillResize.observe(view);
  skillResize.observe(skillDialog);

  signal.addEventListener(
    "abort",
    () => {
      skillResize.disconnect();
      unmount();
    },
    { once: true },
  );

  function openEditor(reset = false) {
    const page = $("#skillForm").closest(".skillPage");
    if (page.classList.contains("narrow")) setSkillLibrary(page, false);
    if (reset)
      $("#findSkill").value =
        $("#skillSource").value =
        $("#scopeFilter").value =
          "";
  }

  function showDraftChange(draft, field) {
    if (field === "scope") projectPicker.showScopeChange(draft);
    if (field === "implicit") renderScope(draft);
    if (field === "project") projectPicker.showProjectChange(draft);
    $("#skillForm [role=status]").textContent = tr("尚未儲存");
  }

  function showRestored(draft) {
    $("#skillForm").elements.instructions.value = draft.body;
    $("#skillHelp").textContent = tr("已載入舊版，儲存後才會套用。");
    showDraftChange(draft);
  }
  function updateSkillTools(draft) {
    const { data } = draft;
    const form = $("#skillForm");
    const external = draft.original?.category === "native";
    const editor = form.elements.instructions;
    const label = $("#skillBodyLabel");
    const help = $("#skillHelp");
    renderScope(draft);
    editor.readOnly =
      !canSaveSkill(draft.original) || (external && !data?.editable);
    $("#skillUpdated").innerHTML = draft.original
      ? skillTime(data?.updatedAt ?? draft.original.updatedAt)
      : "";
    if (external) {
      editor.required = !editor.readOnly;
      editor.value = draft.loading
        ? tr("正在讀取 Skill…")
        : draft.body || tr("無法使用");
      label.textContent = editor.readOnly ? tr("SKILL.md（唯讀）") : "SKILL.md";
      const managed = ["system", "plugin"].includes(draft.original.source);
      help.textContent = draft.loadError
        ? localError(draft.loadError.message)
        : managed &&
            data &&
            !mockMode &&
            !session.state.managedSkillEditing &&
            editor.readOnly
          ? tr("請重啟 {appName} 後台以直接編輯內建與外掛 Skill。")
          : editor.readOnly
            ? ""
            : managed
              ? tr(
                  "儲存會直接修改原檔並備份舊版。Codex 或外掛更新可能覆蓋變更。",
                )
              : tr("修改前會自動備份。還原舊版後，請儲存以套用。");
    } else {
      if (draft.loadError)
        help.textContent = localError(draft.loadError.message);
      editor.value = draft.body;
      label.textContent = tr("Skill 指示");
    }
    if (!data?.versions?.length || editor.readOnly) return;
    $("#skillVersions").hidden = false;
    const versions = $("#versionSelect"),
      restore = $("#restoreSkill");
    versions.replaceChildren(new Option(tr("目前版本"), ""));
    for (const entry of data.versions)
      versions.add(
        new Option(new Date(entry.time).toLocaleString(language), entry.id),
      );
    if (
      draft.selectedVersion &&
      data.versions.some((v) => v.id === draft.selectedVersion)
    )
      versions.value = draft.selectedVersion;
    restore.disabled = !versions.value;

    listen(versions, "change", () => {
      uiBus.emit("skill:version", { version: versions.value });
      restore.disabled = !versions.value;
    });
    listen(restore, "click", () =>
      uiBus.emit("skill:restore", { version: versions.value }),
    );
  }

  function renderLibrary({
    skills,
    current,
    needsRestart,
    selectedSource,
    selectedScope,
    filter,
    listScroll,
  }) {
    $("#skillList").innerHTML =
      skills
        .map(
          (s) =>
            '<button aria-pressed="' +
            (s.id === current) +
            '"><span>' +
            esc(s.name) +
            "</span><small>" +
            skillLabel(s) +
            "</small>" +
            skillTime(s.updatedAt) +
            "</button>",
        )
        .join("") +
      (!current
        ? '<button aria-pressed="true">' + tr("新增 Skill") + "</button>"
        : "");
    $$("#skillList button").forEach((button, i) => {
      button.title = skills[i]?.path || skills[i]?.name || "";
      listen(button, "click", () =>
        uiBus.emit("skill:edit", { skillId: skills[i]?.id }),
      );
    });
    const search = $("#findSkill");
    const source = $("#skillSource");
    const scope = $("#scopeFilter");
    scope.hidden = needsRestart;
    scope.value = needsRestart ? "" : selectedScope;
    source.add(new Option(tr("全部來源"), ""));
    if (canReadSkills()) source.add(new Option(tr("可直接編輯"), "editable"));
    for (const [id, label] of skillSources)
      if (skills.some((s) => skillSource(s) === id))
        source.add(new Option(tr(label), id));
    source.value = selectedSource;

    function applyFilters() {
      filterSkillList(search, "#skillList button");
      let shown = 0;
      $$("#skillList button").forEach((btn, i) => {
        const s = skills[i];
        if (!s) {
          btn.hidden = false;
          return;
        }
        if (scope.value) btn.hidden ||= skillScope(s) !== scope.value;
        if (source.value === "editable")
          btn.hidden ||=
            !canSaveSkill(s) || (s.category === "native" && !s.editable);
        else if (source.value) btn.hidden ||= skillSource(s) !== source.value;
        if (!btn.hidden) shown++;
      });
      $("#skillTotal").textContent =
        shown === skills.length ? shown : shown + " / " + skills.length;
      $("#noSkillResults").hidden = shown > 0 || !current;
    }
    listen(scope, "change", applyFilters);
    listen(source, "change", applyFilters);
    listen(search, "input", applyFilters);
    search.value = filter;
    applyFilters();
    $("#skillList").scrollTop = listScroll;
    $("#skillList [aria-pressed=true]")?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }
  function renderSkills() {
    const draft = getDraft();
    if (!draft || signal.aborted) return;
    unmount();
    pageEvents = new AbortController();
    const { original } = draft;
    const host = skillDialog.open ? skillDialog : view;
    if (host === view) {
      setPageTitle(tr("Skills") + " · " + appName);
      view.className = "ruleBoard";
    }
    const filter = host.querySelector("#findSkill")?.value || "";
    const selectedSource = host.querySelector("#skillSource")?.value || "";
    const selectedScope = host.querySelector("#scopeFilter")?.value || "";
    const previousList = host.querySelector("#skillList");
    const listScroll = previousList?.scrollTop ?? 0;
    const narrow = host.clientWidth <= 650;
    const listOpen = previousList
      ? !host.querySelector("#skillLibrary").hidden
      : !narrow || host === view;
    host.replaceChildren($("#skillPage").content.cloneNode(true));
    localizeStatic(host);
    const page = host.querySelector(".skillPage");
    page.classList.toggle("narrow", narrow);
    setSkillLibrary(page, listOpen);
    listen($("#toggleSkillList"), "click", () => {
      const open = $("#skillLibrary").hidden;
      setSkillLibrary(page, open);
      if (open) {
        $("#skillList [aria-pressed=true]")?.scrollIntoView({
          block: "nearest",
        });
        $("#findSkill").focus({ preventScroll: true });
      }
    });
    const needsRestart = !canManageSkills();
    if (needsRestart) {
      host.querySelector(".skillNotice .hint").textContent = skillRestartHint();
      $("#addSkill").disabled = !canSaveSkill();
      if (canSaveSkill(original))
        $("#skillForm [type=submit] span").textContent = tr("儲存至這台電腦");
    }
    if (mockMode)
      host.querySelector(".skillNotice .hint").textContent = tr(
        "模擬模式只使用範例資料，不會讀寫本機 Skills。",
      );
    icons();

    listen($("#closeSkills"), "click", () => uiBus.emit("skill:close"));
    listen($("#addSkill"), "click", () => uiBus.emit("skill:create"));
    listen($("#syncSkills"), "click", () => uiBus.emit("skill:sync"));
    const form = $("#skillForm"),
      status = form.querySelector("[role=status]");
    const skills = loadSkills();
    const current = original?.id;
    const external = original?.category === "native";
    $("#skillOrigin").textContent = external
      ? original.path || original.id.slice(7)
      : "";
    $("#skillTitle").hidden = !external;
    $("#skillTitle").textContent = external ? draft.name : "";
    $("#skillDetails").hidden = external;
    for (const input of $("#skillDetails").querySelectorAll("input"))
      input.disabled = external || !canSaveSkill(original);

    renderLibrary({
      skills,
      current,
      needsRestart,
      selectedSource,
      selectedScope,
      filter,
      listScroll,
    });
    form.elements.skillName.value = draft.name;
    form.elements.description.value = draft.description;
    updateSkillTools(draft);
    projectPicker.bindChooser(listen);
    if (draft.dirty) status.textContent = tr("尚未儲存");
    else if (draft.saved === "local")
      status.textContent = tr("已儲存於這台電腦");
    else if (original?.revision || draft.saved)
      status.textContent = tr("已儲存至 Codex");
    else if (
      (original?.sessions.length ||
        original?.includeDescription ||
        (isBrowserTemplate(original) && original?.updatedAt)) &&
      savedSkills()
    )
      status.textContent = tr("已儲存於這台電腦");

    listen(form, "input", (event) => {
      const el = event.target;
      if (el.closest(".projectPin")) {
        uiBus.emit("skill:pin", { projectKey: el.value, pinned: el.checked });
        return;
      }
      const field = {
        skillName: "name",
        implicit: "implicit",
        includeDescription: "includeDescription",
        scopeMode: "scope",
        description: "description",
        instructions: "body",
      }[el.name];
      if (field)
        uiBus.emit("skill:updateDraft", {
          field,
          value: el.type === "checkbox" ? el.checked : el.value,
        });
    });
    listen(form, "submit", (event) => {
      event.preventDefault();
      uiBus.emit("skill:save", {
        skillId: current,
        revision: draft.data?.revision ?? original?.revision,
      });
    });
    listen($("#deleteSkill"), "click", () =>
      uiBus.emit("skill:remove", {
        skillId: current,
        revision: draft.data?.revision ?? original?.revision,
      }),
    );
  }
  return {
    renderSkills,
    renderSkillProjects: projectPicker.renderSkillProjects,
    updateSkillTools,
    unmount,
    openEditor,
    showDraftChange,
    showRestored,
    setSaving(saving) {
      $("#skillForm").inert = saving;
    },
    focus(field) {
      $("#skillForm").elements[field].focus();
    },
  };
}
