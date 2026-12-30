import brand from "../shared/brand.json" with { type: "json" };
import { receiveUpload, downloadUpload, withAttachment } from "./uploads.js";
import { createUpdateCheck } from "./updates.js";
import { readPage } from "./history.js";
import { desktopSession } from "./desktop-session.js";
import { createCompletions } from "./completions.js";
import { openFrontend } from "./frontend-assets.js";
import progressPreview from "../shared/card-progress.cjs";
const desktop = desktopSession();
import http from "node:http";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { endpoint } from "./transport.js";
import { createPreferences } from "./preferences.js";
import { modePort } from "./config.js";
import { listenWorkspace, workspaceInstance } from "./workspace-port.js";
import { standaloneCli } from "./environment.js";
import { connect } from "./bridge.js";
import { leadingSkillName, nativeSkills } from "./native-skills.js";
import { chooseProjectFolder } from "./project-folder.js";
import { openHtml, openPresentation, readText } from "./local-html.js";
import { localImage, agentImage } from "./local-image.js";
import { prepareVideo, streamVideo } from "./local-video.js";
const mockMode = process.argv.includes("--mock");
const checkUpdates = mockMode || process.env.NODE_TEST_CONTEXT
  ? () => ({ status: "unavailable" })
  : createUpdateCheck();
const research = mockMode && process.argv.includes("--research");
// Explicit ports stay exact, including --port=0 for isolated tests.
const pinned = process.argv.slice(2).find((arg) => arg.startsWith("--port="));
const port = pinned
  ? Number(pinned.slice(7))
  : modePort({ mock: mockMode, research });
if (pinned && (!/^--port=\d{1,5}$/.test(pinned) || port > 65535))
  throw Error("Invalid --port argument.");
const preferences = createPreferences({ mock: mockMode, research });
// The mock process never dispatches an operation to the desktop bridge.
const dispatch = mockMode
  ? (await import("./mock/backend.js")).createMock({ research })
  : action;
let host = "127.0.0.1:" + port;
// thread/read does not replay turn/plan/updated. Keep only recent titles,
// never the commands, output or image data, for the live-to-history handoff.
const commandPlans = new Map();
const completions = createCompletions(
  async (threadId) =>
    (await call("thread/read", { threadId, includeTurns: false })).thread,
);
const planKey = (threadId, turnId) => JSON.stringify([threadId, turnId]);
const live = new Map(),
  planModes = new Map(),
  requests = new Map(),
  busy = new Set(),
  owned = new Set(),
  disabledPlugins = new Map(),
  latest = new Map(),
  previewLabels = new Map();
// Only expose the model picker values, never the mode's developer instructions.
function rememberMode(id, collaboration) {
  if (collaboration?.mode === "plan") {
    planModes.set(id, {
      model: collaboration.settings?.model,
      effort: collaboration.settings?.reasoning_effort,
    });
  } else if (collaboration?.mode === "default") planModes.delete(id);
}
const policy = {
  approvalPolicy: "on-request",
  approvalsReviewer: "user",
  sandbox: "workspace-write",
};
let bridge,
  shared = false,
  epoch = randomUUID(),
  connecting;
let quotaRead;
async function readQuota(force) {
  const now = Date.now();
  if (!quotaRead || now - quotaRead.start >= (force ? 5000 : 55000)) {
    const read = { start: now };
    quotaRead = read;
    read.result = call("account/rateLimits/read", {
      excludeResetCreditDetails: true,
    })
      .then((data) => {
        const limits = data.rateLimitsByLimitId?.codex ?? data.rateLimits;
        const windows = [limits?.primary, limits?.secondary]
          .filter((w) => Number.isFinite(w?.usedPercent))
          .map(({ usedPercent, windowDurationMins, resetsAt }) => ({
            remaining: Math.max(0, Math.min(100, 100 - usedPercent)),
            minutes: windowDurationMins,
            resetsAt,
          }));
        const credits = limits?.credits;
        return {
          windows,
          balance:
            credits?.hasCredits && !credits.unlimited ? credits.balance : null,
          checkedAt: Date.now(),
        };
      })
      .catch((err) => {
        if (quotaRead === read) quotaRead = undefined;
        throw err;
      });
  }
  return quotaRead.result;
}
const revisions = new Map(),
  attaching = new Map(),
  syncErrors = new Map();
function changed(id) {
  revisions.set(id, (revisions.get(id) || 0) + 1);
}
// One stream per workspace. Send public progress snapshots only, so a reconnect
// or a slow reader never needs to reconstruct individual token deltas.
const progressClients = new Map();
const pendingProgress = new Set();
function sendProgress(res, threadId, turn) {
  const last = turn.items.findLast(
    (i) => i.type === "agentMessage" && i.text?.trim(),
  );
  const text =
    last && (!last.phase || last.phase === "commentary") ? last.text : "";
  const data = JSON.stringify({
    threadId,
    turnId: turn.id,
    text,
    card: progressPreview.cardProgress(turn),
  });
  res.write("data: " + data + "\n\n");
}
function queueProgress(threadId) {
  if (!progressClients.size || pendingProgress.has(threadId)) return;
  pendingProgress.add(threadId);
  setTimeout(() => {
    pendingProgress.delete(threadId);
    const turn = live.get(threadId);
    if (turn)
      for (const [res, backlog] of progressClients) {
        if (res.writableNeedDrain) backlog.add(threadId);
        else sendProgress(res, threadId, turn);
      }
  }, 65).unref();
}
function openProgress(res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "X-Accel-Buffering": "no",
  });
  res.write(": connected\n\n");
  const backlog = new Set();
  progressClients.set(res, backlog);
  res.on("drain", () => {
    for (const id of backlog) {
      backlog.delete(id);
      if (live.has(id)) sendProgress(res, id, live.get(id));
      if (res.writableNeedDrain) break;
    }
  });
  res.on("close", () => progressClients.delete(res));
  for (const [id, turn] of live) sendProgress(res, id, turn);
}
// Async questions arrive as structured message items, without an RPC request ID.
// Their replies go to the originating turn only. Never infer a question from prose.
const replyTag = "send_user_message_question_reply";
const replyClients = new WeakMap();
function captureQuestion(threadId, turnId, item) {
  if (item.type === "userMessage") {
    // A desktop answer may be split into several text parts. Older servers
    // also echo messages without a clientId, so match the question IDs too.
    const parts = (item.content || [])
      .filter((part) => part.type === "text")
      .map((part) => part.text);
    const answered = new Set();
    function collectAnswers(text) {
      const match = text
        .trim()
        .match(
          /^<send_user_message_question_reply>([\s\S]+)<\/send_user_message_question_reply>$/,
        );
      if (!match) return;
      try {
        const replies = JSON.parse(match[1]);
        for (const row of Array.isArray(replies) ? replies : [replies])
          if (
            typeof row?.answer === "string" &&
            typeof row.questionItemId === "string"
          )
            answered.add(row.questionItemId);
      } catch {
        // Ordinary text can contain the same tags.
      }
    }
    parts.forEach(collectAnswers);
    if (!answered.size && parts.length > 1) collectAnswers(parts.join(""));
    for (const [key, q] of requests) {
      if (
        q.method !== "asyncQuestion" ||
        q.p.threadId !== threadId ||
        q.p.turnId !== turnId
      )
        continue;
      if (item.clientId && replyClients.get(q) === item.clientId) {
        requests.delete(key);
        continue;
      }
      const remaining = q.p.questions.filter((x) => !answered.has(x.id));
      if (!remaining.length) requests.delete(key);
      else if (remaining.length !== q.p.questions.length) {
        q.p.questions = remaining;
        q.id = randomUUID();
      }
    }
    return;
  }
  if (
    item.type !== "agentMessage" ||
    !item.id ||
    !Array.isArray(item.questions) ||
    !item.questions.length ||
    !item.questions.every((x) => typeof x?.title === "string" && x.title.trim())
  )
    return;
  for (const q of requests.values())
    if (q.p.threadId === threadId && q.p.itemId === item.id && q.p.questions)
      return;
  const questions = item.questions.map(({ title, options }, index) => ({
    id: JSON.stringify(["request_user_input_async", item.id, index]),
    question: title,
    isOther: true,
    options: options?.map((label) => ({ label })),
  }));
  requests.set(Symbol(), {
    id: randomUUID(),
    method: "asyncQuestion",
    p: { threadId, turnId, itemId: item.id, isBlocking: false, questions },
  });
}

async function answerQuestion(q, a) {
  const { threadId, turnId, questions, isBlocking } = q.p;
  if (a.decision === "skipQuestion" && isBlocking === false) {
    // A nonblocking RPC can be resolved without selecting an option.
    q.reply?.({ answers: {} });
    return;
  }
  if (a.decision !== "answer") throw Error("無效選項");
  const answers = Object.create(null);
  for (const x of questions) {
    const value = a.answers?.[x.id];
    if (typeof value !== "string" || !value.trim())
      throw Error("請回答所有問題");
    if (
      x.options?.length &&
      x.isOther === false &&
      !x.options.some((o) => o.label === value)
    )
      throw Error("無效選項");
    answers[x.id] = { answers: [value] };
  }
  if (q.reply) return q.reply({ answers });
  if (live.get(threadId)?.id !== turnId) throw Error("請求已結束");
  // Match the desktop's answered-question envelope. Keep model-supplied
  // mentions and skill references inert in user input.
  const replies = questions.map((x) => ({
    answer: a.answers[x.id],
    question: x.question.replace(/[\n\r]/g, " "),
    questionItemId: x.id,
  }));
  const body = JSON.stringify(replies)
    .replaceAll("$", "\\u0024")
    .replaceAll("@", "\\u0040")
    .replaceAll("<", "\\u003c");
  const text = "<" + replyTag + ">\n" + body + "\n</" + replyTag + ">";
  const clientUserMessageId = randomUUID();
  replyClients.set(q, clientUserMessageId);
  await call("turn/steer", {
    threadId,
    expectedTurnId: turnId,
    // Correlate the accepted steer with the userMessage on every client.
    clientUserMessageId,
    input: [{ type: "text", text, text_elements: [] }],
  });
}

let skillsVersion = 0;
function event({ id, method, params: p }, write) {
  if (method === "skills/changed") skillsVersion++;
  if (method === "account/updated" || method === "account/login/completed")
    quotaRead = undefined;
  if (!p) return;
  const tid = p.threadId;
  if (method === "thread/settings/updated")
    rememberMode(tid, p.threadSettings?.collaborationMode);
  if (
    method === "thread/settings/updated" &&
    p.threadSettings?.disabledPluginIds
  )
    disabledPlugins.set(tid, p.threadSettings.disabledPluginIds);
  if (id != null) {
    const approval = [
      "item/commandExecution/requestApproval",
      "item/fileChange/requestApproval",
    ].includes(method);
    if (
      approval ||
      method === "item/tool/requestUserInput" ||
      method === "item/permissions/requestApproval"
    ) {
      if (method === "item/tool/requestUserInput") {
        // Older clients expose only a timer. An explicit blocking flag wins.
        if (p.isBlocking == null) p.isBlocking = p.autoResolutionMs == null;
        for (const [key, q] of requests)
          if (
            q.method === "asyncQuestion" &&
            q.p.threadId === tid &&
            q.p.itemId === p.itemId
          )
            requests.delete(key);
      }
      const choices = p.permissions
        ? ["accept", "decline"]
        : (p.availableDecisions ?? [
            "accept",
            "acceptForSession",
            "decline",
            "cancel",
          ]);
      const decisions = choices.filter(
        (d) =>
          typeof d === "string" &&
          (p.kind !== "humanCommand" || d !== "acceptForSession"),
      );
      requests.set(id, {
        id: randomUUID(),
        decisions,
        method,
        p,
        reply: (result) => write({ id, result }),
      });
    } else {
      const message = "網頁未支援此請求：" + method;
      latest.set(tid, message);
      previewLabels.set(tid, { type: "unsupported", method });
      // Desktop handles other client-specific tools and elicitation prompts.
      if (!shared) write({ id, error: { code: -32601, message } });
    }
    return;
  }
  if (method === "serverRequest/resolved") {
    const q = requests.get(p.requestId);
    if (q && (!tid || tid === q.p.threadId)) requests.delete(p.requestId);
  }
  // The parent may not be subscribed to ManyStride's live progress stream.
  if (method === "thread/started") completions.observeThread(p.thread);
  if (method === "item/started" || method === "item/completed")
    completions.observeItem(tid, p.item);
  if (method === "turn/started" || method === "turn/completed")
    for (const item of p.turn.items ?? []) completions.observeItem(tid, item);
  if (method === "thread/closed") {
    planModes.delete(tid);
    owned.delete(tid);
    disabledPlugins.delete(tid);
    live.delete(tid);
    changed(tid);
    for (const [k, q] of requests) if (q.p.threadId === tid) requests.delete(k);
  }
  if (method === "turn/started") {
    changed(tid);
    live.set(tid, {
      id: p.turn.id,
      items: p.turn.items || [],
      effort: p.turn.effort ?? p.turn.reasoningEffort,
    });
    queueProgress(tid);
    latest.delete(tid);
    previewLabels.delete(tid);
  }
  const t = live.get(tid);
  if (!t || (p.turnId && p.turnId !== t.id)) return;
  if (method === "turn/completed" && p.turn.id === t.id) {
    completions.record(tid, p.turn);
    const titles = new Map();
    for (const item of t.items)
      if (item.type === "commandExecution" && item.id && item.planStep)
        titles.set(item.id, item.planStep);
    if (titles.size) {
      commandPlans.set(planKey(tid, t.id), titles);
      if (commandPlans.size > 64)
        commandPlans.delete(commandPlans.keys().next().value);
    }
    changed(tid);
    live.delete(tid);
    for (const [key, q] of requests)
      if (q.p.threadId === tid) requests.delete(key);
    const isReply = (i) =>
      i.text?.trim() &&
      (i.type === "plan" ||
        (i.type === "agentMessage" &&
          (!i.phase || ["final_answer", "partial_answer"].includes(i.phase))));
    const last = p.turn.items?.findLast(isReply) || t.items.findLast(isReply);
    // Distinguish UI placeholders from identical text written by an agent.
    const stopped = p.turn.status === "interrupted";
    const text =
      p.turn.error?.message || (!stopped && last?.text?.slice(0, 300));
    if (text) previewLabels.delete(tid);
    else previewLabels.set(tid, { type: stopped ? "stopped" : "completed" });
    latest.set(tid, text || (stopped ? "已停止" : "已完成"));
    return;
  }
  if (method === "turn/plan/updated" && Array.isArray(p.plan)) {
    t.planSteps = p.plan;
    queueProgress(tid);
    return;
  }
  if (method === "item/started" || method === "item/completed") {
    if (method === "item/completed") captureQuestion(tid, t.id, p.item);
    const k = t.items.findIndex((i) => i.id === p.item.id);
    if (p.item.type === "commandExecution") {
      // A plan can advance while a command is still running.
      const planStep =
        k < 0
          ? t.planSteps?.find((s) => s.status === "inProgress")?.step
          : t.items[k].planStep;
      const command = planStep ? { ...p.item, planStep } : p.item;
      if (k < 0) t.items.push(command);
      else t.items[k] = command;
    } else if (k < 0) t.items.push(p.item);
    else {
      const previous = t.items[k];
      // Some clients omit the text or phase on the final notification.
      t.items[k] =
        p.item.type === "agentMessage" || p.item.type === "plan"
          ? {
              ...p.item,
              phase: p.item.phase ?? previous.phase,
              text: p.item.text || previous.text,
            }
          : p.item;
    }
    queueProgress(tid);
  }
  let item = t.items.find((i) => i.id === p.itemId);
  if (
    p.itemId &&
    ["item/agentMessage/delta", "item/plan/delta"].includes(method)
  ) {
    // A newly subscribed conversation can receive deltas before item/started.
    if (!item) {
      item = {
        type: method === "item/plan/delta" ? "plan" : "agentMessage",
        id: p.itemId,
        text: "",
      };
      t.items.push(item);
    }
    item.text = (item.text || "") + p.delta;
    queueProgress(tid);
  }
  if (item && method === "item/commandExecution/outputDelta")
    item.aggregatedOutput = ((item.aggregatedOutput || "") + p.delta).slice(
      -30000,
    );
}
function reset() {
  for (const res of progressClients.keys()) res.end();
  progressClients.clear();
  quotaRead = undefined;
  epoch = randomUUID();
  for (const map of [
    owned,
    planModes,
    disabledPlugins,
    commandPlans,
    completions,
    live,
    latest,
    previewLabels,
    requests,
    revisions,
    attaching,
    syncErrors,
  ])
    map.clear();
}
async function ensureBridge() {
  if (connecting) return connecting;
  const upgrade =
    !shared &&
    fs.existsSync(endpoint) &&
    !busy.size &&
    !requests.size &&
    !live.size;
  if (bridge?.online() && !upgrade) return;
  connecting = (async () => {
    const useSocket = shared || upgrade || process.argv.includes("--shared");
    if (useSocket && !fs.existsSync(endpoint))
      throw Error(`請用 ${brand.name}-macOS.command 重新開啟桌面共用服務`);
    const next = connect(
      (...args) => {
        if (next === bridge) event(...args);
      },
      {
        socket: useSocket ? endpoint : null,
        command: useSocket ? undefined : standaloneCli(),
        onClose: () => {
          if (next === bridge) reset();
        },
      },
    );
    try {
      await next.ready;
    } catch (e) {
      next.close();
      throw e;
    }
    const prev = bridge;
    reset();
    bridge = next;
    shared = useSocket;
    if (shared) desktop.cancel();
    prev?.close();
  })();
  try {
    await connecting;
  } finally {
    connecting = null;
  }
}
const call = (...args) => bridge.call(...args);
const skills = nativeSkills(call);
async function attach(id, existing = false) {
  if (owned.has(id)) return;
  if (attaching.has(id)) return attaching.get(id);
  const session = epoch;
  const work = (async () => {
    // Resuming a loaded Desktop thread subscribes without changing its policy.
    const { thread, disabledPluginIds, collaborationMode, initialTurnsPage } =
      await call("thread/resume", {
        threadId: id,
        excludeTurns: true,
        initialTurnsPage: {
          limit: 1,
          sortDirection: "desc",
          itemsView: "full",
        },
        ...(existing ? {} : policy),
      });
    if (session !== epoch) throw Error("共用服務已重新連線");
    rememberMode(id, collaborationMode);
    completions.observeThread(thread);
    if (disabledPluginIds) disabledPlugins.set(id, disabledPluginIds);
    // Some intermediate versions implement excludeTurns but don't return an
    // initial page. Resolve just the active turn before allowing a new send.
    let turns = initialTurnsPage?.data ?? thread.turns;
    if (!turns.length && thread.status?.type === "active" && !live.has(id)) {
      turns = (await readPage(bridge, id)).turns;
      if (session !== epoch) throw Error("共用服務已重新連線");
    }
    const turn = turns.findLast((t) => t.status === "inProgress");
    for (const item of turn?.items ?? []) completions.observeItem(id, item);
    if (turn && thread.status.type === "active" && !live.has(id)) {
      live.set(id, turn);
      queueProgress(id);
    }
    owned.add(id);
    syncErrors.delete(id);
    changed(id);
  })();
  attaching.set(id, work);
  try {
    await work;
  } finally {
    if (session === epoch) attaching.delete(id);
  }
}
async function watch(ids) {
  const wanted = [...new Set(ids)].filter(
    (id) => typeof id === "string" && !owned.has(id),
  );
  if (!shared || !wanted.length) return;
  const { data } = await call("thread/loaded/list", {});
  await Promise.all(
    wanted
      .filter((id) => data.includes(id))
      .map(async (id) => {
        try {
          await attach(id, true);
        } catch (e) {
          syncErrors.set(id, e.message);
        }
      }),
  );
}

function summary({
  id,
  name,
  preview,
  cwd,
  updatedAt,
  model,
  reasoningEffort,
}) {
  return {
    id,
    name: name || preview?.slice(0, 100) || "新對話",
    ...(!name && !preview && { untitled: true }),
    cwd,
    updatedAt,
    model,
    reasoningEffort,
  };
}
// Include loaded desktop chats outside the workspace. Listing metadata doesn't
// subscribe to their events, load their history or change their permissions.
async function persistentSessions() {
  const session = epoch;
  const ids = new Set(live.keys());
  let cursor;
  do {
    const page = await call("thread/loaded/list", { cursor });
    for (const id of page.data) ids.add(id);
    cursor = page.nextCursor;
  } while (cursor);
  const sessions = [];
  const loaded = [...ids];
  for (let i = 0; i < loaded.length; i += 100) {
    const includedThreadIds = loaded.slice(i, i + 100);
    do {
      const page = await call("thread/list", {
        includedThreadIds,
        currentAccountOnly: true,
        modelProviders: [],
        sourceKinds: ["cli", "vscode", "appServer", "exec"],
        limit: 100,
        cursor,
      });
      for (const thread of page.data) {
        if (!includedThreadIds.includes(thread.id)) continue;
        const turn = live.get(thread.id);
        const active = thread.status ? thread.status.type === "active" : !!turn;
        // A known turn override takes precedence over the thread default.
        const effort =
          turn?.effort ?? turn?.reasoningEffort ?? thread.reasoningEffort;
        if (active && effort === "persistent") {
          const { id, name, cwd } = thread;
          sessions.push({ id, name, cwd });
        }
      }
      cursor = page.nextCursor;
    } while (cursor);
  }
  if (session !== epoch) throw Error("共用服務已重新連線");
  return sessions;
}
// Generation results can contain megabytes of base64. Send only a reference
// on the polling path and resolve the bytes once when the image is in view.
function displayTurn(turn, threadId) {
  const titles = commandPlans.get(planKey(threadId, turn.id));
  return {
    ...turn,
    items: turn.items.map((item) => {
      if (item.type === "commandExecution" && titles?.has(item.id))
        return { ...item, planStep: titles.get(item.id) };
      if (item.type !== "imageGeneration" || !item.result) return item;
      const { result, ...ref } = item;
      return { ...ref, hasImage: true };
    }),
  };
}
async function action(a, upload, inputFile) {
  if (a.op === "updates") return checkUpdates();
  if (a.op === "chooseFolder" && process.platform === "darwin")
    return { cwd: await chooseProjectFolder(a.cwd) };
  if (a.op === "cancelSwitch") {
    desktop.cancel();
    return desktop.status();
  }
  await ensureBridge();
  if (a.epoch && a.epoch !== epoch) throw Error("連線已更新，請確認後再送出");
  const threadId = a.id;
  switch (a.op) {
    case "automaticSkills": {
      const thread = threadId
        ? (await call("thread/read", { threadId, includeTurns: false })).thread
        : { cwd: fs.realpathSync(a.cwd) };
      return skills.automatic(
        thread.cwd,
        disabledPlugins.get(threadId) ?? thread.disabledPluginIds ?? [],
        a.skillId,
      );
    }
    case "skills":
      return {
        skillsVersion,
        ...(await skills.list([process.cwd(), ...(a.cwds || [])])),
      };
    case "skillHistory":
    case "skillDocument":
    case "saveSkillDocument":
    case "archiveSkill":
    case "publishSkill": {
      const result =
        a.op === "publishSkill"
          ? skills.create(
              a.skill,
              (
                await skills.list([
                  process.cwd(),
                  ...(Array.isArray(a.skill.allowedProjects)
                    ? a.skill.allowedProjects
                    : []),
                ])
              ).skills,
            )
          : await skills.manage(a);
      if (["saveSkillDocument", "publishSkill", "archiveSkill"].includes(a.op))
        skillsVersion++;
      return result;
    }
    case "switchDesktop": {
      if (shared) return desktop.status();
      return desktop.begin(
        async () => {
          if (!fs.existsSync(endpoint)) return false;
          try {
            await ensureBridge();
            return shared && bridge.online();
          } catch {
            return false;
          }
        },
        () => !busy.size && !requests.size && !live.size,
      );
    }
    case "list": {
      const { data, nextCursor } = await call("thread/list", {
        currentAccountOnly: true,
        limit: 80,
        sortKey: "updated_at",
        cursor: a.cursor || null,
        modelProviders: [],
        sourceKinds: ["cli", "vscode", "appServer", "exec"],
      });
      data.forEach(completions.observeThread);
      return { data: data.map(summary), nextCursor };
    }
    case "models":
      return (await call("model/list", {})).data;
    case "quota":
      return readQuota(a.refresh === true);
    case "persistent":
      return persistentSessions();
    case "state":
      if (Array.isArray(a.watch)) await watch(a.watch);
      return {
        shared,
        desktop: desktop.status(),
        epoch,
        progressStream: true,
        cardProgressStream: true,
        planModes: Object.fromEntries(planModes),
        nativeSkills: true,
        semanticSkillNames: true,
        skillScopes: true,
        skillProjectScopes: true,
        skillProjectAuto: true,
        nativeProjectSkillLinks: true,
        skillDescriptionContext: true,
        managedSkillEditing: true,
        folderPicker: process.platform === "darwin",
        skillsVersion,
        revisions: Object.fromEntries(revisions),
        ...completions.snapshot(),
        syncErrors: Object.fromEntries(syncErrors),
        turns: Object.fromEntries([...live].map(([id, t]) => [id, t.id])),
        active: [...live.keys()],
        activity: Object.fromEntries(
          [...live].map(([id, turn]) => {
            const item = turn.items.at(-1);
            return [
              id,
              item
                ? {
                    type: item.type,
                    status: item.status,
                    phase: item.phase,
                    hasText: Boolean(item.text),
                  }
                : null,
            ];
          }),
        ),
        owned: [...owned],
        requests: [...requests.values()],
        latest: Object.fromEntries(latest),
        previewLabels: Object.fromEntries(previewLabels),
        cwd: process.cwd(),
      };
    case "attachment":
    case "agentImage":
    case "video":
    case "readText":
    case "openPresentation":
    case "openHtml": {
      const { thread } = await call("thread/read", {
        threadId,
        includeTurns: true,
      });
      // Newly emitted references often precede their persisted thread/read entry.
      const current = live.get(threadId);
      const source = current
        ? { ...thread, turns: [...thread.turns, current] }
        : thread;
      if (a.op === "video") return prepareVideo(source, a.href);
      if (a.op === "agentImage") return agentImage(source, a);
      if (a.op === "attachment") return localImage(source, a.itemId, a.index);
      if (a.op === "readText") return readText(source, a.href);
      if (a.op === "openPresentation") await openPresentation(source, a.href);
      else await openHtml(source, a.href);
      return {};
    }
    case "read": {
      if (a.paged) {
        const { thread, turns, nextCursor } = await readPage(
          bridge,
          threadId,
          a.cursor,
        );
        if (thread) completions.observeThread(thread);
        return {
          ...(thread && { ...summary(thread), status: thread.status }),
          turns: turns.map((turn) => displayTurn(turn, threadId)),
          nextCursor,
        };
      }
      const { thread } = await call("thread/read", {
        threadId,
        includeTurns: true,
      });
      completions.observeThread(thread);
      return {
        ...summary(thread),
        turns: thread.turns.map((turn) => displayTurn(turn, threadId)),
        status: thread.status,
      };
    }
    case "live":
      return live.has(threadId)
        ? displayTurn(live.get(threadId), threadId)
        : null;
    case "answer": {
      const q = [...requests.values()].find((q) => q.id === a.key);
      if (!q) throw Error("請求已結束");
      if (
        q.method === "item/tool/requestUserInput" ||
        q.method === "asyncQuestion"
      ) {
        if (q.sending || q.syncing) throw Error("正在送出");
        q.sending = true;
        try {
          await answerQuestion(q, a);
          // A successful write only queues the response. Keep the request
          // locked until the shared server echoes the answer or resolves the RPC.
          // Either notification may already have arrived during the await.
          if (a.decision === "answer") {
            q.syncing = true;
            return {};
          }
        } catch (error) {
          replyClients.delete(q);
          throw error;
        } finally {
          delete q.sending;
        }
      } else {
        if (
          !["accept", "decline", "cancel", "acceptForSession"].includes(
            a.decision,
          )
        )
          throw Error("無效選項");
        if (!q.decisions.includes(a.decision))
          throw Error("此請求不支援該決定");
        if (q.method === "item/permissions/requestApproval") {
          q.reply({
            permissions: a.decision === "accept" ? q.p.permissions : {},
            scope: "turn",
          });
        } else q.reply({ decision: a.decision });
      }
      for (const [k, r] of requests) if (r === q) requests.delete(k);
      return {};
    }
    case "stop": {
      const turnId = live.get(threadId)?.id;
      if (!turnId || (a.turnId && turnId !== a.turnId))
        throw Error("此回合已結束");
      return call("turn/interrupt", { threadId, turnId });
    }
    case "send": {
      if (!shared && ["waiting", "starting"].includes(desktop.status().phase))
        throw Error("正在切換共用模式，請稍候或取消切換。");
      if (busy.has(threadId)) throw Error("正在送出");
      busy.add(threadId);
      try {
        const prompt = a.text?.trim() || "";
        const text = withAttachment(upload, prompt, inputFile);
        const input = text ? [{ type: "text", text, text_elements: [] }] : [];
        if (!text && !a.image) throw Error("請輸入訊息或附加檔案");
        if (a.image) {
          if (
            !/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(
              a.image,
            )
          )
            throw Error("圖片格式錯誤");
          input.push({ type: "image", url: a.image });
        }
        const current = live.get(threadId);
        if (a.steer) {
          if (!current || (a.turnId && current.id !== a.turnId))
            throw Error("回合已結束，請重新送出");
          await call("turn/steer", {
            threadId,
            input,
            expectedTurnId: current.id,
          });
          return { id: threadId };
        }
        if (current) throw Error("對話已執行中");
        let id = threadId;
        const session = epoch;
        const cwd = id ? null : fs.realpathSync(a.cwd);
        const mode = a.collaborationMode;
        if (mode != null) {
          if (!["plan", "default"].includes(mode) || !a.model)
            throw Error("請先選擇模型與有效的模式。");
          // Check before creating a new thread. Never retry a plan as an ordinary turn.
          if (mode === "plan" && !planModes.has(id)) {
            const presets = await call("collaborationMode/list", {});
            if (!presets.data?.some((preset) => preset.mode === "plan"))
              throw Error("目前的 Codex 服務不支援規劃模式。");
            if (epoch !== session || live.has(id))
              throw Error("對話已更新，請確認後再送出");
          }
        }
        const requestedName = leadingSkillName(prompt);
        if (a.skills?.length || requestedName) {
          const thread = id
            ? (await call("thread/read", { threadId: id, includeTurns: false }))
                .thread
            : { cwd };
          if (
            a.skillProject &&
            a.skillProject !== (thread.cwd.replace(/\/+$/, "") || "/")
          )
            throw Error(
              "指定的 Skill 在此專案無法使用。請重新同步或解除指派。",
            );
          const items = await skills.inputs(
            thread.cwd,
            a.skills ?? [],
            id,
            requestedName,
          );
          const mentions = items
            .filter((s) => s.name !== requestedName)
            .map((s) => "$" + s.name)
            .join(" ");
          if (mentions) {
            if (text)
              input[0].text = withAttachment(
                upload,
                mentions + "\n" + prompt,
                inputFile,
              );
            else
              input.unshift({
                type: "text",
                text: mentions,
                text_elements: [],
              });
          }
          input.push(...items);
          if (epoch !== session || live.has(id))
            throw Error("對話已更新，請確認後再送出");
        }
        let additionalContext;
        if (!id) {
          if (!fs.statSync(cwd).isDirectory()) throw Error("請輸入資料夾");
          const result = await call("thread/start", { cwd, ...policy });
          completions.observeThread(result.thread);
          id = result.thread.id;
          if (result.disabledPluginIds)
            disabledPlugins.set(id, result.disabledPluginIds);
          if (
            a.skills?.length &&
            result.thread.cwd &&
            result.thread.cwd !== cwd
          )
            throw Error(
              "指定的 Skill 在此專案無法使用。請重新同步或解除指派。",
            );
          // Supply optional metadata only on the first turn of a fresh thread.
          // Never replace another client's context on a resumed conversation.
          if (a.skillDescriptionIds?.length && result.thread.cwd === cwd) {
            additionalContext = await skills
              .descriptionContext(
                result.thread,
                a.skillDescriptionIds,
                result.disabledPluginIds ?? [],
                input,
              )
              .catch(() => undefined);
            if (epoch !== session || live.has(id))
              throw Error("對話已更新，請確認後再送出");
          }
        } else if (!owned.has(id)) {
          await watch([id]);
          if (syncErrors.has(id)) throw Error(syncErrors.get(id));
          if (!owned.has(id)) await attach(id);
          if (live.has(id)) throw Error("已同步執行中的回合，請確認後追加指令");
        }
        owned.add(id);
        const collaborationMode = mode && {
          mode,
          settings: {
            model: a.model,
            reasoning_effort: a.effort || null,
            developer_instructions: null,
          },
        };
        const { turn } = await call("turn/start", {
          threadId: id,
          input,
          ...(additionalContext && { additionalContext }),
          ...(collaborationMode && { collaborationMode }),
          ...(a.model ? { model: a.model } : {}),
          ...(a.effort ? { effort: a.effort } : {}),
        });
        if (epoch === session) rememberMode(id, collaborationMode);
        const currentTurn = live.get(id);
        if (currentTurn?.id === turn.id && a.effort)
          currentTurn.effort ??= a.effort;
        return { id, turn: turn.id };
      } finally {
        busy.delete(threadId);
      }
    }
    default:
      throw Error("未知操作");
  }
}
const frontend = await openFrontend();
const server = http.createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src-attr 'unsafe-inline'; img-src data:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  );
  try {
    if (req.headers.host !== host) {
      res.writeHead(403);
      return res.end();
    }
    if (req.method === "GET" && req.url === "/") {
      res.setHeader(
        "X-ManyStride-Mode",
        research ? "research" : mockMode ? "mock" : "workspace",
      );
      if (!mockMode) res.setHeader("X-ManyStride-Instance", workspaceInstance);
    }
    if (
      !mockMode &&
      req.method === "GET" &&
      req.url === "/progress" &&
      req.headers["sec-fetch-site"] === "same-origin" &&
      (!req.headers.origin || req.headers.origin === "http://" + host)
    )
      return openProgress(res);
    if (
      !mockMode &&
      ["GET", "HEAD"].includes(req.method) &&
      req.url.startsWith("/video/")
    )
      return await streamVideo(req, res);
    if (
      !mockMode &&
      ["GET", "HEAD"].includes(req.method) &&
      req.url.startsWith("/attachments/") &&
      req.headers["sec-fetch-site"] === "same-origin"
    )
      return await downloadUpload(req, res);
    if (
      !mockMode &&
      req.method === "POST" &&
      ["/api/send-file", "/api/send-input"].includes(req.url) &&
      req.headers.origin === "http://" + host &&
      req.headers["content-type"] === "application/octet-stream"
    ) {
      const result = await receiveUpload(req, action);
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify(result));
    }
    const asset = req.method === "GET" && frontend(req.url, mockMode);
    if (asset) {
      res.setHeader("Content-Type", asset.contentType);
      if (req.url !== "/")
        res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
      return res.end(asset.body);
    }
    if (
      req.method !== "POST" ||
      req.headers.origin !== "http://" + host ||
      req.headers["content-type"] !== "application/json" ||
      req.url !== "/api"
    ) {
      res.writeHead(403);
      return res.end();
    }
    let s = "";
    req.setEncoding("utf8");
    for await (const chunk of req) {
      s += chunk;
      if (s.length > 9000000) throw Error("內容過長");
    }
    const payload = JSON.parse(s);
    if (Boolean(payload.mock) !== mockMode)
      throw Error("模式已改變，請重新整理網頁。");
    // Settings are local to the server mode, even when Codex is offline.
    let data;
    if (
      payload.op === "preferences/read" ||
      payload.op === "preferences/update"
    ) {
      try {
        data =
          payload.op === "preferences/read"
            ? await preferences.read()
            : await preferences.update(payload.changes, payload.revision);
      } catch {
        throw Error("無法讀寫本機設定，請檢查設定檔與資料夾權限。");
      }
    } else {
      data = await dispatch(payload);
      if (payload.op === "state")
        data.preferencesRevision = preferences.revision();
    }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(data ?? null));
  } catch (e) {
    res.writeHead(400);
    res.end(
      e.message.includes("already has an active writer")
        ? `其他 Codex 服務持有這個對話。請先結束舊服務的任務，退出桌面 App 後雙擊 ${brand.name}-macOS.command 開啟共用模式。`
        : e.message,
    );
  }
});
function ready(actual, reused = false) {
  host = "127.0.0.1:" + actual;
  console.log("http://" + host);
  if (!mockMode && process.connected)
    process.send({ type: "workspace", port: actual, reused });
}
if (mockMode || pinned) {
  server.listen(port, "127.0.0.1", () => ready(server.address().port));
} else {
  const result = await listenWorkspace(server);
  // Reusing an existing process cannot impose a stricter connection policy on it.
  if (result.reused && process.argv.includes("--shared"))
    throw Error("工作區已啟動。請等任務完成並停止原服務後，再以 --shared 啟動。");
  ready(result.port, result.reused);
  if (result.reused && process.connected) process.disconnect();
}
process.on("exit", () => bridge?.close());
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => process.exit());
