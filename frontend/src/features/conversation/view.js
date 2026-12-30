import uploads from "../../../../shared/uploads.cjs";
import { btn, esc, $$ } from "../../shared/dom.js";
import { threadName, projectKey } from "../../shared/projects.js";
import { tr, localError, language } from "../../shared/i18n/index.js";
import { icon } from "../../shared/icons.js";
import { md } from "../../shared/markdown/render.js";
import { createHistoryWindow } from "./history.js";
import { bindInputBubbles } from "./inputBubbles.js";
import { renderTurn, userMessage } from "./timeline.js";
import { describeActivity } from "../../shared/activity.js";

export function renderDocument(preview, name, text) {
  if (/\.(md|markdown)$/i.test(name)) {
    preview.classList.add("message");
    preview.innerHTML = md.render(text, { documentPreview: true });
  } else {
    const pre = document.createElement("pre");
    pre.textContent = text;
    preview.replaceChildren(pre);
  }
}

export function createPanels({
  cards,
  composer,
  draftStore,
  inboxUI,
  media,
  mockInputs,
  mockMode,
  navigation,
  onRead,
  rules,
  session,
  signal,
  statusView,
  stream,
}) {
  function panelTitle(id) {
    const t = session.get(id);
    return (
      btn(
        "open",
        t.cwd,
        '<span class="clip">' + esc(threadName(t)) + "</span>",
      ) +
      '<div class="actions"><label class="categoryLabel">' +
      tr("分類") +
      rules.categorySelect(rules.category(id)) +
      "</label>" +
      btn(
        "sessionSkills",
        tr("專案 Skills"),
        icon("pen") + '<span class="clip">' + tr("專案 Skills") + "</span>",
        "skillButton",
      ) +
      rules.rulesLink(id) +
      '<small class="status">' +
      statusView.status(id) +
      "</small>" +
      cards.projectToggle(projectKey(t.cwd)) +
      statusView.native(id) +
      (navigation.mode === "split"
        ? btn("open", tr("放大"), icon("expand"))
        : "") +
      "</div>"
    );
  }
  function panel(id) {
    const t = session.get(id);
    return (
      '<article data-id="' +
      esc(id) +
      '" data-project="' +
      esc(projectKey(t.cwd)) +
      '"><div class="panelTitle">' +
      panelTitle(id) +
      '</div><div class="history"><button class="olderTurns" hidden></button><div class="messages"><span class="loadingTurns" role="status" data-i18n="載入對話…">' +
      tr("載入對話…") +
      '</span></div><div class="outgoing"></div><button class="newerTurns" hidden></button></div><div class="activity" role="status" aria-atomic="true"></div><div class="composer"><textarea rows="2" placeholder="' +
      tr("傳送訊息給 Codex…") +
      '" aria-label="' +
      tr("訊息") +
      '">' +
      esc(draftStore.drafts.get(id) || "") +
      "</textarea>" +
      composer.attachmentFields +
      '<div class="actions">' +
      composer.fileInput +
      btn("image", tr("附加檔案"), icon("plus")) +
      composer.modelControls() +
      '<span class="controls actions"></span>' +
      '<span class="modeBadge" role="status" aria-atomic="true"></span>' +
      btn("send", tr("送出"), icon("up")) +
      '</div><div class="sub">' +
      tr("正在確認連線…") +
      "</div></div></article>"
    );
  }
  function showActivity(el) {
    const id = el.dataset.id;
    const bar = el.querySelector(".activity");
    const active = session.running(id);
    let label = "";
    const sending = draftStore.isSending(id);
    el.querySelector("[data-action=send]").disabled = sending;
    if (sending) label = tr("送出中…");
    else if (active && !inboxUI.blocked(id)) {
      const last = el.liveItem;
      label = statusView.activityLabel(last);
      if (last?.status === "inProgress") {
        const action = describeActivity(last, true);
        if (action) label = [tr("正在執行…"), action].join(" ");
      } else if (last?.type === "imageView" || label === tr("思考中…")) {
        if (el.lastAction)
          label = [tr("思考中…"), tr("上一步"), el.lastAction].join(" · ");
      }
    }
    if (session.disconnected && label) label = tr("連線中斷，正在重新連線…");
    bar.classList.toggle("running", Boolean(label) && !session.disconnected);
    if (bar.textContent !== label) {
      bar.replaceChildren();
      if (label) {
        const text = document.createElement("span");
        text.textContent = label;
        bar.append(text);
      }
    }
  }
  function paintEchoes(el) {
    const node = el.querySelector(".outgoing");
    const queue = draftStore.echoes(
      el.dataset.id,
      el.history,
      session.state.epoch,
    );
    if (node.last === queue.at(-1) && node.childElementCount === queue.length)
      return;
    node.last = queue.at(-1);
    node.innerHTML = queue
      .map(({ text, file }, index) =>
        userMessage(
          {
            content: [
              uploads.isLongInput(text)
                ? { type: "inputFile", preview: uploads.inputPreview(text) }
                : { type: "text", text: text.trim() },
              ...(file?.upload
                ? [{ type: "attachment", name: file.name }]
                : file
                  ? [{ type: "image", url: file.url }]
                  : []),
            ],
          },
          index,
        ),
      )
      .join("");
    bindInputBubbles(
      node,
      new Map(queue.map((message, index) => [String(index), message])),
    );
    const box = el.querySelector(".history");
    for (const image of node.querySelectorAll("img")) {
      image.onload = () => {
        if (
          image.isConnected &&
          box.scrollHeight - box.clientHeight - box.scrollTop <=
            image.offsetHeight + 24
        )
          box.scrollTop = box.scrollHeight;
      };
    }
  }
  const offSending = draftStore.onSending((sending, previous) => {
    for (const el of $$("article")) {
      const id = el.dataset.id;
      if (sending.has(id) === previous?.has(id)) continue;
      const input = el.querySelector(".composer textarea");
      const value = draftStore.drafts.get(id) ?? "";
      if (input.value !== value) input.value = value;
      composer.attachment(el);
      showActivity(el);
      if (sending.has(id)) el.pages?.latest();
      paintEchoes(el);
      if (sending.has(id)) {
        const box = el.querySelector(".history");
        box.scrollTop = box.scrollHeight;
      }
    }
  });
  signal.addEventListener("abort", offSending, { once: true });
  function paintProgress(el) {
    const node = el.querySelector(".liveProgress");
    const text = el.pages?.atLatest()
      ? session.progress.get(el.dataset.id)?.text || ""
      : "";
    if (!node || node.progress === text) return;
    const box = el.querySelector(".history");
    const bottom = box.scrollHeight - box.scrollTop - box.clientHeight < 90;
    node.innerHTML = text ? md.render(text) : "";
    node.progress = text;
    media.addCopyButtons(node);
    media.loadAgentMedia(node, el.dataset.id);
    if (bottom) box.scrollTop = box.scrollHeight;
  }
  function paintLog(el) {
    const id = el.dataset.id;
    const messages = el.querySelector(".messages");
    // Keep manual toggles when a streaming update replaces the timeline.
    const disclosures = new Map(
      [...messages.querySelectorAll("details[data-item]")].map((d) => [
        d.dataset.item,
        d.open,
      ]),
    );
    if (!messages.querySelector(".log"))
      messages.innerHTML =
        '<div class="log"></div><div class="message liveProgress" role="status" aria-label="' +
        tr("目前進度") +
        '"></div><div class="asks"></div>';
    const { turns, live } = el.pages.visible();
    paintProgress(el);
    const log = messages.querySelector(".log");
    const cwd = session.get(id).cwd;
    if (el.logLanguage !== language || el.logCwd !== cwd || !el.savedTurns) {
      el.logCwd = cwd;
      el.savedTurns = new WeakMap();
    }
    const html = turns
      .map((t, index) => {
        // Polling replaces the live turn but reuses immutable history objects.
        // Let evicted pages and their rendered markup be collected together.
        if (t !== live && el.savedTurns.has(t)) return el.savedTurns.get(t);
        const markup =
          '<div class="turnAnchor" data-turn="' +
          esc(t.id ?? index) +
          '"></div>' +
          renderTurn(t, index, t === live, cwd) +
          (t.error ? "<pre>" + esc(t.error.message) + "</pre>" : "") +
          (t.status === "interrupted"
            ? "<small>" + tr("已中斷") + "</small>"
            : "");
        if (t !== live && t.id) el.savedTurns.set(t, markup);
        return markup;
      })
      .join("");
    if (el.html !== html || el.logLanguage !== language) {
      // Keep the streaming node in chronological order, including when an
      // image or a tool result follows the most recent progress sentence.
      const progress = messages.querySelector(".liveProgress");
      messages.insertBefore(progress, messages.querySelector(".asks"));
      log.innerHTML = html;
      bindInputBubbles(log, mockInputs);
      media.addCopyButtons(log);
      media.loadAgentMedia(log, id);
      log.querySelector(".progressSlot")?.replaceWith(progress);
      media.loadLocalImages(log, id);
      el.html = html;
      el.logLanguage = language;
      for (const d of log.querySelectorAll("details"))
        if (disclosures.has(d.dataset.item))
          d.open = disclosures.get(d.dataset.item);
    }
  }
  async function updatePanel(el, force = false) {
    showActivity(el);
    if (!el.history) paintEchoes(el);
    if (el.loading) return;
    el.loading = true;
    const id = el.dataset.id,
      active = session.running(id),
      box = el.querySelector(".history"),
      messages = el.querySelector(".messages");
    try {
      const stamp = session.stamp(id);
      const draft = session.get(id);
      if (!active || el.modeTurn !== session.state.turns?.[id]) {
        el.modeTurn = session.state.turns?.[id];
        el.liveEffort = undefined;
      }
      if (draft.draftCategory) {
        messages.textContent = tr(
          "送出第一則訊息後才會建立對話。重新整理會清除這份草稿。",
        );
        el.querySelector(".sub").textContent = mockMode
          ? tr("僅建立模擬對話，不會讀寫專案。")
          : tr("可寫入專案 · 依請求批准。送出後會將所屬專案加入工作區。");
        el.querySelector(".composer textarea").placeholder =
          tr("傳送訊息給 Codex…");
        return;
      }
      const rev = JSON.stringify([
        session.state.epoch,
        session.state.revisions?.[id],
        session.state.syncErrors?.[id],
        session.state.planModes?.[id],
      ]);
      const updated = rev !== el.revision;
      el.querySelector(".sub").textContent = mockMode
        ? tr("Mock 模式 · 不會執行實際指令")
        : localError(session.state.syncErrors?.[id]) ||
          (session.state.shared
            ? session.state.owned.includes(id)
              ? tr("已與桌面同步 · 沿用回合權限")
              : tr("桌面共用模式 · 送出時接續對話")
            : tr("獨立模式 · 請勿與桌面同時操作"));
      if (
        force ||
        updated ||
        session.awaitingHistory(id) ||
        !session.historyCache.has(id) ||
        el.active !== active
      ) {
        if (!(await session.read(id)) || !el.isConnected) return;
        onRead(id);
        composer.configureControls(el);
      }
      el.querySelector(".effort-label span").textContent = active
        ? tr("下輪推理")
        : tr("推理強度");
      const live = active ? await session.live(id) : null;
      if (
        !el.isConnected ||
        !session.isCurrent(id, stamp) ||
        !session.historyCache.has(id)
      )
        return;
      el.liveEffort = live?.effort ?? live?.reasoningEffort;
      composer.renderMode(el);
      if (live && (!stream.streamConnected() || !session.progress.has(id)))
        session.setLiveProgress(id, live);
      el.liveItem = live?.items.at(-1);
      el.lastAction = "";
      if (live) {
        for (let n = live.items.length - 1; n >= 0; n--) {
          const step = live.items[n];
          if (step.type === "userMessage") break;
          el.lastAction = describeActivity(step, true);
          if (el.lastAction) break;
        }
      }
      showActivity(el);
      const turns = session.timeline(id, live);
      const key = JSON.stringify([
        session.state.epoch,
        ...session.pending(id).map((q) => [q.id, q.syncing]),
      ]);
      el.revision = rev;
      const render =
        force ||
        el.history !== turns ||
        updated ||
        active ||
        el.active !== active ||
        el.key !== key ||
        el.logLanguage !== language;
      el.active = active;
      el.history = turns;
      el.key = key;
      if (!render) return;
      el.renderedTurn = {
        epoch: session.state.epoch,
        turnId: session.state.turns?.[id],
      };
      const bottom =
        force || box.scrollHeight - box.scrollTop - box.clientHeight < 90;
      el.pages ??= createHistoryWindow(
        box,
        (cursor) => session.readPage(id, cursor),
        () => paintLog(el),
      );
      el.pages.update({
        turns,
        live,
        epoch: session.state.epoch,
        nextCursor: session.historyCache.get(id).nextCursor,
      });
      if (el.pages.atLatest() || el.logLanguage !== language || !el.html)
        paintLog(el);
      paintEchoes(el);
      if (el.ask !== key) {
        inboxUI.syncInline(
          messages.querySelector(".asks"),
          session.pending(id),
        );
        el.ask = key;
      }
      // Keep the spinner mounted across streaming updates.
      const indicator = el.querySelector(".status");
      const nextStatus = statusView.status(id);
      if (indicator.innerHTML !== nextStatus) indicator.innerHTML = nextStatus;
      el.querySelector(".controls").innerHTML = active
        ? btn("stop", tr("停止"), icon("stop"))
        : "";
      el.querySelector(".composer textarea").placeholder = active
        ? tr("追加指令…")
        : tr("傳送訊息給 Codex…");
      if (bottom && el.pages.atLatest()) box.scrollTop = box.scrollHeight;
    } catch (e) {
      if (!el.isConnected || e.name === "AbortError") return;
      messages.textContent = localError(e.message);
      el.html = null;
      el.ask = null;
    } finally {
      el.loading = false;
    }
  }
  function unmountPanels() {
    for (const el of $$(
      "article .liveProgress,article .log,article .outgoing",
    )) {
      el.mediaObserver?.disconnect();
      el.inputObserver?.disconnect();
    }
  }
  const off = session.onProgress((changes) => {
    for (const el of $$("article"))
      if (changes.has(el.dataset.id)) paintProgress(el);
  });
  signal.addEventListener(
    "abort",
    () => {
      off();
      unmountPanels();
    },
    { once: true },
  );
  return {
    panelTitle,
    panel,
    showActivity,
    paintProgress,
    updatePanel,
    unmountPanels,
  };
}
