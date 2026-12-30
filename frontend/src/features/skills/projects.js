import { $, esc } from "../../shared/dom.js";
import { icon } from "../../shared/icons.js";
import { projectName } from "../../shared/projects.js";
import { tr } from "../../shared/i18n/index.js";
import { supportsProjectLinks, skillAvailable } from "./catalog.js";

export function createProjectPicker({
  getDraft,
  workspace,
  catalog,
  mockMode,
  uiBus,
}) {
  const { canManageSkills, canSaveSkill, canScopeProjects, canAutoProjects } =
    catalog;
  function renderScope(draft) {
    const selected = draft.scope === "selected";
    const native = draft.original?.category === "native";
    const controls = $("#scopeControls");
    const needsRestart = !canManageSkills();
    $("#skillForm").querySelector("[type=submit]").disabled =
      !canSaveSkill(draft.original) || !!draft.loading;
    controls.hidden =
      needsRestart ||
      (native ? !draft.data?.editable : !!draft.original?.revision);
    $("#skillForm").elements.scopeMode.value = draft.scope;
    $("#skillScope").disabled = !canScopeProjects();
    const implicit = $("#skillImplicit");
    implicit.disabled =
      !canScopeProjects() ||
      (selected && (!canAutoProjects() || !supportsProjectLinks(draft)));
    implicit.checked = selected
      ? canAutoProjects() && supportsProjectLinks(draft) && draft.projectAuto
      : draft.implicit;
    renderScopeHint(draft);
    $("#projectPicker").hidden = !selected || !canScopeProjects();
    if (!$("#projectPicker").hidden) renderSkillProjects();
    const archive = $("#deleteSkill");
    archive.hidden =
      needsRestart ||
      !draft.original ||
      (native ? !draft.data?.personal : !!draft.original.revision);
    archive.textContent = native ? tr("封存 Skill") : tr("刪除 Skill");
    if (draft.data?.editable && draft.data.implicit === null) {
      $("#skillScope").disabled = implicit.disabled = true;
      $("#projectPicker").hidden = true;
      $("#scopeHint").textContent = tr("部分設定無法確認，已略過。");
    }
    const description = $("#skillIncludeDescription");
    const supported = catalog.canIncludeDescription();
    description.disabled = !supported || implicit.disabled || !implicit.checked;
    description.checked = !description.disabled && draft.includeDescription;
    $("#skillDescriptionHint").textContent = supported
      ? tr("在 {appName} 的新對話中，讓 Codex 參考此 Skill 的 description。")
      : tr("請重啟 {appName} 後台以使用此功能。");
  }
  function renderScopeHint(draft) {
    $("#scopeHint").textContent =
      !canScopeProjects() || (draft.scope === "selected" && !canAutoProjects())
        ? tr("請重啟 {appName} 後台以設定專案範圍。")
        : draft.scope === "selected"
          ? draft.original?.allowedSessions && !draft.projectDirs.size
            ? tr("請重新選擇可用專案，或選擇全部專案。")
            : !supportsProjectLinks(draft)
              ? tr("僅個人 Skill 支援專案連結。此 Skill 可手動選用。")
              : (draft.projectAuto
                  ? tr("由 Codex 自行選用。")
                  : tr("僅清單內的專案可手動選用。")) +
                (mockMode
                  ? ""
                  : " " +
                    tr(
                      "儲存後會在專案的 .agents/skills 建立連結，子資料夾也可能適用。",
                    ))
          : "";
  }
  function projectRow(dir, add) {
    const action = esc(add ? tr("加入專案") : tr("移除專案"));
    const name = esc(projectName(dir));
    const path = esc(dir);
    const pin = add
      ? ""
      : '<label class="projectPin"><input type="checkbox" value="' +
        path +
        '"' +
        (getDraft().assignedProjects.has(dir) ? " checked" : "") +
        ">" +
        tr("所有對話每回合固定使用") +
        "</label>";
    const text =
      "<span>" + name + "<small>" + path + "</small>" + pin + "</span>";
    const button =
      '<button type="button" value="' +
      path +
      '" aria-label="' +
      action +
      " · " +
      path +
      '" title="' +
      action +
      '">';
    return add
      ? button + text + icon("plus") + "</button>"
      : "<div>" +
          icon("folder") +
          text +
          button +
          icon("x") +
          "</button></div>";
  }
  function renderSkillProjects() {
    const { projectDirs } = getDraft();
    $("#skillProjects").innerHTML =
      [...projectDirs].map((dir) => projectRow(dir, false)).join("") ||
      "<small>" + tr("尚未加入專案。") + "</small>";
    if (!$("#projectChooser").hidden) renderProjectChoices();
  }
  function renderProjectChoices() {
    const { projectDirs, original } = getDraft();
    const q = $("#skillProjectSearch").value.trim().toLowerCase();
    const dirs = new Set([
      ...workspace.projects().keys(),
      ...workspace.pinnedProjects,
      ...(original?.allowedProjects ?? []),
    ]);
    $("#projectChoices").innerHTML =
      [...dirs]
        .filter(
          (dir) =>
            dir &&
            !projectDirs.has(dir) &&
            dir.toLowerCase().includes(q) &&
            (!original ||
              getDraft().data?.personal ||
              original.allowedProjects?.includes(dir) ||
              skillAvailable(original, dir)),
        )
        .map((dir) => projectRow(dir, true))
        .join("") || "<small>" + tr("沒有符合的專案") + "</small>";
  }
  function toggleProjectChooser(open) {
    $("#projectChooser").hidden = !open;
    $("#addSkillProject").setAttribute("aria-expanded", open);
    $("#addSkillProject").innerHTML = icon(open ? "x" : "plus");
    $("#addSkillProject").title = tr(open ? "關閉" : "加入專案");
    $("#addSkillProject").setAttribute(
      "aria-label",
      $("#addSkillProject").title,
    );
    $("#skillProjectSearch").value = "";
    if (open) renderProjectChoices();
    else $("#projectChoices").replaceChildren();
  }

  function bindChooser(listen) {
    const addProject = $("#addSkillProject");
    const chooser = $("#projectChooser");
    const projectSearch = $("#skillProjectSearch");
    listen(addProject, "click", () => {
      toggleProjectChooser(chooser.hidden);
      if (!chooser.hidden) projectSearch.focus();
    });
    listen(chooser, "keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        toggleProjectChooser(false);
        addProject.focus();
      } else if (e.key === "Enter" && e.target === projectSearch) {
        e.preventDefault();
        $("#projectChoices button")?.click();
      }
    });

    listen(projectSearch, "input", renderProjectChoices);
    for (const list of [$("#projectChoices"), $("#skillProjects")]) {
      listen(list, "click", (event) => {
        const button = event.target.closest("button");
        if (!button) return;
        uiBus.emit("skill:setProject", {
          projectKey: button.value,
          selected: list.id === "projectChoices",
        });
      });
    }
  }

  function showProjectChange(draft) {
    toggleProjectChooser(false);
    renderSkillProjects();
    renderScopeHint(draft);
    $("#addSkillProject").focus();
  }

  function showScopeChange(draft) {
    toggleProjectChooser(false);
    renderScope(draft);
  }

  return {
    renderSkillProjects,
    renderScope,
    renderScopeHint,
    showScopeChange,
    showProjectChange,
    bindChooser,
  };
}
