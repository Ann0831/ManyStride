import { storageKey } from "../shared/storage.js";
import { domainEvents, uiEvents } from "../events/eventNames.js";
import { $, $$, btn, esc } from "../shared/dom.js";
import { icon } from "../shared/icons.js";
import { appName, tr } from "../shared/i18n/index.js";
import { projectName, projectKey, threadName } from "../shared/projects.js";
import { trackViewedSession } from "./viewedSession.js";

export function createNotifications({
  preferences,
  session,
  view,
  mockMode,
  api,
  toast,
  workspace,
  quota,
  domainBus,
  uiBus,
  signal,
  describeRequests,
}) {
  const soundEnabled = () => preferences.get("sound") ?? !mockMode;
  let soundContext;
  function setSoundHint(visible) {
    $("#soundHint").hidden = $("#settingsSoundHint").hidden = !visible;
  }
  function soundLabel() {
    for (const button of $$('[data-action="requestSound"]'))
      button.setAttribute("aria-checked", String(soundEnabled()));
    if (!soundEnabled()) setSoundHint(false);
  }
  const soundedKey = mockMode
    ? storageKey("MockSoundedIds")
    : storageKey("SoundedIds");

  // Only the first tab able to play a tone should claim the request.
  function withLock(name, fn) {
    return navigator.locks
      ? navigator.locks.request(name, { signal }, fn)
      : fn();
  }

  // Unlock Web Audio during a gesture, before the user switches to another tab.
  async function enableAudio() {
    if (signal.aborted) return false;
    let timer, cancelWait;
    try {
      if (!soundContext || soundContext.state === "closed")
        soundContext = new AudioContext();
      if (soundContext.state !== "running") {
        // Browsers can leave resume() pending until a later click. Don't queue
        // an old alert to play when the user eventually returns.
        await Promise.race([
          soundContext.resume(),
          new Promise((resolve) => {
            cancelWait = resolve;
            signal.addEventListener("abort", cancelWait, { once: true });
            timer = setTimeout(resolve, 750);
          }),
        ]);
      }
      if (signal.aborted) return false;
      setSoundHint(soundContext.state !== "running");
      return soundContext.state === "running";
    } catch {
      if (!signal.aborted) setSoundHint(true);
      return false;
    } finally {
      if (cancelWait) signal.removeEventListener("abort", cancelWait);
      clearTimeout(timer);
    }
  }
  function unlockSound(e) {
    if (
      soundContext?.state === "running" ||
      !soundEnabled() ||
      e.target.closest?.(".soundSettings")
    )
      return;
    void enableAudio();
  }
  document.addEventListener("click", unlockSound, { capture: true, signal });
  document.addEventListener("keydown", unlockSound, { capture: true, signal });

  const completionNotes = new Set();
  function stopCompletionSound() {
    for (const note of completionNotes) note.stop();
    completionNotes.clear();
  }
  const cues = {
    request: {
      volume: 0.13,
      decay: 0.45,
      tones: [
        [0, 659.25],
        [0.14, 987.77],
      ],
    },
    main: {
      volume: 0.09,
      decay: 0.45,
      tones: [
        [0, 783.99],
        [0.105, 587.33],
        [0.22, 392],
      ],
    },
    subagent: {
      volume: 0.065,
      decay: 0.22,
      tones: [
        [0, 1046.5],
        [0.09, 880],
      ],
    },
  };
  function chime(kind = "request", delay = 0) {
    if (signal.aborted) return false;
    const ctx = soundContext;
    if (ctx?.state !== "running") {
      setSoundHint(true);
      return false;
    }
    const start = ctx.currentTime + delay;
    const { volume, decay, tones } = cues[kind];
    for (const [offset, frequency] of tones) {
      const note = ctx.createOscillator();
      const gain = ctx.createGain();
      const at = start + offset;
      note.frequency.value = frequency;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(volume, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + decay);
      note.connect(gain).connect(ctx.destination);
      note.start(at);
      note.stop(at + decay + 0.01);
      if (kind !== "request") {
        completionNotes.add(note);
        note.onended = () => completionNotes.delete(note);
      }
    }
    return true;
  }

  async function soundOnce(ids, epoch, isCurrent, completionKind) {
    if (!ids.length || !soundEnabled() || !(await enableAudio())) return;
    const key = completionKind ? soundedKey + ":completed" : soundedKey;
    try {
      await withLock(storageKey("-request-sound"), () => {
        if (
          signal.aborted ||
          session.disconnected ||
          session.state.epoch !== epoch ||
          !soundEnabled()
        )
          return;
        const recent = JSON.parse(localStorage.getItem(key) || "[]");
        const fresh = ids.filter((id) => !recent.includes(id) && isCurrent(id));
        if (!fresh.length) return;
        // Choose cues after cross-tab deduplication. Mixed batches play the
        // short subagent cue first, then the main cue on the same audio clock.
        const kinds = new Set(fresh.map(completionKind ?? (() => "request")));
        let delay = 0;
        for (const kind of ["request", "subagent", "main"]) {
          if (!kinds.has(kind)) continue;
          if (!chime(kind, delay)) return;
          const { tones, decay } = cues[kind];
          delay += tones.at(-1)[0] + decay + 0.05;
        }
        localStorage.setItem(
          key,
          JSON.stringify([...recent, ...fresh].slice(-64)),
        );
      });
    } catch {
      if (!signal.aborted) setSoundHint(true);
    }
  }

  preferences.listen((key) => {
    if (key !== "sound" && key !== "desktopNotifications") return;
    notificationLabel();
    if (!notificationsEnabled()) {
      clearApprovalNotice();
      persistentNotification?.close();
    }
  });
  let approvalNotice;
  function notificationsEnabled() {
    return (
      !mockMode &&
      preferences.get("desktopNotifications") === true &&
      window.Notification?.permission === "granted"
    );
  }
  function notificationLabel() {
    soundLabel();
    $("#settingsDesktop").setAttribute(
      "aria-checked",
      String(notificationsEnabled()),
    );
    $("#notifications span").textContent = notificationsEnabled()
      ? tr("關閉桌面通知")
      : tr("開啟桌面通知");
  }
  function clearApprovalNotice() {
    approvalNotice?.close();
    approvalNotice = undefined;
  }
  async function toggleNotifications() {
    if (mockMode) return toast(tr("模擬模式不會啟用桌面通知。"));
    if (notificationsEnabled()) {
      preferences.set("desktopNotifications", false);
      clearApprovalNotice();
      persistentNotification?.close();
    } else {
      if (!window.Notification) return toast(tr("此瀏覽器不支援桌面通知。"));
      if (Notification.permission === "default")
        await Notification.requestPermission();
      if (signal.aborted) return;
      if (Notification.permission !== "granted")
        return toast(tr("請在瀏覽器的網站設定中允許通知。"));
      preferences.set("desktopNotifications", true);
    }
    notificationLabel();
  }
  function notifyApproval(title, silent) {
    if ((!document.hidden && document.hasFocus()) || !notificationsEnabled())
      return;
    try {
      approvalNotice = new Notification(appName + " · " + title, {
        body: tr("點一下回到 {appName} 查看並決定。"),
        tag: storageKey("-approval"),
        silent,
      });
      approvalNotice.onclick = () => {
        if (signal.aborted) return;
        window.focus();
        clearApprovalNotice();
        if (session.state.requests.length) void uiBus.emit(uiEvents.inbox, {});
      };
    } catch {
      toast(tr("桌面通知無法顯示，請檢查瀏覽器的通知設定。"));
    }
  }

  const offAdded = domainBus.on(
    domainEvents.requestsAdded,
    ({ epoch, requestIds }) => {
      if (signal.aborted || epoch !== session.state.epoch) return;
      const incoming = describeRequests(requestIds);
      if (!incoming.length) return;
      stopCompletionSound();
      void soundOnce(
        incoming.map((q) => q.id),
        epoch,
        (id) => session.state.requests.some((q) => q.id === id),
      );
      notifyApproval(
        incoming.every((q) => q.approval)
          ? tr("有新的批准請求")
          : incoming.some((q) => q.approval)
            ? tr("有新的待處理請求")
            : tr("Agent 有問題想問你"),
        !soundEnabled() || soundContext?.state === "running",
      );
    },
  );
  const offResolved = domainBus.on(
    domainEvents.approvalResolved,
    ({ epoch }) => {
      if (epoch === session.state.epoch && !session.state.requests.length)
        clearApprovalNotice();
    },
  );

  // Expire each batch independently so a busy project cannot keep older
  // completions on screen. The native approval dialog owns the top layer.
  const notice = $("#completionNotice");
  const viewed = trackViewedSession(view, signal);
  const batches = new Map();
  const agents = notice.querySelector(".completedAgents");
  const work = notice.querySelector(".completedWork");
  function refreshCompletionNotice() {
    const hasAgents = agents.childElementCount > 0;
    notice.hidden = !hasAgents && !work.childElementCount;
    const title = notice.querySelector(".bar strong");
    title.dataset.i18n = hasAgents ? "子代理任務已完成" : "工作已完成";
    title.textContent = tr(title.dataset.i18n);
    notice.querySelector(".completedWorkTitle").hidden =
      !hasAgents || !work.childElementCount;
  }
  function dismissCompletion(threadId) {
    for (const [batch, timer] of batches) {
      for (const row of batch.rows.keys()) {
        if (threadId && row.dataset.id !== threadId) continue;
        row.remove();
        batch.rows.delete(row);
      }
      if (batch.rows.size) continue;
      clearTimeout(timer);
      batches.delete(batch);
    }
    refreshCompletionNotice();
  }
  function renderCompletion(row, { threadId, source }) {
    const targetId = source?.parentId ?? threadId;
    row.replaceChildren();
    row.dataset.id = targetId;
    let agent;
    if (source) {
      row.dataset.agent = threadId;
      agent = document.createElement("small");
      agent.className = "completionAgent";
      const agentName =
        source.agent?.replace(/^\/root\//, "") || "#" + threadId.slice(-6);
      agent.textContent = tr("子代理 · {name}", { name: agentName });
      // A subagent's own thread is not a substitute for the owning session.
      if (!source.parentId) {
        row.append(agent);
        return;
      }
    }
    const thread = session.threads.get(targetId);
    const name =
      (thread && !thread.untitled && threadName(thread)) || source?.name;
    const label = document.createElement("span");
    const cwd = thread?.cwd || source?.cwd;
    const path = [
      cwd && projectName(projectKey(cwd)),
      name || (thread?.untitled ? tr("新對話") : "#" + targetId.slice(-6)),
    ]
      .filter(Boolean)
      .join(" / ");
    const [before, after] = tr("來自 {path}").split("{path}");
    const badge = document.createElement("span");
    badge.className = "completionPath";
    badge.textContent = path;
    label.append(before, badge, after);
    label.title = label.textContent;
    if (agent) {
      badge.append(agent);
      label.title += "\n" + agent.textContent;
    }
    const open = document.createElement("button");
    open.type = "button";
    open.dataset.action = "open";
    open.dataset.i18n = "前往";
    open.textContent = tr("前往");
    open.title = label.title;
    row.append(label, open);
  }
  // A thread lookup or spawn event may arrive after the first success snapshot.
  // Correct the existing row without replaying the sound or extending its timer.
  const offSources = session.subscribe(
    (state) => state.completionSources,
    (sources) => {
      if (!sources) return;
      const { epoch, completedTurns } = session.state;
      for (const batch of batches.keys()) {
        if (batch.epoch !== epoch) continue;
        for (const [row, turn] of batch.rows) {
          const source = sources[turn.threadId];
          if (
            !source ||
            completedTurns?.[turn.threadId] !== turn.turnId ||
            JSON.stringify(source) === JSON.stringify(turn.source)
          )
            continue;
          turn.source = source;
          renderCompletion(row, turn);
          if (row.parentNode !== agents) agents.append(row);
          refreshCompletionNotice();
          if (source.parentId)
            void viewed.unviewed([turn]).then((remaining) => {
              if (
                !remaining.length &&
                turn.source === source &&
                batch.rows.has(row)
              )
                dismissCompletion(source.parentId);
            });
        }
      }
    },
  );
  async function showCompletions({ epoch, turns: completed }) {
    const turns = await viewed.unviewed(completed);
    if (
      !turns.length ||
      signal.aborted ||
      session.disconnected ||
      epoch !== session.state.epoch
    )
      return;
    const batch = { epoch, rows: new Map() };
    for (const turn of turns) {
      const row = document.createElement("div");
      batch.rows.set(row, { ...turn });
      renderCompletion(row, turn);
      (turn.source ? agents : work).append(row);
    }
    batches.set(
      batch,
      setTimeout(() => {
        for (const row of batch.rows.keys()) row.remove();
        batches.delete(batch);
        refreshCompletionNotice();
      }, 7000),
    );
    refreshCompletionNotice();
    if (!$("#approvalDialog").open) {
      const byId = new Map();
      for (const [row, turn] of batch.rows)
        byId.set(JSON.stringify([epoch, turn.threadId, turn.turnId]), row);
      void soundOnce(
        [...byId.keys()],
        epoch,
        (id) =>
          batches.has(batch) &&
          batch.rows.has(byId.get(id)) &&
          !$("#approvalDialog").open,
        (id) => (batch.rows.get(byId.get(id)).source ? "subagent" : "main"),
      );
    }
  }
  const offCompleted = domainBus.on(
    domainEvents.turnsSucceeded,
    showCompletions,
  );
  // Hosts launched before the completion feed can only report a turn leaving
  // the active list. Check its persisted outcome before playing a success cue.
  const offLegacy = domainBus.on(
    domainEvents.turnCompleted,
    async ({ epoch, threadId, turnId }) => {
      if (session.state.completedTurns || !turnId || session.running(threadId))
        return;
      if (!(await session.read(threadId).catch(() => false))) return;
      const turn = session.historyCache
        .get(threadId)
        ?.turns.findLast((t) => t.id === turnId);
      if (turn?.status === "completed" && !turn.error)
        return showCompletions({ epoch, turns: [{ threadId, turnId }] });
    },
  );

  // One ten-minute clock for the whole group, shared by tabs and page reloads.
  // Keep only IDs and deadlines in browser storage, never session titles.
  const persistentKey = mockMode
    ? storageKey("MockPersistent")
    : storageKey("Persistent");
  const reminderInterval = 10 * 60 * 1000;
  let persistentChats = [],
    persistentNotification,
    nextCheck = 0,
    checking = false;
  function reminderTitle() {
    return tr("{n} 個對話正使用 Persistent Mode", {
      n: persistentChats.length,
    });
  }
  function reminderName(t) {
    const name = t.name || tr("新對話") + " · " + t.id.slice(-6);
    return projectName(projectKey(t.cwd)) + " / " + name;
  }
  function renderReminder() {
    const box = $("#persistentNotice");
    if (box.hidden) return;
    const quotaText = quota.quotaSnapshot?.windows
      ?.map(
        ({ minutes, remaining }, index) =>
          quota.quotaPeriod(minutes, index) +
          " " +
          Number(remaining.toFixed(1)) +
          "%",
      )
      .join(" · ");
    const html =
      '<div class="bar">' +
      icon("clock") +
      "<strong>" +
      reminderTitle() +
      "</strong>" +
      btn("dismissPersistent", tr("關閉本次提醒"), icon("x")) +
      "</div><p>" +
      tr("每 10 分鐘提醒一次，請留意剩餘額度。") +
      "</p>" +
      persistentChats
        .map(
          (t) =>
            '<div data-id="' +
            esc(t.id) +
            '">' +
            btn("open", reminderName(t), esc(reminderName(t)) + icon("right")) +
            "</div>",
        )
        .join("") +
      (quotaText
        ? "<small>" + tr("剩餘額度") + " · " + esc(quotaText) + "</small>"
        : "");
    if (box.innerHTML !== html) box.innerHTML = html;
  }
  function hideReminder() {
    $("#persistentNotice").hidden = true;
    persistentNotification?.close();
    persistentNotification = undefined;
  }
  function notifyPersistent() {
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      $("#persistentNotice").animate(
        [
          { opacity: 0.3, transform: "translateY(-10px)" },
          { opacity: 1, transform: "none" },
        ],
        270,
      );
    const played =
      soundEnabled() && soundContext?.state === "running" && chime();
    if (!notificationsEnabled() || (document.hasFocus() && !document.hidden))
      return;
    try {
      persistentNotification = new Notification(
        appName + " · " + reminderTitle(),
        {
          body: persistentChats.map(reminderName).join("\n"),
          tag: storageKey("-persistent"),
          silent: !soundEnabled() || !!played,
        },
      );
      persistentNotification.onclick = () => {
        if (!signal.aborted) window.focus();
      };
    } catch {
      // The in-page notice remains available if the browser blocks notifications.
    }
  }
  function updateReminderClock() {
    const now = Date.now();
    const ids = persistentChats.map((t) => t.id).sort();
    const previous = localStorage.getItem(persistentKey);
    if (!ids.length) {
      if (previous) localStorage.removeItem(persistentKey);
      hideReminder();
      return;
    }
    const clock = JSON.parse(previous || "null");
    const continuing = clock?.ids.some((id) => ids.includes(id));
    const due = continuing && now >= clock.next;
    // After sleeping, show one current summary and wait ten minutes for the next.
    const next = !continuing || due ? now + reminderInterval : clock.next;
    const visible = !!(due || (continuing && clock.visible));
    const saved = JSON.stringify({ ids, next, visible });
    if (saved !== previous) localStorage.setItem(persistentKey, saved);
    nextCheck = Math.min(nextCheck, next);
    if (!visible) return hideReminder();
    $("#persistentNotice").hidden = false;
    renderReminder();
    if (due) notifyPersistent();
  }
  function dismissReminder() {
    hideReminder();
    const clock = JSON.parse(localStorage.getItem(persistentKey) || "null");
    if (clock?.visible)
      localStorage.setItem(
        persistentKey,
        JSON.stringify({ ...clock, visible: false }),
      );
  }

  window.addEventListener(
    "storage",
    (event) => {
      if (event.key !== persistentKey) return;
      if (!event.newValue || !JSON.parse(event.newValue).visible)
        hideReminder();
      nextCheck = 0;
    },
    { signal },
  );

  async function checkPersistent(changedTurns) {
    if (signal.aborted || checking || (!changedTurns && Date.now() < nextCheck))
      return;
    checking = true;
    nextCheck = Date.now() + 30000;
    const epoch = session.state.epoch;
    const stale = () =>
      signal.aborted || session.disconnected || epoch !== session.state.epoch;
    try {
      let sessions;
      try {
        sessions = await api(
          "persistent",
          {},
          AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        );
      } catch (error) {
        // A still-running older local server can only report subscribed chats.
        if (error.message !== "未知操作" || !workspace.loaded) throw error;
        sessions = session.state.active
          .map((id) => session.get(id))
          .filter((t) => t.reasoningEffort === "persistent");
      }
      if (!Array.isArray(sessions) || stale()) return;
      await withLock(persistentKey, () => {
        if (stale()) return;
        persistentChats = sessions;
        updateReminderClock();
      });
    } catch {
      if (stale()) return;
      // Never send stale alerts or interrupt approval polling on a failed check.
      hideReminder();
      nextCheck = Date.now() + 5000;
    } finally {
      if (stale()) nextCheck = 0;
      checking = false;
    }
  }

  signal.addEventListener(
    "abort",
    () => {
      offAdded();
      offResolved();
      offCompleted();
      offSources();
      offLegacy();
      dismissCompletion();
      clearApprovalNotice();
      hideReminder();
      if (soundContext && soundContext.state !== "closed")
        void soundContext.close().catch(() => {});
    },
    { once: true },
  );

  return {
    soundEnabled,
    soundLabel,
    enableAudio,
    chime,
    notificationLabel,
    clearApprovalNotice,
    toggleNotifications,
    get persistentChats() {
      return persistentChats;
    },
    set nextCheck(value) {
      nextCheck = value;
    },
    renderReminder,
    hideReminder,
    dismissReminder,
    dismissCompletion,
    syncViewedSession: viewed.sync,
    checkPersistent,
  };
}
