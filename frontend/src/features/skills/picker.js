import { $, $$, btn, esc } from "../../shared/dom.js";
import { icon } from "../../shared/icons.js";
import { projectKey, projectName } from "../../shared/projects.js";
import { tr } from "../../shared/i18n/index.js";
import { skillAvailable } from "./catalog.js";
export function newChatFolder() {
  const input = $("#cwd");
  if (!input) return;
  return input.value === input.dataset.picked
    ? input.value
    : input.value.trim();
}
export function filterSkillList(el, selector) {
  const q = el.value.trim().toLowerCase();
  for (const row of $$(selector))
    row.hidden = !(row.textContent + " " + row.title).toLowerCase().includes(q);
}
export function selectedSkillIds() {
  return $$("#body .skillOptions input:checked").map((el) => el.value);
}

export function createSkillPicker({
  session,
  navigation,
  dom,
  catalog,
  labels,
  toast,
  popup,
  syncSkills,
  uiBus,
  signal,
}) {
  const { skillTime, skillLabel } = labels;
  const {
    assignedSkills,
    loadSkills,
    canManageSkills,
    canReadSkills,
    skillRestartHint,
    allowedIn,
  } = catalog;
  const { skillDialog, dialog } = dom;
  let listEvents;
  const releaseList = () => listEvents?.abort();
  dialog.addEventListener("close", releaseList, { signal });
  signal.addEventListener("abort", releaseList, { once: true });

  function projectSkillButton(dir) {
    const count = assignedSkills(undefined, dir).length;
    const label = tr("專案 Skills");
    return btn(
      "skills",
      label,
      icon("pen") + label + (count ? " · " + count : ""),
      "projectSkillButton",
    );
  }
  function refreshSkillButtons() {
    const project = $(".threadSummary .projectSkillButton");
    if (project)
      project.outerHTML = projectSkillButton(navigation.currentProject);
  }
  function openSessionSkills(id) {
    const dir = projectKey(session.get(id).cwd);
    if (!dir) return toast(tr("請輸入資料夾"));
    popup(
      tr("專案 Skills") + " · " + projectName(dir),
      '<div id="sessionSkills" data-project="' +
        esc(dir) +
        '">' +
        '<small class="skillFolder">' +
        esc(dir) +
        "</small>" +
        '<p class="hint">' +
        tr("只列出特別指派給此專案的 Skill，不含適用所有專案的項目。") +
        "</p>" +
        '<div class="sessionSkillResults" aria-live="polite">' +
        tr("正在讀取…") +
        "</div></div>",
      "sessionSkills",
    );
    const panel = $("#sessionSkills");
    panel.dataset.thread = id;
    refreshSessionSkills();
  }
  async function refreshSessionSkills() {
    const panel = $("#sessionSkills");
    if (!dialog.open || !panel || skillDialog.open) return;
    const { project: dir, thread: id } = panel.dataset;
    const results = panel.querySelector(".sessionSkillResults");
    const current = () =>
      !signal.aborted &&
      dialog.open &&
      panel.isConnected &&
      !skillDialog.open &&
      request === catalog.request;
    const syncing = syncSkills();
    const request = catalog.request;
    const data = await syncing;
    if (!current()) return;
    if (!data) {
      results.textContent = canReadSkills()
        ? tr("同步失敗")
        : skillRestartHint();
      return;
    }

    const { skills, fixed, skipped } = await catalog.sessionSkills(
      id,
      dir,
      data,
    );
    if (current()) renderSessionSkills(results, skills, fixed, skipped);
  }
  function renderSessionSkills(results, skills, fixed, skipped) {
    releaseList();
    const scroll = results.querySelector(".autoList")?.scrollTop || 0;
    const previous = results.querySelectorAll(".autoSkill").length;
    const focus = results.contains(document.activeElement)
      ? document.activeElement.dataset.skill
      : undefined;
    results.innerHTML =
      (skipped
        ? '<p class="hint">' + tr("部分設定無法確認，已略過。") + "</p>"
        : "") +
      (skills.length
        ? '<div class="autoList"></div><div class="bar"><small class="clip">' +
          tr("最近更新優先") +
          '</small><small class="autoCount"></small></div>'
        : skipped
          ? ""
          : '<p class="hint">' + tr("此專案尚未指派專屬 Skill。") + "</p>");
    if (!skills.length) return;
    const list = results.querySelector(".autoList");
    listEvents = new AbortController();
    const options = { signal: listEvents.signal };
    list.addEventListener(
      "click",
      (event) => {
        const row = event.target.closest(".autoSkill");
        if (row) uiBus.emit("skill:open", { skillId: row.dataset.skill });
      },
      options,
    );
    const more = document.createElement("button");
    more.textContent = tr("載入更多");
    more.className = "autoMore";
    list.append(more);
    let shown = 0;
    function appendPage(size = 8) {
      const next = skills.slice(shown, shown + size);
      for (const skill of next) {
        const row = document.createElement("button");
        row.className = "autoSkill";
        row.dataset.skill = skill.id;
        row.title = skill.path || skill.name;
        row.innerHTML =
          "<span><strong>" +
          esc(skill.name) +
          "</strong><small>" +
          esc(skill.body || "") +
          "</small>" +
          skillTime(skill.updatedAt) +
          "</span>" +
          (fixed(skill)
            ? '<span class="skillMode fixed">' + tr("固定使用")
            : '<span class="skillMode">' + tr("可自動觸發")) +
          "</span>" +
          icon("right");
        list.insertBefore(row, more);
        if (focus === skill.id) row.focus({ preventScroll: true });
      }
      shown += next.length;
      results.querySelector(".autoCount").textContent = tr(
        "已顯示 {shown} / {total} 個 Skills",
        { shown, total: skills.length },
      );
      if (shown === skills.length) {
        more.remove();
        list.removeEventListener("scroll", loadOnScroll);
      }
    }
    function loadOnScroll() {
      if (list.scrollHeight - list.scrollTop - list.clientHeight < 65)
        appendPage();
    }
    list.addEventListener("scroll", loadOnScroll, options);
    more.addEventListener("click", () => appendPage(), options);
    appendPage(Math.max(8, previous));
    list.scrollTop = scroll;
  }
  function skillOptions(cwd) {
    const dir = projectKey(cwd);
    const selected = assignedSkills(undefined, dir).map((s) => s.id);
    const legacy = loadSkills().filter((s) =>
      s.sessions.some((id) => projectKey(session.threads.get(id)?.cwd) === dir),
    );
    return (
      '<div class="skillChoices" data-cwd="' +
      esc(dir) +
      '">' +
      '<p class="hint projectSkillHint">' +
      tr("勾選的 Skill 會在本專案所有現有及新增對話的每個新回合固定使用。") +
      "</p>" +
      (legacy.length
        ? '<label class="skillSelected"><input type="checkbox" id="clearLegacyPins"><span>' +
          tr("清除本專案舊的個別對話指派") +
          "<small>" +
          esc(legacy.map((s) => s.name).join(" · ")) +
          "</small></span></label>"
        : "") +
      (canManageSkills()
        ? ""
        : '<p class="hint">' + skillRestartHint() + "</p>") +
      '<input type="search" class="field findOption" aria-label="' +
      tr("搜尋 Skill") +
      '" placeholder="' +
      tr("搜尋 Skill") +
      '"><div class="skillOptions">' +
      (loadSkills()
        .filter(
          (s) =>
            allowedIn(s, undefined, dir) &&
            (selected.includes(s.id) || skillAvailable(s, cwd)),
        )
        .map(
          (s) =>
            '<label title="' +
            esc(s.path || s.name) +
            '"><input type="checkbox" value="' +
            esc(s.id) +
            '"' +
            (selected.includes(s.id)
              ? " checked"
              : canManageSkills()
                ? ""
                : " disabled") +
            "><span><strong>" +
            esc(s.name) +
            '</strong><span class="skillType">' +
            skillLabel(s, cwd) +
            "</span><small>" +
            esc(s.body || s.nativeName || tr("無法使用")) +
            "</small></span></label>",
        )
        .join("") ||
        '<p class="hint">' + tr("尚無 Skill，請先新增。") + "</p>") +
      "</div>" +
      btn(
        "manageSkills",
        tr("管理 Skills"),
        icon("pen") + tr("管理 Skills"),
        "skillManage",
      ) +
      "</div>"
    );
  }
  function refreshSkillOptions() {
    const box = $("#body .skillChoices");
    if (!box) return;
    const cwd = $("#applySkills")?.dataset.cwd ?? newChatFolder();
    // Keep manual choices while a second tab adds or edits a skill.
    const edits = new Map();
    const query = box.querySelector(".findOption").value;
    if (box.dataset.cwd === projectKey(cwd)) {
      for (const input of box.querySelectorAll("input[type=checkbox]")) {
        if (input.checked !== input.defaultChecked)
          edits.set(input.value, input.checked);
      }
    }
    box.outerHTML = skillOptions(cwd);
    const filter = $("#body .findOption");
    filter.value = query;
    filterSkillList(filter, "#body .skillOptions label");
    for (const input of $$("#body .skillChoices input[type=checkbox]")) {
      if (edits.has(input.value) && !input.disabled)
        input.checked = edits.get(input.value);
    }
  }

  catalog.subscribe(refreshSkillButtons);
  return {
    projectSkillButton,
    openSessionSkills,
    refreshSessionSkills,
    skillOptions,
    refreshSkillOptions,
  };
}
