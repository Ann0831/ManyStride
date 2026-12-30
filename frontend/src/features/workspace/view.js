import { tr } from "../../shared/i18n/index.js";
import { btn, esc, $, $$ } from "../../shared/dom.js";
import { icon, icons } from "../../shared/icons.js";
import { projectName, threadName } from "../../shared/projects.js";
import { md, renderMath } from "../../shared/markdown/render.js";
import { describeActivity } from "../../shared/activity.js";

export function createCards({
  dom,
  inboxUI,
  navigation,
  rules,
  session,
  signal,
  skillManager,
  statusView,
  stream,
  workspace,
}) {
  function projectToggle(dir, picker = false, label = false) {
    const on = (
      picker ? workspace.selection : workspace.pinnedProjects
    ).includes(dir);
    const action = on ? tr("移出工作區") : tr("加入工作區");
    return btn(
      "toggle",
      on ? tr("將專案移出工作區") : tr("將專案加入工作區"),
      icon(on ? "check" : "plus") + (label ? action : ""),
      on ? "pinned" : "",
    );
  }
  function rows(query = "", picker = false, recent = false) {
    const q = query.trim().toLowerCase();
    const groups = workspace.projects();
    let html = "",
      count = 0;
    for (const [dir, list] of groups) {
      const name = projectName(dir);
      const matches = (dir + " " + name).toLowerCase().includes(q)
        ? list
        : list.filter((t) => threadName(t).toLowerCase().includes(q));
      if (!matches.length) continue;
      if (recent && count++ >= 4) break;
      const attr = ' data-project="' + esc(dir) + '"';
      if (picker || recent) {
        html +=
          '<div class="row"' +
          attr +
          ">" +
          btn(
            picker ? "toggle" : "project",
            dir || name,
            "<i>" +
              icon("folder") +
              '</i><span class="clip">' +
              esc(name) +
              " · " +
              tr("{n} 個對話", { n: list.length }) +
              '<small class="clip">' +
              esc(dir) +
              "</small></span>",
            "name",
          ) +
          projectToggle(dir, picker, recent) +
          "</div>";
        continue;
      }
      html +=
        '<div class="group"' +
        attr +
        ">" +
        btn(
          "project",
          dir || name,
          icon("folder") + '<span class="clip">' + esc(name) + "</span>",
          "groupName",
        ) +
        projectToggle(dir) +
        "</div>";
      for (const t of matches) {
        html +=
          '<div class="row ' +
          (navigation.focusId === t.id ? "selected" : "") +
          '" data-id="' +
          esc(t.id) +
          '">' +
          btn(
            "open",
            threadName(t),
            '<span class="clip">' +
              esc(threadName(t)) +
              "</span>" +
              (rules.category(t.id) === "long"
                ? '<span class="longMarker" title="' +
                  tr("長時間") +
                  '">' +
                  icon("clock") +
                  "</span>"
                : ""),
            "name",
          ) +
          "</div>";
      }
    }
    return (
      html ||
      '<p class="hint">' +
        (workspace.loaded ? tr("沒有符合的專案") : tr("正在讀取…")) +
        "</p>"
    );
  }
  function library() {
    $("#library").innerHTML = rows($("#query").value);
    $("#count").textContent = workspace.pinnedProjects.length;
    if (dom.dialog.open && dom.modal === "choose") {
      $("#picker").innerHTML = rows($("#filter").value, true);
      $("#apply").textContent = tr("套用選擇（{n}）", {
        n: workspace.selection.length,
      });
    }
  }
  function cardPreview(id) {
    if (session.threads.get(id)?.draftCategory) return tr("尚未送出第一則訊息");
    if (session.running(id)) {
      const { text, card } = session.progress.get(id) || {};
      const action = card?.action && describeActivity(card.action, true);
      const prefix =
        card?.status === "completed"
          ? "✓ "
          : card?.status === "failed"
            ? tr("失敗") + " · "
            : card?.status === "previous"
              ? tr("上一步") + " · "
              : "";
      const lines = [action && prefix + action, card?.step]
        .filter(Boolean)
        .map(
          (line) =>
            '<span class="cardActivity clip" title="' +
            esc(line) +
            '">' +
            esc(line) +
            "</span>",
        )
        .join("");
      const message = card?.reply || text;
      const excerpt = message && compactPreview(message.slice(-500));
      if (lines || excerpt)
        return (
          lines +
          (excerpt
            ? '<span class="cardLiveText"><span>' + excerpt + "</span></span>"
            : "")
        );
      return inboxUI.blocked(id)
        ? tr("待處理請求")
        : statusView.activityLabel(session.state.activity?.[id]);
    }
    const label = session.state.previewLabels?.[id];
    if (label?.type === "unsupported")
      return esc(tr("網頁未支援此請求：{method}", { method: label.method }));
    if (label?.type === "stopped") return tr("已停止");
    if (label?.type === "completed") return tr("已完成");
    const text = session.state.latest?.[id] || session.previews.get(id);
    if (!text)
      return session.previews.has(id) ? tr("尚無回覆") : tr("讀取回覆中…");
    return compactPreview(text);
  }
  function compactPreview(text) {
    // Keep block formatting compact inside the card preview.
    const env = { compact: true };
    const parts = [];
    for (const token of md.parse(text, env)) {
      if (token.type === "inline") {
        parts.push(md.renderer.renderInline(token.children, md.options, env));
      } else if (token.type === "formula") {
        parts.push(renderMath(token, true));
      } else if (token.type === "fence" || token.type === "code_block") {
        parts.push("<code>" + esc(token.content) + "</code>");
      }
    }
    return parts.join(" · ");
  }
  function renderIndex() {
    if (navigation.mode === "home") overview();
    else if (navigation.mode === "project") projectView();
    else return;
    previewObserver.disconnect();
    previewQueue.clear();
    for (const card of $$(".card[data-id]")) {
      const { id } = card.dataset;
      if (
        id &&
        !session.get(id).draftCategory &&
        !session.running(id) &&
        !session.previews.has(id) &&
        !session.state.latest?.[id]
      )
        previewObserver.observe(card);
    }
  }
  // A project can contain hundreds of threads. Fetch only nearby previews and
  // retain the reply excerpt, leaving full histories to the conversation view.
  const previewQueue = new Set(),
    previewLoads = new Set();
  const previewObserver = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!target.isConnected) continue;
        if (isIntersecting) previewQueue.add(target);
        else previewQueue.delete(target);
      }
      loadPreviews();
    },
    { root: dom.view, rootMargin: "240px 0px" },
  );
  function loadPreviews() {
    for (const card of previewQueue) {
      if (previewLoads.size >= 3) break;
      const { id } = card.dataset;
      if (previewLoads.has(id)) continue;
      previewQueue.delete(card);
      previewObserver.unobserve(card);
      if (!card.isConnected) continue;
      if (session.previews.has(id) || session.state.latest?.[id]) {
        card.querySelector("p").innerHTML = cardPreview(id);
        continue;
      }
      previewLoads.add(id);
      session
        .read(id, true)
        .then(() => {
          if (card.isConnected)
            card.querySelector("p").innerHTML = cardPreview(id);
        })
        .catch(() => {
          if (card.isConnected)
            card.querySelector("p").textContent = tr("無法讀取預覽");
        })
        .finally(() => {
          previewLoads.delete(id);
          loadPreviews();
        });
    }
  }
  function projectCard([dir, list], index, entries) {
    const active = list.filter((t) => session.running(t.id));
    const latest =
      active.find((t) => !inboxUI.blocked(t.id)) || active[0] || list[0];
    const prefix = active.length ? tr("目前進度") + " · " : tr("最新 · ");
    const name = projectName(dir);
    const badge = latest
      ? statusView.status(latest.id)
      : '<span class="dot">' + tr("沒有對話") + "</span>";
    const duplicate = workspace.pinnedProjects.some(
      (other) => other !== dir && projectName(other) === name,
    );
    return (
      '<section class="card" data-project="' +
      esc(dir) +
      '" data-id="' +
      esc(latest?.id) +
      '">' +
      '<div class="bar">' +
      (entries.length > 1
        ? btn(
            "projectGrip",
            tr("拖曳或用方向鍵移動「{project}」（{position}/{total}）", {
              project: duplicate ? dir : name,
              position: index + 1,
              total: entries.length,
            }),
            icon("move"),
            "projectGrip",
          )
        : "") +
      icon("folder") +
      '<span class="clip" title="' +
      esc(dir) +
      '">' +
      tr("{n} 個對話", { n: list.length }) +
      (duplicate ? " · " + esc(dir) : "") +
      "</span>" +
      btn("toggle", tr("將專案移出工作區"), icon("x")) +
      "</div><h2>" +
      btn(
        "project",
        dir || name,
        '<span class="clip">' + esc(name) + "</span>",
      ) +
      '</h2><div class="latest clip">' +
      (latest ? prefix + esc(threadName(latest)) : esc(dir)) +
      "</div><p>" +
      (latest ? cardPreview(latest.id) : "") +
      '</p><div class="bar">' +
      badge +
      '<div class="actions">' +
      (latest && session.pending(latest.id).length
        ? btn("inbox", tr("處理請求"), tr("處理請求"), "primary")
        : "") +
      btn("project", tr("查看專案對話"), tr("查看對話") + " " + icon("right")) +
      "</div></div></section>"
    );
  }
  function overview() {
    const focused = document.activeElement
      ?.closest(".projectGrip")
      ?.closest(".card")?.dataset.project;
    const entries = workspace.workspace();
    const all = entries.flatMap(([, list]) => list);
    dom.view.innerHTML =
      '<div class="overview"><div class="bar"><h1>' +
      tr("我的工作區") +
      "</h1>" +
      (entries.length
        ? btn("choose", tr("選擇專案"), icon("plus") + " " + tr("選擇專案"))
        : "") +
      '</div><div class="tags"><span>' +
      tr("{n} 個專案", { n: entries.length }) +
      "</span><span>" +
      tr("{n} 個對話", { n: all.length }) +
      '</span><span class="dot running">' +
      tr("{n} 執行中", {
        n: all.filter((t) => session.running(t.id) && !inboxUI.blocked(t.id))
          .length,
      }) +
      '</span><span class="dot waiting">' +
      tr("{n} 待回覆", { n: all.filter((t) => inboxUI.blocked(t.id)).length }) +
      "</span></div>" +
      (entries.length
        ? '<div class="cards">' + entries.map(projectCard).join("") + "</div>"
        : $("#empty").innerHTML) +
      "</div>";
    if ($("#recent")) $("#recent").innerHTML = rows("", false, true);
    if (focused !== undefined)
      $$(".card[data-project]")
        .find((card) => card.dataset.project === focused)
        ?.querySelector(".projectGrip")
        ?.focus({ preventScroll: true });
    icons();
  }
  function threadCard(t) {
    const { id, updatedAt } = t;
    const name = threadName(t);
    const kind = rules.category(id);
    return (
      '<section class="card threadCard" data-id="' +
      esc(id) +
      '">' +
      '<div class="threadMeta"><span class="chatIcon">' +
      icon(kind === "long" ? "clock" : "chat") +
      "</span><time>" +
      (updatedAt ? workspace.threadDate.format(updatedAt * 1000) : "") +
      "</time>" +
      rules.categorySelect(kind) +
      statusView.status(id) +
      "</div>" +
      "<h2>" +
      btn("open", name, "<span>" + esc(name) + "</span>", "name") +
      "</h2>" +
      '<div class="replyBubble"><p>' +
      cardPreview(id) +
      "</p></div>" +
      '<div class="threadActions">' +
      statusView.native(id) +
      rules.rulesLink(id) +
      (session.pending(id).length
        ? btn("inbox", tr("處理請求"), tr("處理請求"), "primary")
        : "") +
      btn(
        "open",
        tr("開啟對話"),
        tr("開啟對話") + " " + icon("right"),
        "openThread",
      ) +
      "</div></section>"
    );
  }
  function projectView() {
    const dir = navigation.currentProject;
    const list = workspace.projects().get(dir) || [];
    const filter = workspace.projectFilters.get(dir) || "all";
    const longCount = list.filter(
      (t) => rules.category(t.id) === "long",
    ).length;
    const visible =
      filter === "all"
        ? list
        : list.filter((t) => rules.category(t.id) === filter);
    const tab = (value, label, count) =>
      '<button data-action="filterSessions" data-filter="' +
      value +
      '" aria-pressed="' +
      (filter === value) +
      '">' +
      label +
      "<span>" +
      count +
      "</span></button>";
    dom.view.innerHTML =
      '<section class="overview project" data-project="' +
      esc(dir) +
      '"><div class="projectBanner"><div class="projectInfo"><div class="projectLabel">' +
      icon("folder") +
      tr("專案對話") +
      "</div><h1>" +
      esc(projectName(dir)) +
      '</h1><div class="projectPath">' +
      esc(dir) +
      "</div></div>" +
      projectToggle(dir, false, true) +
      '</div><div class="threadSummary"><div class="sessionFilters" role="group" aria-label="' +
      tr("對話分類") +
      '">' +
      tab("all", tr("全部"), list.length) +
      tab("normal", tr("一般"), list.length - longCount) +
      tab("long", tr("長時間"), longCount) +
      "</div><span>" +
      tr("最近更新優先") +
      "</span>" +
      skillManager.projectSkillButton(dir) +
      btn("new", tr("新增對話"), icon("plus") + tr("新增對話"), "primary") +
      '</div><div class="cards threadList">' +
      visible.map(threadCard).join("") +
      "</div>" +
      (visible.length
        ? ""
        : '<p class="hint">' +
          (list.length
            ? tr("這個分類還沒有對話。")
            : tr("此專案目前沒有對話。")) +
          "</p>") +
      "</section>";
  }
  function choose() {
    workspace.beginSelection();
    dom.popup(
      tr("選擇工作區專案"),
      '<input class="field" id="filter" placeholder="' +
        tr("搜尋對話或專案") +
        '"><div id="picker"></div><hr><button class="primary" data-action="apply" id="apply"></button>',
      "choose",
    );

    library();
  }
  async function refreshLiveCards() {
    await Promise.all(
      $$(".card[data-id] .running").map(async (badge) => {
        const id = badge.closest(".card").dataset.id;
        try {
          const live = await session.live(id);
          if (
            live &&
            badge.isConnected &&
            (!session.state.cardProgressStream || !stream.streamConnected())
          ) {
            if (!session.state.activity)
              badge.textContent = statusView.activityLabel(live.items.at(-1));
            session.setLiveProgress(id, live);
          }
        } catch {
          if (badge.isConnected) badge.textContent = tr("狀態更新失敗");
        }
      }),
    );
  }
  function unmount() {
    previewObserver.disconnect();
    previewQueue.clear();
  }
  signal.addEventListener("abort", unmount, { once: true });
  const unsubscribe = session.onProgress((changes) => {
    for (const card of $$(".card[data-id]")) {
      const id = card.dataset.id;
      if (changes.has(id)) card.querySelector("p").innerHTML = cardPreview(id);
    }
  });
  signal.addEventListener("abort", unsubscribe, { once: true });
  return {
    library,
    renderIndex,
    choose,
    refreshLiveCards,
    unmount,
    projectToggle,
  };
}
