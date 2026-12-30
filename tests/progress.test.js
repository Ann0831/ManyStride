import { writeTestVideo } from "./video-fixture.js";
import { preferencesAt } from "./preferences-fixture.js";
import brand from "../shared/brand.json" with { type: "json" };
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { WebSocketServer } from "ws";
import { chromium } from "playwright-core";

async function setNotificationPreference(base, tabs, key, value) {
  await preferencesAt(base, { [key]: value });
  const selector = key === "sound" ? "#settingsSound" : "#settingsDesktop";
  await Promise.all(
    tabs.map((tab) =>
      tab.waitForFunction(
        ([selector, value]) =>
          document.querySelector(selector).getAttribute("aria-checked") ===
          String(value),
        [selector, value],
      ),
    ),
  );
}

async function setup(
  t,
  otherThreads = [],
  cwd = "/project",
  unlisted = [],
  history,
) {
  const dir = await fs.mkdtemp("/tmp/parallel-progress-");
  const sock = dir + "/mock.sock";
  const mock = http.createServer();
  const ws = new WebSocketServer({ server: mock });
  const thread = {
    id: "one",
    cwd,
    name: "測試串流",
    updatedAt: 123,
    turns: [],
  };
  let socket;
  const received = [];
  const responses = {};
  ws.on("connection", (client) => {
    socket = client;
    client.on("message", (raw) => {
      const message = JSON.parse(raw);
      received.push(message);
      const { id, method } = message;
      if (!method) return;
      if (id == null) return;
      if (method === "thread/turns/list" && history) {
        const { cursor, limit, sortDirection, itemsView } = message.params;
        assert.equal(itemsView, "full");
        assert.equal(sortDirection, "desc");
        const end = cursor == null ? history.length : Number(cursor);
        const start = Math.max(0, end - limit);
        const result = {
          data: history.slice(start, end).reverse(),
          nextCursor: start ? String(start) : null,
        };
        client.send(JSON.stringify({ id, result }));
        return;
      }
      const result =
        {
          "thread/list": { data: [thread, ...otherThreads] },
          "thread/read": {
            thread:
              unlisted.find((t) => t.id === message.params.threadId) ??
              otherThreads.find((t) => t.id === message.params.threadId) ??
              thread,
          },
          "model/list": { data: [] },
          "thread/loaded/list": { data: otherThreads.map((t) => t.id) },
          "account/rateLimits/read": {
            rateLimits: {
              primary: { usedPercent: 24, windowDurationMins: 300 },
            },
          },
          ...responses,
        }[method] || {};
      client.send(JSON.stringify({ id, result }));
    });
  });
  mock.listen(sock);
  await once(mock, "listening");
  t.after(() => {
    socket?.terminate();
    ws.close();
    mock.close();
  });
  const server = spawn(process.execPath, ["backend/server.js", "--port=0"], {
    env: { ...process.env, HOME: dir, MANYSTRIDE_TEST_SOCKET: sock },
  });
  t.after(async () => {
    if (server.kill()) await once(server, "exit");
  });
  const base = (await once(server.stdout, "data"))[0].toString().trim();
  assert.equal((await fetch(base + "/progress")).status, 403);
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(4500);
  await preferencesAt(base, { language: "zh-Hant", projects: [cwd] });
  await page.goto(base);
  await page.locator(".card [data-action=project]").first().click();
  await page.locator(".openThread").click();
  await page.locator("article .log").waitFor({ state: "attached" });
  const send = (method, params, id) =>
    socket.send(
      JSON.stringify({
        id,
        method,
        params: { threadId: "one", turnId: "turn", ...params },
      }),
    );
  return { page, base, errors, send, received, thread, responses, dir };
}
test("native plan mode starts, streams, preserves steer and explicitly returns to default", async (t) => {
  const { page, errors, send, received, thread, responses } = await setup(t);
  thread.model = "test-model";
  responses["model/list"] = {
    data: [
      {
        model: thread.model,
        isDefault: true,
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: [
          { reasoningEffort: "medium" },
          { reasoningEffort: "high" },
        ],
      },
    ],
  };
  responses["thread/resume"] = { thread };
  responses["turn/start"] = { turn: { id: "turn" } };
  responses["collaborationMode/list"] = { data: [] };
  await page.reload();
  const toggle = page.locator("article .planMode");
  const submit = async (text) => {
    await page.locator("article .composer textarea").fill(text);
    const done = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api") && r.request().postDataJSON()?.op === "send",
    );
    await page.locator("article [data-action=send]").click();
    return (await done).ok();
  };
  await page.locator("article .log").waitFor({ state: "attached" });
  await toggle.check();
  await page.locator("article .effort").selectOption("high");
  assert.equal(await submit("先規劃"), false);
  assert.ok(!received.some((m) => m.method === "turn/start"));
  responses["collaborationMode/list"] = {
    data: [{ mode: "plan" }, { mode: "default" }],
  };
  assert.equal(await submit("先規劃"), true);
  const start = () =>
    received.findLast((m) => m.method === "turn/start").params;
  assert.equal(start().input[0].text, "先規劃");
  assert.deepEqual(start().collaborationMode, {
    mode: "plan",
    settings: {
      model: "test-model",
      reasoning_effort: "high",
      developer_instructions: null,
    },
  });
  send("turn/started", { turn: { id: "turn", items: [] } });
  const plan = { type: "plan", id: "proposal", text: "1. **評估範圍**" };
  send("item/plan/delta", { itemId: plan.id, delta: plan.text });
  const proposal = page.locator(".proposedPlan li strong", {
    hasText: "評估範圍",
  });
  await proposal.waitFor();
  await toggle.uncheck();
  await page.locator(".modeBadge", { hasText: "本輪 · 規劃模式" }).waitFor();
  assert.equal(await submit("先確認需求"), true);
  const steer = received.findLast((m) => m.method === "turn/steer").params;
  assert.equal(steer.collaborationMode, undefined);
  send("item/completed", { item: { ...plan, text: "" } });
  const turn = {
    id: "turn",
    status: "completed",
    items: [
      { type: "agentMessage", phase: "commentary", text: "整理需求" },
      plan,
    ],
  };
  thread.turns = [turn];
  send("turn/completed", { turn });
  await page.locator(".process summary").waitFor();
  assert.ok(await proposal.isVisible());
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await submit("執行"), true);
  assert.equal(start().collaborationMode.mode, "default");
  assert.deepEqual(errors, []);
});
test("middle-click opens the exact project or chat without navigating or submitting in the source tab", async (t) => {
  const cwd = "/Studio/量子 #1 & 50%";
  const { page, base, send, errors } = await setup(
    t,
    [{ id: "two", cwd: "/other", name: "模型訓練", turns: [], updatedAt: 122 }],
    cwd,
  );
  const context = page.context();
  async function middle(source, selector, destination) {
    const count = context.pages().length;
    const before = source.url();
    const [tab] = await Promise.all([
      context.waitForEvent("page", { timeout: 5000 }),
      source.locator(selector).click({ button: "middle" }),
    ]);
    tab.on("pageerror", (e) => errors.push(e.message));
    tab.setDefaultTimeout(5000);
    await tab.locator(destination).waitFor({ state: "attached" });
    assert.equal(await tab.evaluate(() => window.opener === null), true);
    assert.equal(source.url(), before);
    assert.equal(context.pages().length, count + 1);
    return tab;
  }
  async function check(source, selector, destination) {
    const tab = await middle(source, selector, destination);
    await tab.close();
  }
  const chat = 'article[data-id="one"] .log';
  const other = 'article[data-id="two"] .log';
  const project = '.project[data-project="' + cwd + '"]';
  const text = page.locator(".composer textarea");
  await text.fill("留在原分頁的草稿");
  for (const target of [".brand svg", ".brand span"]) {
    const home = await middle(page, target, ".overview .tags");
    assert.equal(home.url(), base + "/");
    await home.close();
    assert.equal(await text.inputValue(), "留在原分頁的草稿");
  }
  const board = await middle(
    page,
    '#crumb [data-action="project"] svg',
    project,
  );
  assert.equal(board.url(), base + "/#/projects/" + encodeURIComponent(cwd));
  await board.reload();
  await board.locator(project).waitFor();
  const child = await middle(board, ".threadCard .replyBubble", chat);
  assert.equal(child.url(), base + "/#/sessions/one");
  assert.equal(await child.locator(".composer textarea").inputValue(), "");
  await child.reload();
  await child.locator(chat).waitFor({ state: "attached" });
  await child.locator('#crumb [data-action="project"]').click();
  await child.locator(project).waitFor();
  assert.equal(child.url(), board.url());
  await child.close();
  await check(board, ".openThread", chat);
  await board.locator(".brand svg").click();
  assert.equal(board.url(), base + "/");
  await board.locator(".card [data-action=toggle]").click({ button: "middle" });
  assert.equal(context.pages().length, 2);
  await check(board, ".card .latest", project);
  await check(board, ".card h2 button", project);
  await board.locator("#tools [data-action=split]").click();
  await check(board, ".panelTitle .actions [data-action=open]", chat);
  await board.close();
  await check(page, '#library [data-id="two"] .name', other);
  await check(
    page,
    '#library [data-project="/other"] .groupName',
    '.project[data-project="/other"]',
  );
  await page.locator("#settingsNav").click();
  await check(page, "[data-action=backFromSettings]", chat);
  await page.locator("[data-action=backFromSettings]").click();
  send("turn/started", { threadId: "two", turn: { id: "turn", items: [] } });
  send("turn/completed", {
    threadId: "two",
    turn: { id: "turn", status: "completed" },
  });
  await check(page, "#completionNotice [data-action=open]", other);
  send(
    "item/commandExecution/requestApproval",
    { threadId: "two", command: "echo ok" },
    405,
  );
  await check(page, "#approvalDialog [data-action=inspect]", other);
  assert.ok(await page.locator("#approvalDialog[open]").isVisible());
  assert.equal(await text.inputValue(), "留在原分頁的草稿");
  assert.deepEqual(errors, []);
});
test("Persistent reminders group active sessions every ten minutes across tabs", async (t) => {
  const extra = ["research", "training", "idle"].map((name) => ({
    id: name,
    cwd: "/lab",
    name,
    turns: [],
    reasoningEffort: "persistent",
    status: { type: name === "idle" ? "idle" : "active" },
  }));
  const { page, base, errors, send, received, thread } = await setup(t, extra);
  const box = page.locator("#persistentNotice");
  const clock = () =>
    page.evaluate(() =>
      JSON.parse(localStorage.manystridePersistent || "null"),
    );
  await page.waitForFunction(() => !!localStorage.manystridePersistent);
  const first = (await clock()).next;
  assert.ok(Math.abs(first - Date.now() - 600000) < 5000);
  // This regular running chat is labeled long, but is not in Persistent mode.
  await page.locator("article .sessionCategory").selectOption("long");
  thread.reasoningEffort = "medium";
  send("turn/started", { turn: { id: "turn", items: [] } });
  const second = await page.context().newPage();
  await second.goto(base);
  await second.locator(".card").first().waitFor();
  const tabs = [page, second];
  for (const tab of tabs) {
    await tab.evaluate(() => {
      document.hasFocus = () => false;
      window.alerts = [];
      window.Notification = class {
        static permission = "granted";
        constructor(title, options) {
          window.alerts.push({ title, ...options });
        }
        close() {}
      };
    });
  }
  await setNotificationPreference(base, tabs, "desktopNotifications", true);
  const alerts = async () =>
    (
      await Promise.all(tabs.map((tab) => tab.evaluate(() => window.alerts)))
    ).flat();
  const advance = async (ms) => {
    const checks = tabs.map((tab) =>
      tab.waitForResponse(
        (res) =>
          res.url() === base + "/api" &&
          res.request().postDataJSON().op === "persistent",
        { timeout: 5000 },
      ),
    );
    await Promise.all(tabs.map((tab) => tab.clock.setFixedTime(new Date(ms))));
    await Promise.all(checks);
  };
  await advance(first - 1000);
  assert.equal(await box.isVisible(), false);
  await advance(first);
  await box.waitFor();
  assert.equal(await box.locator("[data-action=open]").count(), 2);
  assert.match(await box.innerText(), /lab \/ research/);
  assert.match(await box.innerText(), /lab \/ training/);
  assert.match(await box.innerText(), /76%/);
  assert.equal((await alerts()).length, 1);
  assert.ok(
    !received.some(
      (m) => m.method === "thread/resume" && m.params.threadId === "training",
    ),
  );
  await box.locator('[data-action="dismissPersistent"]').click();
  await second
    .locator("#persistentNotice")
    .waitFor({ state: "hidden", timeout: 5000 });
  extra[0].status.type = "idle";
  await advance(first + 600000);
  await box.waitFor();
  assert.equal(await box.locator("[data-action=open]").count(), 1);
  assert.equal((await alerts()).length, 2);
  await box.getByText("lab / training").click();
  await page.locator('article[data-id="training"]').waitFor();
  extra[1].reasoningEffort = "high";
  await advance(first + 1200000);
  await page.waitForFunction(() => !localStorage.manystridePersistent);
  assert.equal(await box.isVisible(), false);
  assert.equal((await alerts()).length, 2);
  assert.deepEqual(errors, []);
});
test("commentary streams into the conversation and cards, then folds into history", async (t) => {
  const { page, base, errors, send, thread } = await setup(t);
  const start = (item) => send("item/started", { item });
  const delta = (itemId, text) =>
    send("item/agentMessage/delta", { itemId, delta: text });
  const stream = page.waitForResponse((r) => r.url() === base + "/progress");
  send("turn/started", { turn: { id: "turn", items: [] } });
  assert.equal((await stream).status(), 200);
  const progress = page.locator(".liveProgress");
  const comment = {
    id: "progress",
    type: "agentMessage",
    phase: "commentary",
    text: "",
  };
  start(comment);
  delta(comment.id, "我會先");
  await progress.getByText("我會先", { exact: true }).waitFor();
  delta(comment.id, "檢查**設定**。");
  await progress.locator("strong", { hasText: "設定" }).waitFor();
  const completed = { ...comment, text: "我會先檢查**設定**。" };
  send("item/completed", { item: completed });
  start({ type: "reasoning", id: "r", summary: ["內部摘要"] });
  start({
    type: "commandExecution",
    id: "c",
    command: "npm test",
    status: "inProgress",
  });
  await page.locator(".activity", { hasText: "正在執行" }).waitFor();
  assert.equal(await progress.innerText(), "我會先檢查設定。");
  assert.equal(await page.locator(".log .process[open]").count(), 0);
  assert.equal(
    await page.locator(".log").getByText("內部摘要").isVisible(),
    false,
  );
  await page.locator("#home").click();
  await page.locator(".card p strong", { hasText: "設定" }).waitFor();
  await page.locator(".cardActivity", { hasText: "執行指令 npm" }).waitFor();
  send("turn/plan/updated", {
    plan: [{ step: "檢查設定檔", status: "inProgress" }],
  });
  await page.locator(".cardActivity", { hasText: "檢查設定檔" }).waitFor();
  start({
    type: "commandExecution",
    id: "read",
    commandActions: [{ type: "read", path: "/project/config.js" }],
  });
  await page
    .locator(".cardActivity", { hasText: "讀取檔案 config.js" })
    .waitFor();
  assert.doesNotMatch(
    await page.locator(".card p").textContent(),
    /內部摘要|npm test/,
  );
  start({ ...comment, id: "next" });
  delta("next", "接下來會執行測試。");
  await page.locator(".card p", { hasText: "接下來會執行測試。" }).waitFor();
  await page.locator(".card [data-action=project]").first().click();
  await page
    .locator(".threadCard p", { hasText: "接下來會執行測試。" })
    .waitFor();
  await page.locator(".openThread").click();
  await progress.getByText("接下來會執行測試。").waitFor();
  const answer = {
    id: "answer",
    type: "agentMessage",
    phase: "final_answer",
    text: "測試通過",
  };
  start(answer);
  await progress.waitFor({ state: "hidden" });
  await page.locator(".log").getByText(answer.text).waitFor();
  thread.turns = [
    {
      id: "turn",
      status: "completed",
      items: [
        completed,
        { ...comment, id: "next", text: "接下來會執行測試。" },
        answer,
      ],
    },
  ];
  send("turn/completed", { turn: thread.turns[0] });
  await page.locator(".process summary", { hasText: "執行過程" }).waitFor();
  assert.equal(await progress.textContent(), "");
  assert.equal(await page.getByText("接下來會執行測試。").isVisible(), false);
  await page.locator(".process summary").click();
  assert.ok(await page.getByText("接下來會執行測試。").isVisible());
  await page.locator("#settingsNav").click();
  await page.locator("#language").selectOption("en");
  await page.locator("[data-action=backFromSettings]").click();
  await page.locator("#home").click();
  await page.locator(".card p", { hasText: answer.text }).waitFor();
  send("turn/started", { turn: { id: "turn", items: [] } });
  await page.locator(".card .running").waitFor();
  assert.doesNotMatch(
    await page.locator(".card p").textContent(),
    /測試通過|檢查設定檔/,
  );
  start({ ...answer, text: "回覆" });
  await page.locator(".card p", { hasText: "回覆" }).waitFor();
  delta(answer.id, "串流更新");
  await page.locator(".card p", { hasText: "回覆串流更新" }).waitFor();
  send("turn/completed", {
    turn: {
      id: "turn",
      status: "completed",
      items: [{ ...answer, text: "最終結果" }],
    },
  });
  await page.locator(".card p", { hasText: "最終結果" }).waitFor();
  // Only the server's placeholder is translated, even if a reply has the same text.
  send("turn/started", { turn: { id: "turn", items: [] } });
  send("turn/completed", { turn: { id: "turn", status: "completed" } });
  await page.locator(".card p", { hasText: "Completed" }).waitFor();
  send("turn/started", { turn: { id: "turn", items: [] } });
  start({ ...answer, text: "已完成" });
  send("turn/completed", { turn: { id: "turn", status: "completed" } });
  await page.locator(".card p", { hasText: "已完成" }).waitFor();
  assert.deepEqual(errors, []);
});

test("plan questions submit multiple radio and custom answers from a scrolled workspace dialog", async (t) => {
  const { page, errors, send, received } = await setup(t);
  await page.locator("#home").click();
  send("thread/settings/updated", {
    threadSettings: { collaborationMode: { mode: "plan" } },
  });
  send("turn/started", { turn: { id: "turn", items: [] } });
  const questions = [
    {
      title: "要如何隔離程式碼？",
      options: ["只新增 Windows 檔案", "共用程式碼", "獨立專案"],
    },
    {
      title: "要支援哪些功能？",
      options: ["基本對話", "基本對話加上檔案預覽", "包含桌面即時同步"],
    },
    {
      title: "如何啟動？",
      options: [
        `已安裝 Node.js 與 Codex，雙擊 ${brand.name}-Windows.cmd 自動準備專案（建議）`,
        "下載安裝檔",
        "支援 WSL",
      ],
    },
  ];
  const ask = (id) =>
    send("item/completed", {
      item: {
        type: "agentMessage",
        phase: "final_answer",
        delivery: "async",
        id,
        text: "",
        questions,
      },
    });
  await page.setViewportSize({ width: 1240, height: 620 });
  ask("call_plan");
  const dialog = page.locator("#approvalDialog");
  const fields = dialog.locator("fieldset");
  const submit = dialog.locator("[data-action=answer]");
  await fields.nth(0).locator("label").first().click();
  await fields.nth(1).locator("input[type=text]").fill("與 Mac 相同");
  await fields.nth(2).locator("label").first().click();
  // A failed background poll must not silently drop a complete form.
  let offline = true;
  let attempts = 0;
  let drop = true;
  const gate = Promise.withResolvers();
  t.after(() => gate.resolve());
  await page.route("**/api", async (route) => {
    const { op } = route.request().postDataJSON();
    if (op === "state" && offline)
      return route.fulfill({ status: 503, body: "offline" });
    if (op === "answer") {
      if (drop) {
        drop = false;
        return route.abort("failed");
      }
      attempts++;
      await gate.promise;
    }
    return route.continue();
  });
  await page
    .locator("#connection", { hasText: "連線中斷" })
    .waitFor({ state: "attached" });
  await submit.click();
  await dialog.locator("#approvalError", { hasText: "答案尚未送出" }).waitFor();
  assert.equal(
    await fields.nth(1).locator("input[type=text]").inputValue(),
    "與 Mac 相同",
  );
  assert.equal(await dialog.locator("input:checked").count(), 2);
  assert.equal(attempts, 0);
  offline = false;
  await submit.click();
  await dialog
    .locator("#approvalError", { hasText: "無法確認答案是否送達" })
    .waitFor();
  assert.equal(
    await fields.nth(1).locator("input[type=text]").inputValue(),
    "與 Mac 相同",
  );
  assert.equal(await dialog.locator("input:checked").count(), 2);
  assert.equal(attempts, 0);
  await submit.click();
  await dialog.getByText("送出中…", { exact: true }).waitFor();
  assert.equal(await submit.isDisabled(), true);
  assert.equal(
    await dialog.locator("[data-action=skipQuestion]").isDisabled(),
    true,
  );
  gate.resolve();
  await dialog.locator("[data-syncing]").waitFor();
  assert.equal(await submit.count(), 0);
  const steers = () => received.filter((m) => m.method === "turn/steer");
  const clientId = steers()[0].params.clientUserMessageId;
  assert.match(clientId, /^[a-f0-9-]{36}$/);
  send("item/completed", {
    item: {
      type: "userMessage",
      id: "other",
      clientId: "another",
      content: [],
    },
  });
  send("item/completed", {
    threadId: "other",
    item: { type: "userMessage", id: "other", clientId, content: [] },
  });
  await page.waitForResponse(
    (r) =>
      r.url().endsWith("/api") && r.request().postDataJSON()?.op === "state",
  );
  assert.equal(await dialog.isVisible(), true);
  send("item/completed", {
    item: { type: "userMessage", id: "response", clientId, content: [] },
  });
  await dialog.waitFor({ state: "hidden" });
  const rows = (n) =>
    JSON.parse(steers()[n].params.input[0].text.split("\n")[1]);
  assert.equal(attempts, 1);
  assert.equal(steers().length, 1);
  assert.deepEqual(
    rows(0).map((r) => r.answer),
    [questions[0].options[0], "與 Mac 相同", questions[2].options[0]],
  );
  assert.deepEqual(
    rows(0).map((r) => r.questionItemId),
    questions.map((_, index) =>
      JSON.stringify(["request_user_input_async", "call_plan", index]),
    ),
  );
  assert.deepEqual(errors, []);
});

test("only structured Codex questions open the inbox and responses stay in the current turn", async (t) => {
  const { page, base, errors, send, received } = await setup(t);
  const dialog = page.locator("#approvalDialog");
  const submit = dialog.locator("[data-action=answer]");
  const skip = dialog.locator("[data-action=skipQuestion]");
  const reply = (id) => received.find((m) => !m.method && m.id === id)?.result;
  const ask = (id, isBlocking) =>
    send(
      "item/tool/requestUserInput",
      {
        itemId: "choose-" + id,
        isBlocking,
        questions: [
          {
            id: "direction",
            header: "執行方式",
            question: "選擇下一步",
            isOther: false,
            options: [
              { label: "本機", description: "只讀取本機資料" },
              { label: "雲端", description: "同步資料" },
            ],
          },
        ],
      },
      id,
    );
  send("turn/started", { turn: { id: "turn", items: [] } });
  await page.locator("#home").click();
  ask(201, true);
  await dialog.getByText("只讀取本機資料").waitFor();
  assert.equal(await skip.count(), 0);
  assert.equal(await dialog.locator("input:checked").count(), 0);
  const key = await dialog.locator(".request").getAttribute("data-key");
  const invalid = await fetch(base + "/api", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: base },
    body: JSON.stringify({ op: "answer", key, decision: "skipQuestion" }),
  });
  assert.equal(invalid.status, 400);
  assert.equal(reply(201), undefined);
  await dialog.getByText("只讀取本機資料").click();
  await submit.click();
  await dialog.locator("[data-syncing]").waitFor();
  assert.deepEqual(reply(201), {
    answers: { direction: { answers: ["本機"] } },
  });
  send("serverRequest/resolved", { requestId: 201 });
  await dialog.waitFor({ state: "hidden" });
  ask(202, false);
  await skip.click();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(reply(202), { answers: {} });
  ask(203, true);
  await dialog.waitFor();
  send("serverRequest/resolved", { requestId: 203 });
  await dialog.waitFor({ state: "hidden" });
  assert.equal(reply(203), undefined);

  const asyncAsk = (id) =>
    send("item/completed", {
      item: {
        id,
        type: "agentMessage",
        text: "請選擇",
        delivery: "async",
        questions: [{ title: "輸出格式", options: ["PDF", "HTML"] }],
      },
    });
  asyncAsk("format");
  await dialog.getByText("PDF").click();
  await dialog.locator("input[type=text]").fill("Markdown");
  assert.equal(await dialog.locator("input:checked").count(), 0);
  const asyncKey = await dialog.locator(".request").getAttribute("data-key");
  await submit.click();
  await dialog.locator("[data-syncing]").waitFor();
  const duplicate = await fetch(base + "/api", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: base },
    body: JSON.stringify({
      op: "answer",
      key: asyncKey,
      decision: "answer",
      answers: {},
    }),
  });
  assert.equal(duplicate.status, 400);
  assert.match(await duplicate.text(), /正在送出/);
  const steer = received.find((m) => m.method === "turn/steer");
  assert.equal(steer.params.expectedTurnId, "turn");
  assert.equal(steer.params.threadId, "one");
  const text = steer.params.input[0].text;
  assert.match(text, /^<send_user_message_question_reply>/);
  assert.deepEqual(JSON.parse(text.split("\n")[1]), [
    {
      question: "輸出格式",
      answer: "Markdown",
      questionItemId: JSON.stringify(["request_user_input_async", "format", 0]),
    },
  ]);
  send("item/completed", {
    item: {
      type: "userMessage",
      id: "echo",
      content: [text.slice(0, 12), text.slice(12)].map((text) => ({
        type: "text",
        text,
      })),
    },
  });
  await dialog.waitFor({ state: "hidden" });
  asyncAsk("later");
  await skip.click();
  await dialog.waitFor({ state: "hidden" });
  asyncAsk("desktop");
  await dialog.waitFor();
  send("item/completed", {
    item: {
      type: "userMessage",
      id: "response",
      content: [
        { type: "text", text: text.replace("format", "desktop") },
        { type: "text", text: "Additional context" },
      ],
    },
  });
  await dialog.waitFor({ state: "hidden" });
  assert.equal(received.filter((m) => m.method === "turn/steer").length, 1);
  assert.ok(!received.some((m) => m.method === "turn/start"));
  assert.deepEqual(errors, []);
});

test("the conversation being viewed stays silent across tabs while other sessions still notify", async (t) => {
  const { page, base, send, errors } = await setup(t, [
    { id: "two", cwd: "/lab", name: "模型訓練", turns: [], updatedAt: 122 },
  ]);
  const other = await page.context().newPage();
  other.setDefaultTimeout(4500);
  await other.goto(base);
  await other.locator("#home").click();
  await page.bringToFront();
  await page.locator("article textarea").focus();
  await page.waitForFunction(() => document.hasFocus());
  const finish = (threadId, turnId) => {
    send("turn/started", { threadId, turnId, turn: { id: turnId, items: [] } });
    send("turn/completed", {
      threadId,
      turnId,
      turn: { id: turnId, status: "completed" },
    });
  };
  const notice = page.locator("#completionNotice");
  finish("one", "viewed");
  await page.waitForTimeout(1300);
  for (const tab of [page, other]) {
    assert.equal(await tab.locator("#completionNotice").isVisible(), false);
    assert.equal(
      await tab.evaluate(() =>
        localStorage.getItem("manystrideSoundedIds:completed"),
      ),
      null,
    );
  }
  finish("one", "viewed-again");
  finish("two", "other");
  for (const tab of [page, other]) {
    await tab
      .locator("#completionNotice")
      .getByText("來自 lab / 模型訓練", { exact: true })
      .waitFor();
    assert.doesNotMatch(
      await tab.locator("#completionNotice").innerText(),
      /測試串流/,
    );
  }
  await notice.getByRole("button", { name: "關閉" }).click();
  await page.locator("#settingsNav").click();
  finish("one", "settings");
  await notice.getByText("來自 project / 測試串流", { exact: true }).waitFor();
  await notice.getByRole("button", { name: "關閉" }).click();
  await page.locator('[data-action="backFromSettings"]').click();
  await page.locator('#tools [data-action="split"]').click();
  await page.locator('article[data-id="one"] textarea').click();
  finish("one", "split");
  finish("two", "other-split");
  await notice.getByText("來自 lab / 模型訓練", { exact: true }).waitFor();
  assert.doesNotMatch(await notice.innerText(), /測試串流/);
  assert.deepEqual(errors, []);
});

test("subagent completions identify and open the owning session without completing it", async (t) => {
  const { page, send, received, errors } = await setup(
    t,
    [{ id: "two", cwd: "/lab", name: "模型訓練", turns: [], updatedAt: 122 }],
    "/project",
    [
      {
        id: "nested",
        parentThreadId: "worker",
        agentNickname: "驗證資料",
        preview: "private prompt",
      },
    ],
  );
  const notice = page.locator("#completionNotice");
  function finish(threadId) {
    send("turn/started", { threadId, turn: { id: "turn", items: [] } });
    send("turn/completed", {
      threadId,
      turn: { id: "turn", status: "completed" },
    });
  }
  send("turn/started", { threadId: "two", turn: { id: "turn", items: [] } });
  send("thread/started", {
    thread: {
      id: "worker",
      cwd: "/other",
      source: {
        subAgent: {
          thread_spawn: {
            parent_thread_id: "two",
            agent_path: "/root/training",
          },
        },
      },
    },
  });
  send("item/completed", {
    threadId: "two",
    item: {
      id: "activity",
      type: "subAgentActivity",
      agentThreadId: "helper",
      agentPath: "/root/評估",
      kind: "started",
    },
  });
  finish("worker");
  finish("helper");
  finish("nested");
  const rows = notice.locator('[data-id="two"][data-agent]');
  await rows.nth(2).waitFor();
  assert.equal(
    await notice.locator(".bar strong").innerText(),
    "子代理任務已完成",
  );
  for (const [id, agent] of [
    ["worker", "training"],
    ["helper", "評估"],
    ["nested", "驗證資料"],
  ]) {
    const row = notice.locator('[data-agent="' + id + '"]');
    assert.match(await row.innerText(), /lab \/ 模型訓練/);
    assert.equal(
      await row.locator(".completionAgent").innerText(),
      "子代理 · " + agent,
    );
  }
  assert.doesNotMatch(await notice.innerText(), /新對話|未分類|private prompt/);
  assert.ok(
    received.some(
      ({ method, params }) =>
        method === "thread/read" &&
        params.threadId === "nested" &&
        params.includeTurns === false,
    ),
  );
  assert.ok(
    !received.some(
      ({ method, params }) =>
        method === "thread/resume" &&
        ["helper", "worker", "nested"].includes(params.threadId),
    ),
  );
  await rows.first().locator("button").click();
  await page
    .locator('article[data-id="two"] .log')
    .waitFor({ state: "attached" });
  assert.ok(await page.locator('article[data-id="two"] .running').count());
  assert.equal(await notice.isVisible(), false);
  await page.locator("article textarea").focus();
  send("item/completed", {
    threadId: "two",
    item: {
      id: "spawn",
      type: "collabAgentToolCall",
      tool: "spawnAgent",
      senderThreadId: "two",
      receiverThreadIds: ["silent", "agent-123456"],
    },
  });
  finish("silent");
  finish("one");
  await notice.getByText("來自 project / 測試串流", { exact: true }).waitFor();
  assert.equal(await notice.locator("[data-agent]").count(), 0);
  assert.equal(await notice.locator(".bar strong").innerText(), "工作已完成");
  await page.locator("#home").click();
  finish("agent-123456");
  await notice.getByText("子代理 · #123456").waitFor();
  assert.equal(
    await notice.locator(".bar strong").innerText(),
    "子代理任務已完成",
  );
  assert.equal(await notice.locator(".completedWorkTitle").isVisible(), true);
  assert.equal(
    await notice.locator(".completedWorkTitle").innerText(),
    "工作已完成",
  );
  assert.equal(await notice.locator(".completedWork [data-id=one]").count(), 1);
  assert.equal(
    await notice.locator(".completedAgents [data-agent]").count(),
    1,
  );
  await notice.locator('[data-id="one"] button').click();
  assert.equal(await notice.locator(".completedWorkTitle").isVisible(), false);
  assert.equal(
    await notice.locator(".bar strong").innerText(),
    "子代理任務已完成",
  );
  assert.equal(await notice.locator('[data-id="two"]').count(), 1);
  assert.deepEqual(errors, []);
});

test("late subagent metadata corrects a visible notice without replay or a new timer", async (t) => {
  const { page, send, errors } = await setup(t, [
    { id: "two", name: "研究", cwd: "/lab", turns: [], updatedAt: 122 },
  ]);
  await page.locator("#home").click();
  await page.evaluate(() => {
    window.completionTimers = 0;
    window.completionTones = 0;
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...args) {
      window.completionTones++;
      return start.apply(this, args);
    };
    const schedule = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) => {
      if (ms === 7000) window.completionTimers++;
      return schedule(fn, ms, ...args);
    };
  });
  const notice = page.locator("#completionNotice");
  const threadId = "late-child";
  send("turn/started", { threadId, turn: { id: "turn", items: [] } });
  send("turn/completed", {
    threadId,
    turn: { id: "turn", status: "completed" },
  });
  await notice.locator(".completedWork [data-id=late-child]").waitFor();
  send("thread/started", {
    thread: { id: threadId, agentNickname: "reviewer" },
  });
  await notice.getByText("子代理 · reviewer").waitFor();
  assert.equal(
    await notice.locator(".bar strong").innerText(),
    "子代理任務已完成",
  );
  assert.equal(await notice.locator("[data-action=open]").count(), 0);
  send("item/completed", {
    threadId: "two",
    item: {
      type: "subAgentActivity",
      agentThreadId: threadId,
      agentPath: "/root/reviewer",
      kind: "completed",
    },
  });
  await notice.locator(".completedAgents [data-id=two] button").waitFor();
  assert.match(await notice.innerText(), /lab \/ 研究/);
  assert.doesNotMatch(await notice.innerText(), /工作已完成/);
  assert.equal(await notice.locator("[data-id]").count(), 1);
  assert.equal(await page.evaluate(() => window.completionTimers), 1);
  assert.equal(await page.evaluate(() => window.completionTones), 3);
  await notice.locator("[data-action=dismissCompletion]").click();
  send("thread/started", { thread: { id: threadId, parentThreadId: "two" } });
  await page.waitForResponse(
    (r) =>
      r.url().endsWith("/api") && r.request().postDataJSON()?.op === "state",
  );
  assert.equal(await notice.isVisible(), false);
  assert.deepEqual(errors, []);
});

test("subagents have a distinct two-note cue, shared across tabs and separate from main completions", async (t) => {
  const { page, base, send, errors } = await setup(t);
  const other = await page.context().newPage();
  await other.goto(base);
  const tabs = [page, other];
  for (const tab of tabs) {
    await tab.locator("#home").click();
    await tab.evaluate(() => {
      window.notes = [];
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (at) {
        window.notes.push([Math.round(this.frequency.value), at]);
        return start.call(this, at);
      };
    });
  }
  const finish = (threadId, id) => {
    const turn = { id, items: [] };
    send("turn/started", { threadId, turnId: id, turn });
    send("turn/completed", {
      threadId,
      turnId: id,
      turn: { ...turn, status: "completed" },
    });
  };
  const sounds = async () =>
    (
      await Promise.all(
        tabs.map((tab) => tab.evaluate(() => window.notes.splice(0))),
      )
    ).flat();
  const waitForSounds = (n) =>
    page.waitForFunction(
      (count) =>
        JSON.parse(
          localStorage.getItem("manystrideSoundedIds:completed") || "[]",
        ).length === count,
      n,
    );
  for (const id of ["a", "b"])
    send("thread/started", {
      thread: { id, parentThreadId: "one", agentNickname: id },
    });
  // A child messaging its owner must not turn the owner into a child.
  send("item/completed", {
    threadId: "a",
    item: {
      id: "message-owner",
      type: "subAgentActivity",
      kind: "interacted",
      agentThreadId: "one",
      agentPath: "/root",
    },
  });
  finish("a", "first");
  finish("b", "second");
  await waitForSounds(2);
  for (const tab of tabs)
    await tab
      .locator("#completionNotice [data-id=one][data-agent=b]")
      .waitFor();
  assert.deepEqual(
    (await sounds()).map((n) => n[0]),
    [1047, 880],
  );
  finish("a", "third");
  finish("one", "main");
  await waitForSounds(4);
  const mixed = await sounds();
  assert.deepEqual(
    mixed.map((n) => n[0]),
    [1047, 880, 784, 587, 392],
  );
  assert.ok(mixed[2][1] - mixed[1][1] > 0.22);
  await setNotificationPreference(base, tabs, "sound", false);
  finish("b", "muted");
  for (const tab of tabs)
    await tab.locator("#completionNotice [data-agent=b]").nth(1).waitFor();
  assert.deepEqual(await sounds(), []);
  assert.deepEqual(errors, []);
});

test("completion notices name parallel sessions, expire in seven seconds and yield to approvals", async (t) => {
  const { page, base, send, errors } = await setup(t, [
    { id: "two", cwd: "/lab", name: "模型訓練", turns: [], updatedAt: 122 },
  ]);
  const second = await page.context().newPage();
  await second.goto(base);
  second.setDefaultTimeout(4500);
  const tabs = [page, second];
  for (const tab of tabs) {
    await tab.locator("#home").click();
    await tab.evaluate(() => {
      window.tones = [];
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (time) {
        start.call(this, time);
        window.tones.push(this.frequency.value);
      };
    });
  }
  const tones = async () =>
    (
      await Promise.all(tabs.map((tab) => tab.evaluate(() => window.tones)))
    ).flat();
  const finish = (threadId, turnId, status = "completed") => {
    send("turn/started", { threadId, turnId, turn: { id: turnId, items: [] } });
    send("turn/completed", { threadId, turnId, turn: { id: turnId, status } });
  };
  const notice = page.locator("#completionNotice");
  finish("one", "quick");
  finish("two", "other");
  await notice.getByText("來自 project / 測試串流", { exact: true }).waitFor();
  await notice.getByText("來自 lab / 模型訓練", { exact: true }).waitFor();
  await second.locator("#completionNotice").waitFor();
  const notes = await tones();
  assert.equal(notes.length, 3);
  assert.ok(notes[0] > notes[1] && notes[1] > notes[2]);
  assert.equal(await notice.getByRole("button", { name: "前往" }).count(), 2);
  await notice
    .locator('[data-id="two"]')
    .getByRole("button", { name: "前往" })
    .click();
  await page
    .locator('article[data-id="two"] .log')
    .waitFor({ state: "attached" });
  assert.doesNotMatch(await notice.innerText(), /模型訓練/);
  await notice.getByText("來自 project / 測試串流", { exact: true }).waitFor();
  await notice.getByRole("button", { name: "關閉" }).click();
  assert.equal(await notice.isVisible(), false);
  assert.ok(await page.locator('article[data-id="two"]').isVisible());
  await second
    .locator('#completionNotice [data-action="dismissCompletion"]')
    .click();
  await setNotificationPreference(base, tabs, "sound", false);
  finish("one", "silent");
  await notice.waitFor();
  const before = Date.now();
  await notice.waitFor({ state: "hidden", timeout: 9000 });
  assert.ok(Math.abs(Date.now() - before - 7000) < 350);
  assert.deepEqual(await tones(), notes);
  await setNotificationPreference(base, tabs, "sound", true);
  send(
    "item/commandExecution/requestApproval",
    { threadId: "two", command: "echo ok" },
    405,
  );
  finish("one", "behind");
  for (const tab of tabs) {
    await tab.locator("#approvalDialog[open]").waitFor();
    assert.equal(await tab.locator("#completionNotice").isVisible(), false);
  }
  await page.waitForFunction(() => !!localStorage.manystrideSoundedIds);
  const all = await tones();
  assert.equal(all.length, 5);
  send("serverRequest/resolved", { threadId: "two", requestId: 405 });
  await page.locator("#approvalDialog").waitFor({ state: "hidden" });
  await notice.waitFor({ state: "hidden", timeout: 9000 });
  finish("one", "stopped", "interrupted");
  finish("two", "error", "failed");
  await page.waitForTimeout(1200);
  assert.equal(await notice.isVisible(), false);
  assert.deepEqual(await tones(), all);
  assert.deepEqual(errors, []);
});

test("sound alerts play once across tabs for approvals, required and optional questions", async (t) => {
  const { page, base, send, errors } = await setup(t);
  const second = await page.context().newPage();
  second.setDefaultTimeout(4500);
  second.on("pageerror", (e) => errors.push(e.message));
  await second.goto(base);
  await second.locator("#home").click();
  // Observe Chrome's Web Audio graph without replacing playback with a stub.
  for (const tab of [page, second]) {
    await tab.evaluate(() => {
      window.notes = [];
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (time) {
        start.call(this, time);
        window.notes.push([this.context.state, this.frequency.value, time]);
      };
    });
  }
  const notes = async () =>
    (
      await Promise.all(
        [page, second].map((tab) => tab.evaluate(() => window.notes)),
      )
    ).flat();
  const inbox = page.locator("#approvalDialog");
  const toggle = inbox.getByRole("switch", { name: "提示音" });
  const approve = (id) =>
    send("item/commandExecution/requestApproval", { command: "echo ok" }, id);
  const resolve = (requestId) => send("serverRequest/resolved", { requestId });
  const question = (id, isBlocking) =>
    send(
      "item/tool/requestUserInput",
      {
        itemId: "question-" + id,
        isBlocking,
        questions: [{ id: "a", question: "選擇下一步" }],
      },
      id,
    );
  const waitForCount = async (count) => {
    for (const tab of [page, second]) {
      await tab.waitForFunction(
        (n) => document.querySelectorAll("#requestList .request").length === n,
        count,
      );
    }
  };
  const expectAlerts = async (count) => {
    await page.waitForFunction(
      (n) => JSON.parse(localStorage.manystrideSoundedIds || "[]").length === n,
      count,
    );
    assert.equal((await notes()).length, count * 2);
  };
  // Async agent questions arrive as messages, without a blocking tool RPC.
  send("turn/started", { turn: { id: "turn", items: [] } });
  send("item/completed", {
    item: {
      id: "format",
      type: "agentMessage",
      delivery: "async",
      questions: [{ title: "選擇輸出格式", options: ["PDF", "HTML"] }],
    },
  });
  await waitForCount(1);
  await inbox.getByText("可略過，Codex 會繼續執行").waitFor();
  assert.equal(await toggle.getAttribute("aria-checked"), "true");
  await expectAlerts(1);
  const initial = await notes();
  assert.ok(initial.every(([state]) => state === "running"));
  assert.ok(initial[0][1] < initial[1][1] && initial[0][2] < initial[1][2]);
  await inbox.locator("[data-action=closeApprovals]").click();
  await page.locator("aside [data-action=inbox]").click();
  await inbox.locator("[data-action=skipQuestion]").click();
  await waitForCount(0);
  await expectAlerts(1);
  approve(301);
  await waitForCount(1);
  await expectAlerts(2);
  question(302, false);
  await waitForCount(2);
  await expectAlerts(3);
  question(303, true);
  await waitForCount(3);
  await expectAlerts(4);
  await toggle.click();
  await second.locator("#requestSound[aria-checked=false]").waitFor();
  approve(304);
  await waitForCount(4);
  question(306, false);
  await waitForCount(5);
  await expectAlerts(4);
  const beforePreview = await page.evaluate(() => window.notes.length);
  await inbox.getByRole("button", { name: "試聽" }).click();
  await page.waitForFunction(
    (before) => window.notes.length === before + 2,
    beforePreview,
  );
  assert.equal((await notes()).length, 10);
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  for (const id of [301, 302, 303, 304, 306]) resolve(id);
  await waitForCount(0);
  await page.reload();
  await page.locator("aside [data-action=inbox]").click();
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  await page.evaluate(() => {
    window.AudioContext = undefined;
  });
  await toggle.click();
  assert.equal(await toggle.getAttribute("aria-checked"), "true");
  await page.locator("#soundHint").waitFor();
  approve(305);
  await waitForCount(1);
  await inbox.locator("[data-action=decline]").click();
  await waitForCount(0);
  assert.deepEqual(errors, []);
});

test("in-flight updates retain prior notes, plans and media before thread/read catches up", async (t) => {
  const cwd = await fs.realpath(await fs.mkdtemp("/tmp/parallel-live-media-"));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  await fs.writeFile(cwd + "/預覽 1.png", Buffer.from(png, "base64"));
  await fs.writeFile(cwd + "/進度.md", "# 即時設計書\n\n**第一版**");
  const { page, thread, send, errors } = await setup(t, [], cwd);
  const video = await writeTestVideo(page, cwd + "/demo.mp4");
  const items = [];
  function complete(item) {
    items.push(item);
    send("item/completed", { item });
  }
  send("turn/started", { turn: { id: "turn", items: [] } });
  const first = "正在查看第一張圖";
  send("item/agentMessage/delta", { itemId: "first", delta: first });
  await page.locator(".liveProgress", { hasText: first }).waitFor();
  send("item/completed", {
    item: { type: "agentMessage", id: "first", phase: "commentary", text: "" },
  });
  items.push({
    type: "agentMessage",
    id: "first",
    phase: "commentary",
    text: first,
  });
  complete({ id: "view", type: "imageView", path: cwd + "/預覽 1.png" });
  const viewed = page.locator(".stepLabel", { hasText: "查看圖片 預覽 1.png" });
  await viewed.waitFor();
  await page.locator('[data-item-id="view"] img').waitFor();
  complete({ id: "hidden", type: "reasoning", summary: ["private summary"] });
  await page
    .locator(".activity", { hasText: "上一步 · 查看圖片 預覽 1.png" })
    .waitFor();
  complete({
    id: "command",
    type: "commandExecution",
    status: "completed",
    command: "hidden command",
    commandActions: [{ type: "read", path: cwd + "/進度.md" }],
    aggregatedOutput: "first draft",
  });
  const read = page.locator(".activityStep", { hasText: "已讀取 進度.md" });
  await read.waitFor();
  assert.equal(await read.locator("pre").isVisible(), false);
  await read.locator("summary").click();
  await read.locator("pre", { hasText: "first draft" }).waitFor();
  await read.locator("summary").click();
  complete({
    id: "edited",
    type: "fileChange",
    status: "completed",
    changes: [
      { path: cwd + "/docs/設計.md", diff: "+ new" },
      { path: cwd + "/src/index.js", diff: "+ code" },
    ],
  });
  const edits = page.locator(".log .editedFiles");
  await page.locator(".activity", { hasText: "上一步 · 修改檔案" }).waitFor();
  assert.equal(await edits.count(), 0);
  assert.doesNotMatch(await page.locator("article").innerText(), /設計\.md/);
  complete({
    id: "next",
    type: "agentMessage",
    phase: "commentary",
    text: "接下來輸出圖片。\n\n![分鏡](<預覽 1.png>)\n\n[即時文件](進度.md)",
  });
  send("turn/plan/updated", {
    plan: [
      { step: "看圖", status: "completed" },
      { step: "輸出短片", status: "inProgress" },
    ],
  });
  await page.locator(".liveProgress a[data-image] img").waitFor();
  await page.locator(".progressNote", { hasText: first }).waitFor();
  await page.locator(".livePlan .current", { hasText: "輸出短片" }).waitFor();
  assert.equal(await page.getByText("private summary").isVisible(), false);
  assert.equal(await page.getByText("hidden command").isVisible(), false);
  await page.locator(".liveProgress a[data-image] img").click();
  await page.locator("#imageViewer img").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".liveProgress a[data-text]").click();
  await page.locator("#textPreview strong", { hasText: "第一版" }).waitFor();
  await page.keyboard.press("Escape");
  complete({
    id: "gen",
    type: "imageGeneration",
    status: "completed",
    result: png,
  });
  complete({
    id: "tool",
    type: "functionCallOutput",
    name: "view",
    output: [
      { type: "input_image", image_url: "data:image/png;base64," + png },
    ],
  });
  complete({
    id: "ready",
    type: "agentMessage",
    phase: "commentary",
    text:
      "圖片已完成。" +
      (video
        ? '\n\n:codex-file-citation{path="demo.mp4" artifact_kind="video"}'
        : ""),
  });
  await page.locator('[data-item-id="gen"] img').waitFor();
  await page.locator(".toolPictures img").waitFor();
  await page.locator(".liveProgress", { hasText: "圖片已完成" }).waitFor();
  assert.equal(await page.locator(".progressNote").count(), 2);
  assert.equal(await page.getByText(first).count(), 1);
  assert.equal(thread.turns.length, 0);
  if (video) {
    await page.locator(".videoFrame").click();
    await page.waitForFunction(
      () => document.querySelector("#videoViewer video").currentTime > 0.01,
    );
    await page.keyboard.press("Escape");
  }
  const final = {
    id: "final",
    type: "agentMessage",
    phase: "final_answer",
    text: '完成\n\n:codex-file-citation{path="預覽 1.png" artifact_kind="image"}',
  };
  complete(final);
  await page.locator(".log a[data-image]", { hasText: "預覽 1.png" }).waitFor();
  thread.turns = [
    { id: "turn", status: "completed", durationMs: 125000, items },
  ];
  send("turn/completed", { turn: thread.turns[0] });
  await page.locator(".livePlan").waitFor({ state: "detached" });
  await page.locator(".log a[data-image]:visible img").waitFor();
  assert.equal(await page.getByText(first).isVisible(), false);
  assert.ok(await page.locator('[data-item-id="gen"] img').isVisible());
  assert.equal(await page.locator(".log .process[open]").count(), 0);
  const summary = page.locator(".log .process > summary");
  assert.equal(await summary.count(), 1);
  await edits.waitFor();
  assert.equal(await edits.locator("strong").innerText(), "已編輯 2 個檔案");
  const rows = edits.locator("li");
  assert.deepEqual(await rows.allInnerTexts(), [
    "docs/設計.md",
    "src/index.js",
  ]);
  const [firstRow, secondRow] = await rows.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().toJSON()),
  );
  assert.equal(firstRow.left, secondRow.left);
  assert.ok(firstRow.bottom <= secondRow.top);
  assert.equal(await page.locator(".process .editedFiles").count(), 0);
  assert.match(await summary.innerText(), /執行過程 · 2\s*分鐘 5\s*秒/);
  assert.equal(await viewed.isVisible(), false);
  await summary.click();
  await viewed.waitFor();
  await page.locator(".process .savedPlan", { hasText: "輸出短片" }).waitFor();
  await page.locator('[data-item-id="view"] img').waitFor();
  await read.waitFor();
  assert.equal(await page.locator(".process .toolPictures img").count(), 1);
  assert.equal(await page.getByText(first).isVisible(), true);
  await summary.click();
  assert.equal(await read.isVisible(), false);
  assert.deepEqual(errors, []);
});

test("commands remain directly visible through plan changes and one history expansion", async (t) => {
  const { page, thread, send, errors } = await setup(t);
  const plan = (step) =>
    send("turn/plan/updated", { plan: [{ step, status: "inProgress" }] });
  const command = (id, command) => ({
    type: "commandExecution",
    id,
    command,
    status: "completed",
    durationMs: 1500,
    aggregatedOutput: "output " + id,
  });
  const items = [
    {
      ...command("a", "cat src/main.js"),
      commandActions: [{ type: "read", path: "src/main.js" }],
    },
    command("b", "git status"),
    command("c", "npm test"),
    command("d", "npm run build"),
  ];
  send("turn/started", { turn: { id: "turn", items: [] } });
  plan("檢查依賴");
  send("item/completed", { item: items[0] });
  send("item/started", {
    item: {
      type: "commandExecution",
      id: "b",
      command: "git status",
      status: "inProgress",
    },
  });
  const actions = page.locator(".log > .activityStep .stepLabel");
  await actions.nth(1).waitFor();
  assert.deepEqual(await actions.allInnerTexts(), [
    "已讀取 main.js",
    "執行指令 git",
  ]);
  assert.equal(await page.locator(".commandGroup").count(), 0);
  await page.locator(".log > .activityStep > summary").first().click();
  const output = page.locator(".log > .activityStep pre").first();
  await output.waitFor();
  assert.equal(await output.innerText(), "cat src/main.js\noutput a");
  plan("驗證專案");
  for (const item of items.slice(1)) send("item/completed", { item });
  await page.locator(".livePlan .current", { hasText: "驗證專案" }).waitFor();
  await actions.nth(3).waitFor();
  const labels = [
    "已讀取 main.js",
    "已執行 git status",
    "已執行 npm test",
    "已執行 npm run build",
  ];
  assert.deepEqual(await actions.allInnerTexts(), labels);
  assert.ok(await output.isVisible());
  thread.turns = [{ id: "turn", status: "completed", durationMs: 8000, items }];
  send("turn/completed", { turn: thread.turns[0] });
  const process = page.locator(".log .process > summary");
  await process.waitFor();
  const rows = page.locator(".log .process > div > .activityStep");
  assert.equal(await rows.first().isVisible(), false);
  await process.click();
  assert.equal(await page.locator(".commandGroup").count(), 0);
  assert.deepEqual(
    await rows.locator(".stepLabel:visible").allInnerTexts(),
    labels,
  );
  await rows.last().locator("summary").click();
  assert.equal(await rows.last().locator("pre").innerText(), "output d");
  await process.click();
  assert.equal(await rows.last().isVisible(), false);
  assert.deepEqual(errors, []);
});

test("after a long steer the completed process stays reachable beside the answer and opens at the first action", async (t) => {
  const { page, thread, send, errors } = await setup(t);
  const user = (id, text) => ({
    id,
    type: "userMessage",
    content: [{ type: "text", text }],
  });
  const items = [
    user("first", "調整對話"),
    {
      id: "before",
      type: "commandExecution",
      command: "pwd",
      status: "completed",
    },
    user("steer", "追加說明\n".repeat(60)),
    {
      id: "after",
      type: "commandExecution",
      command: "npm test",
      status: "completed",
    },
  ];
  send("turn/started", { turn: { id: "turn", items } });
  const log = page.locator(".log");
  await log.locator(".user").nth(1).waitFor();
  await log.evaluate((node) => {
    const box = node.closest(".history");
    box.scrollTop = box.scrollHeight;
  });
  const answer = {
    id: "result",
    type: "agentMessage",
    phase: "final_answer",
    text: "最後的答覆\n\n" + "驗證結果\n\n".repeat(45),
  };
  thread.turns = [
    {
      id: "turn",
      status: "completed",
      durationMs: 652121,
      items: [...items, answer],
    },
  ];
  send("turn/completed", { turn: thread.turns[0] });
  const summary = log.locator(".user + .turnResult > .process > summary");
  await summary.waitFor();
  assert.match(await summary.innerText(), /執行過程 · 10 分鐘 52 秒 · 2 項/);
  const inPanel = (locator) =>
    locator.evaluate((node) => {
      const box = node.closest(".history").getBoundingClientRect();
      const rect = node.getBoundingClientRect();
      return rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
    });
  assert.ok(await inPanel(summary));
  await summary.click();
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const steps = log.locator(".process .activityStep");
  assert.equal(await steps.count(), 2);
  assert.ok(await inPanel(steps.first()));
  assert.match(await steps.first().innerText(), /pwd/);
  assert.match(await steps.last().innerText(), /npm test/);
  await summary.click();
  assert.equal(await steps.first().isVisible(), false);
  assert.deepEqual(errors, []);
});

test("bounded history pages both ways and sending jumps to a single immediate echo", async (t) => {
  const message = (text) => ({
    type: "userMessage",
    content: [{ type: "text", text }],
  });
  const history = Array.from({ length: 45 }, (_, i) => ({
    id: "t" + i,
    status: "completed",
    items: [
      message("Q" + i),
      { type: "agentMessage", phase: "final_answer", text: "A" + i },
    ],
  }));
  const { page, errors, received, send, responses, thread } = await setup(
    t,
    [],
    "/project",
    [],
    history,
  );
  const box = page.locator("article .history");
  const turns = box.locator(".turnAnchor");
  const edge = (top) =>
    box.evaluate((el, top) => {
      el.scrollTop = top ? 0 : el.scrollHeight;
    }, top);
  const span = async (from, to) => {
    await box
      .locator('[data-turn="t' + from + '"]')
      .waitFor({ state: "attached" });
    assert.deepEqual(
      await turns.evaluateAll((nodes) =>
        nodes.map((node) => node.dataset.turn),
      ),
      history.slice(from, to).map((t) => t.id),
    );
  };
  await span(35, 45);
  assert.equal(await box.locator(".newerTurns").isVisible(), false);
  assert.ok(
    !received.some((r) => r.method === "thread/read" && r.params.includeTurns),
  );
  assert.ok(
    !received.some((r) => r.method === "thread/turns/list" && r.params.cursor),
  );
  for (const [from, to] of [
    [25, 45],
    [15, 35],
    [5, 25],
    [0, 15],
  ]) {
    const y = await box.evaluate((el) => {
      el.scrollTop = 0;
      return el.querySelector(".turnAnchor").getBoundingClientRect().top;
    });
    await span(from, to);
    const anchor = await box
      .locator('[data-turn="t' + (to - 10) + '"]')
      .evaluate((el) => el.getBoundingClientRect().top);
    assert.ok(Math.abs(y - anchor) < 2, [from, y, anchor].join(","));
  }
  assert.equal(await box.locator(".olderTurns").isVisible(), false);
  for (const [from, to] of [
    [5, 25],
    [15, 35],
    [25, 45],
  ]) {
    await edge(false);
    await box
      .locator('[data-turn="t' + (to - 1) + '"]')
      .waitFor({ state: "attached" });
    await span(from, to);
  }
  await edge(true);
  await span(15, 35);
  const gate = Promise.withResolvers();
  t.after(() => gate.resolve());
  responses["thread/resume"] = { thread };
  responses["turn/start"] = { turn: { id: "turn" } };
  await page.route("**/api", async (route) => {
    if (route.request().postDataJSON().op === "send") await gate.promise;
    return route.continue();
  });
  const input = page.locator("article .composer textarea");
  await input.fill("Q44");
  await input.press("Enter");
  await box.locator(".outgoing .user").waitFor();
  assert.equal(await input.inputValue(), "");
  assert.equal(
    await box.evaluate(
      (el) => el.scrollHeight - el.scrollTop - el.clientHeight < 2,
    ),
    true,
  );
  assert.equal(await box.getByText("Q44", { exact: true }).count(), 2);
  await input.fill("next draft");
  const sent = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api") && r.request().postDataJSON()?.op === "send",
  );
  gate.resolve();
  assert.ok((await sent).ok());
  send("turn/started", {
    turn: { id: "turn", status: "inProgress", items: [message("Q44")] },
  });
  await box.locator('[data-turn="turn"]').waitFor({ state: "attached" });
  assert.equal(await box.locator(".outgoing .user").count(), 0);
  assert.equal(await box.getByText("Q44", { exact: true }).count(), 2);
  assert.equal(await input.inputValue(), "next draft");
  assert.deepEqual(errors, []);
});

test("chat loading spinner covers first open and paging, then clears on success or failure", async (t) => {
  const { page, thread, errors } = await setup(t);
  thread.turns = Array.from({ length: 11 }, (_, i) => ({
    id: String(i),
    status: "completed",
    items: [{ type: "agentMessage", text: "answer " + i }],
  }));
  const first = Promise.withResolvers();
  const older = Promise.withResolvers();
  t.after(() => {
    first.resolve();
    older.resolve();
  });
  await page.route("**/api", async (route) => {
    const { op, cursor } = route.request().postDataJSON();
    if (op === "read") {
      if (cursor) {
        await older.promise;
        return route.fulfill({ status: 503, body: "offline" });
      }
      await first.promise;
    }
    return route.continue();
  });
  const animation = (el) =>
    el.evaluate((node) => getComputedStyle(node, "::before").animationName);
  await page.reload();
  const loading = page.locator(".messages .loadingTurns");
  await loading.waitFor();
  assert.equal(await loading.textContent(), "載入對話…");
  assert.equal(await animation(loading), "agent-spin");
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await animation(loading), "none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  first.resolve();
  await page.locator(".log").waitFor();
  assert.equal(await loading.count(), 0);
  const more = page.locator(".olderTurns");
  await more.click();
  await page.locator('.olderTurns[aria-busy="true"]').waitFor();
  assert.equal(await animation(more), "agent-spin");
  older.resolve();
  await page.locator('.olderTurns[aria-busy="false"]').waitFor();
  assert.equal(await animation(more), "none");
  assert.equal(await more.isEnabled(), true);
  assert.deepEqual(errors, []);
});

test("session uploads keep documents and video outside the project and support steer and playback", async (t) => {
  const { page, base, errors, send, received, thread, responses, dir } =
    await setup(t);
  responses["thread/resume"] = { thread };
  responses["turn/start"] = { turn: { id: "turn" } };
  const file = page.locator("article input[type=file]");
  const sendFile = async (method) => {
    const done = page.waitForResponse(base + "/api/send-file");
    await page.locator("article [data-action=send]").click();
    const response = await done;
    assert.equal(response.status(), 200, await response.text());
    const input = received.findLast((m) => m.method === method).params.input;
    assert.equal(input.length, 1);
    assert.equal(input[0].type, "text");
    return { type: "userMessage", id: method, content: input };
  };
  const root = dir + "/.codex-manystride/attachments";
  const name = "研討會 #1 & 50%.pdf";
  const buffer = Buffer.from("%PDF-1.7\n\x00\xff\n%%EOF", "latin1");
  await file.setInputFiles({ name, mimeType: "application/pdf", buffer });
  await page.locator("article .attachment", { hasText: name }).waitFor();
  await assert.rejects(fs.stat(root), { code: "ENOENT" });
  await page.locator("article textarea").fill("整理文件");
  const doc = await sendFile("turn/start");
  const text = doc.content[0].text;
  assert.ok(text.endsWith("## My request:\n整理文件"));
  const path = text.split("## " + name + ": ")[1].split("\n")[0];
  assert.ok(path.startsWith(root + "/"));
  assert.deepEqual(await fs.readFile(path), buffer);
  send("turn/started", { turn: { id: "turn", items: [doc] } });
  const link = page.locator(".message.user a.userFile", { hasText: name });
  await link.waitFor();
  assert.doesNotMatch(
    await page.locator(".message.user").first().innerText(),
    /Files mentioned|\.codex-(?:parallel|manystride)/,
  );
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    link.click(),
  ]);
  assert.equal(download.suggestedFilename(), name);
  assert.deepEqual(await fs.readFile(await download.path()), buffer);
  assert.equal(
    (await fetch(base + (await link.getAttribute("href")))).status,
    403,
  );

  // Generate a small real video without checking a binary fixture into Git.
  await page.locator("article textarea").evaluate(async (el) => {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const stream = canvas.captureStream(15);
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
    const blob = new Promise(
      (resolve) => (recorder.ondataavailable = (e) => resolve(e.data)),
    );
    recorder.start();
    for (let i = 0; i < 6; i++) {
      ctx.fillRect(i * 10, 0, 10, 10);
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    recorder.stop();
    const transfer = new DataTransfer();
    transfer.items.add(
      new File([await blob], "實驗.webm", { type: "video/webm" }),
    );
    stream.getTracks().forEach((t) => t.stop());
    el.dispatchEvent(
      new DragEvent("drop", {
        dataTransfer: transfer,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  const waitForVideo = () =>
    page.waitForFunction(
      () => document.querySelector("#videoViewer video")?.videoWidth > 0,
    );
  await page.locator("[data-action=previewUpload]").click();
  await waitForVideo();
  await page.keyboard.press("Escape");
  const movie = await sendFile("turn/steer");
  assert.match(movie.content[0].text, /實驗\.webm/);
  send("item/completed", { item: movie });
  await page.locator("a[data-upload-video]").click();
  await waitForVideo();
  const range = await page.evaluate(async () => {
    const response = await fetch(
      document.querySelector("#videoViewer video").src,
      { headers: { Range: "bytes=1-9" } },
    );
    return [response.status, (await response.arrayBuffer()).byteLength];
  });
  assert.deepEqual(range, [206, 9]);
  assert.deepEqual(errors, []);
});

test("long clipboard text becomes a removable upload separate from the prompt", async (t) => {
  const { page, base, dir, received, responses, thread, send, errors } =
    await setup(t);
  const paste = (input, text) =>
    input.evaluate((el, value) => {
      const data = new DataTransfer();
      data.setData("text/plain", value);
      const event = new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    }, text);
  const lines = "sample\n".repeat(16);
  await page.locator("header [data-action=new]").click();
  assert.equal(await paste(page.locator("#cwd"), lines), false);
  const prompt = page.locator("#prompt");
  assert.equal(await paste(prompt, lines), true);
  assert.equal(await prompt.inputValue(), "");
  const create = page.locator("#body [data-action=create]");
  assert.equal(await create.textContent(), "建立並送出");
  await page.locator("#body .attachment [data-action=clear]").click();
  assert.equal(await create.textContent(), "開啟空白對話");
  await page.keyboard.press("Escape");

  const input = page.locator("article .composer textarea");
  const instruction = "幫我整理這份資料";
  await input.fill(instruction);
  assert.equal(await paste(input, "short"), false);
  const original = "  " + "原始資料🌱".repeat(600) + "\n<test>\n";
  assert.equal(await paste(input, original), true);
  assert.equal(await input.inputValue(), instruction);
  assert.match(
    await page.locator("article .attachment").innerText(),
    /pasted-text\.txt/,
  );
  assert.equal(await paste(input, lines), false);
  await assert.rejects(fs.stat(dir + "/.codex-manystride/attachments"), {
    code: "ENOENT",
  });
  responses["thread/resume"] = { thread };
  responses["turn/start"] = { turn: { id: "turn" } };
  const done = page.waitForResponse(base + "/api/send-file");
  await input.press("Enter");
  assert.equal((await done).status(), 200);
  const content = received.find((m) => m.method === "turn/start").params.input;
  const message = content[0].text;
  assert.ok(message.endsWith("## My request:\n" + instruction));
  assert.doesNotMatch(message, /原始資料/);
  const path = message.match(/^## pasted-text\.txt: (.+)$/m)[1];
  assert.equal(await fs.readFile(path, "utf8"), original);
  send("turn/started", {
    turn: { id: "turn", items: [{ id: "msg", type: "userMessage", content }] },
  });
  await page.locator('.messages .user a[download="pasted-text.txt"]').waitFor();
  assert.equal(
    await page.locator(".messages .userText").textContent(),
    instruction,
  );
  assert.deepEqual(errors, []);
});

test("new session accepts a pasted document alone, cleans rejected sends and blocks invalid uploads", async (t) => {
  const { page, base, dir, received, responses, errors } = await setup(t);
  const root = dir + "/.codex-manystride/attachments";
  const url = base + "/api/send-file";
  const post = (fields, body = "abc", origin = base) =>
    fetch(url, {
      method: "POST",
      headers: { origin, "Content-Type": "application/octet-stream" },
      body:
        JSON.stringify({ op: "send", filename: "sample.md", ...fields }) +
        "\n" +
        body,
    });
  assert.equal((await post({}, "abc", "http://example.org")).status, 403);
  for (const fields of [
    { filename: "../x.pdf" },
    { filename: "..\\x.docx" },
    { filename: "test.exe" },
    { filename: "name\nnotes.txt" },
    { op: "stop" },
    { mock: true },
  ])
    assert.equal((await post(fields)).status, 400);
  assert.equal((await post({}, "")).status, 400);
  await assert.rejects(fs.stat(root), { code: "ENOENT" });

  await page.locator("header [data-action=new]").click();
  await page.locator("#cwd").fill(dir + "/missing");
  await page.locator("#prompt").evaluate((el) => {
    const d = new DataTransfer();
    d.items.add(new File(["# Notes"], "筆記.md", { type: "text/markdown" }));
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: d,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  const create = page.locator("#body [data-action=create]");
  const submit = async () => {
    const done = page.waitForResponse(url);
    await create.click();
    return (await done).status();
  };
  assert.equal(await create.textContent(), "建立並送出");
  assert.equal(await submit(), 400);
  assert.deepEqual(await fs.readdir(root), []);
  assert.match(await page.locator("#body .attachment").innerText(), /筆記.md/);
  await page.locator("#cwd").fill(dir);
  responses["thread/start"] = { thread: { id: "created", cwd: dir } };
  responses["turn/start"] = { turn: { id: "first" } };
  assert.equal(await submit(), 200);
  const start = received.find((m) => m.method === "turn/start").params;
  assert.equal(start.threadId, "created");
  assert.match(start.input[0].text, /筆記\.md/);
  const [id] = await fs.readdir(root);
  assert.equal(
    await fs.readFile(root + "/" + id + "/筆記.md", "utf8"),
    "# Notes",
  );
  assert.deepEqual(errors, []);
});

test("input bubbles fold after 15 visible lines and stay expanded through streaming", async (t) => {
  const { page, thread, send, errors } = await setup(t);
  const user = (id, text) => ({
    id,
    type: "userMessage",
    content: [{ type: "text", text }],
  });
  const lines = Array.from({ length: 16 }, (_, n) => "Line " + (n + 1));
  const items = [
    user("short", lines.slice(0, 15).join("\n")),
    user("wrap", "兩個字".repeat(108)),
    user("long", lines.join("\n")),
  ];
  send("turn/started", { turn: { id: "turn", items } });
  const bubbles = page.locator(".log .user");
  const toggle = bubbles.last().getByRole("button", { name: "展開全文" });
  await toggle.waitFor();
  const height = (i) =>
    bubbles
      .nth(i)
      .locator(".userText")
      .evaluate((el) =>
        Math.round(
          el.clientHeight / parseFloat(getComputedStyle(el).lineHeight),
        ),
      );
  assert.equal(await height(0), 15);
  assert.equal(await height(2), 10);
  assert.equal(await bubbles.locator(".toggleInput:visible").count(), 1);
  await toggle.click();
  assert.equal(await height(2), 16);
  thread.turns = [
    {
      id: "turn",
      status: "completed",
      items: [
        ...items,
        { type: "agentMessage", phase: "final_answer", text: "Done" },
      ],
    },
  ];
  send("turn/completed", { turn: thread.turns[0] });
  await page.locator(".log .message:not(.user)", { hasText: "Done" }).waitFor();
  assert.equal(await height(2), 16);
  await bubbles.last().getByRole("button", { name: "收合" }).click();
  assert.equal(await height(2), 10);
  await page.setViewportSize({ width: 390, height: 810 });
  const wrapped = bubbles.nth(1).locator(".toggleInput");
  await wrapped.waitFor();
  assert.equal(await height(1), 10);
  await page.setViewportSize({ width: 1280, height: 810 });
  await wrapped.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
});

test("long input has a ten-line expandable echo, saved text and separate attachment", async (t) => {
  const { page, dir, received, thread, responses, send, errors, base } =
    await setup(t);
  responses["thread/resume"] = { thread };
  responses["turn/start"] = { turn: { id: "turn" } };
  const input = page.locator("article .composer textarea");
  const hint = page.locator("article .longInputHint");
  const excerpt = "倒數第三行\n<保留格式>\n最後一行 🌟";
  const original =
    "  first line\n" + "測試長文字\n".repeat(6000) + excerpt + "\n\n";
  await input.fill("x".repeat(2001));
  await hint.waitFor();
  assert.match(await hint.innerText(), /input\.txt/);
  await input.fill("short");
  await hint.waitFor({ state: "hidden" });
  await input.evaluate((el, text) => {
    el.value = text;
    el.dispatchEvent(
      new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }),
    );
  }, original);
  const file = page.locator("article input[type=file]");
  const bytes = Buffer.alloc(90000, 0xaf);
  await file.setInputFiles({
    name: "測試.mp4",
    mimeType: "video/mp4",
    buffer: bytes,
  });
  const done = page.waitForResponse(base + "/api/send-input");
  await page.locator("article [data-action=send]").click();
  const echo = page.locator(".outgoing .user");
  await echo.locator(".userInputFile").waitFor();
  const preview = async (bubble) => {
    const clip = bubble.locator(".userText.collapsed");
    await clip.waitFor();
    assert.match(await clip.textContent(), /^  first line/);
    assert.equal(
      await clip.evaluate((el) =>
        Math.round(
          el.clientHeight / parseFloat(getComputedStyle(el).lineHeight),
        ),
      ),
      10,
    );
  };
  await preview(echo);
  await hint.waitFor({ state: "hidden" });
  const response = await done;
  assert.equal(response.status(), 200, await response.text());
  const content = received.find((m) => m.method === "turn/start").params.input;
  const message = content[0].text;
  assert.ok(message.endsWith(excerpt));
  assert.doesNotMatch(message, /first line|測試長文字/);
  const paths = [...message.matchAll(/^## .+?: (\/.+)$/gm)].map((m) => m[1]);
  assert.equal(paths.length, 2);
  assert.equal(await fs.readFile(paths[0], "utf8"), original);
  assert.deepEqual(await fs.readFile(paths[1]), bytes);
  const turn = {
    id: "turn",
    status: "inProgress",
    items: [{ id: "msg", type: "userMessage", content }],
  };
  send("turn/started", { turn });
  const link = page.locator(".messages .userInputFile a");
  await link.waitFor();
  await page.locator(".messages a[data-upload-video]").waitFor();
  assert.equal(await link.innerText(), "input.txt");
  await preview(page.locator(".messages .user"));
  await page.locator(".messages .toggleInput").click();
  await page.locator(".messages .toggleInput[aria-expanded=true]").waitFor();
  assert.equal(
    await page.locator(".messages .userText").textContent(),
    original,
  );
  await page.locator(".messages .toggleInput").click();
  await preview(page.locator(".messages .user"));
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    link.click(),
  ]);
  assert.equal(await fs.readFile(await download.path(), "utf8"), original);
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  await file.setInputFiles({
    name: "a.png",
    mimeType: "image/png",
    buffer: png,
  });
  await page.locator("article .attachment img").waitFor();
  await input.fill("x".repeat(3000));
  const extra = page.waitForResponse(base + "/api/send-input");
  await input.press("Enter");
  assert.equal((await extra).status(), 200);
  const steer = received.find((m) => m.method === "turn/steer").params.input;
  assert.equal(steer[1].url, "data:image/png;base64," + png.toString("base64"));
  assert.ok(steer[0].text.endsWith("…" + "x".repeat(300)));
  thread.turns = [{ ...turn, status: "completed" }];
  send("turn/completed", { turn: thread.turns[0] });
  await page.reload();
  await link.waitFor();
  await preview(page.locator(".messages .user"));
  assert.equal(
    (await fs.readdir(dir + "/.codex-manystride/attachments")).length,
    3,
  );
  assert.deepEqual(errors, []);
});

test("a long first message retries intact after a rejected send and does not need a manual attachment", async (t) => {
  const { page, dir, base, responses, received } = await setup(t);
  const root = dir + "/.codex-manystride/attachments";
  await page.locator("header [data-action=new]").click();
  const prompt = page.locator("#prompt");
  const source = "  first\n" + "物理".repeat(1200) + "\n一\n二\n三\n";
  await prompt.fill(source);
  await page.locator("#body .longInputHint").waitFor();
  const submit = async (cwd) => {
    await page.locator("#cwd").fill(cwd);
    const done = page.waitForResponse(base + "/api/send-input");
    await page.locator("#body [data-action=create]").click();
    return (await done).status();
  };
  assert.equal(await submit(dir + "/missing"), 400);
  assert.equal(await prompt.inputValue(), source);
  assert.deepEqual(await fs.readdir(root), []);
  responses["thread/start"] = { thread: { id: "created", cwd: dir } };
  responses["turn/start"] = { turn: { id: "first" } };
  assert.equal(await submit(dir), 200);
  const text = received.find((m) => m.method === "turn/start").params.input[0]
    .text;
  assert.ok(text.endsWith("一\n二\n三"));
  const paths = await fs.readdir(root);
  assert.equal(paths.length, 1);
  assert.equal(
    await fs.readFile(root + "/" + paths[0] + "/input.txt", "utf8"),
    source,
  );
});

test("GitHub notices stay separate from requests and mark only a viewed version read across tabs", async (t) => {
  const { page, base, errors } = await setup(t);
  let data = {
    status: "update",
    current: "0.0.1",
    latest: "0.1.0",
  };
  await page.context().route("**/api", (route) => {
    if (route.request().postDataJSON().op === "updates") {
      if (data.status === "legacy")
        return route.fulfill({ status: 400, body: "未知操作" });
      return route.fulfill({ json: data });
    }
    return route.continue();
  });
  const other = await page.context().newPage();
  other.setDefaultTimeout(4500);
  const badge = page.locator("#noticeBadge");
  await page.reload();
  await badge.waitFor();
  await other.goto(base);
  await other.locator("#noticeBadge").waitFor();
  await page.bringToFront();
  assert.equal(await page.locator("#badge").textContent(), "");
  assert.equal(await page.locator("dialog[open]").count(), 0);
  await page.locator("#noticeNav").click();
  await page.locator(".updateNotice").waitFor();
  assert.match(
    await page.locator(".updateNotice").textContent(),
    /0\.0\.1 → 0\.1\.0/,
  );
  assert.equal(
    (await page.locator(".updateNotice strong").innerText()).trim(),
    brand.name + " 有新版本可更新",
  );
  assert.equal(
    await page.locator(".updateNotice a").getAttribute("href"),
    "https://github.com/Ann0831/ManyStride/commits/main/",
  );
  await badge.waitFor({ state: "hidden" });
  await other.locator("#noticeBadge").waitFor({ state: "hidden" });
  data = { ...data, latest: "0.1.12345" };
  const checked = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api") && r.request().postDataJSON()?.op === "updates",
  );
  await page.reload();
  await checked;
  await page
    .locator(".openThread, article .log")
    .first()
    .waitFor({ state: "attached" });
  assert.equal(await badge.isVisible(), false);
  await page.locator("#noticeNav").click();
  await page.locator(".updateNotice", { hasText: "0.0.1 → 0.1.12345" }).waitFor();
  assert.equal(await badge.isVisible(), false);
  data = { ...data, latest: "0.2.0" };
  await page.reload();
  await badge.waitFor();
  for (const [status, label] of [
    ["current", "無通知"],
    ["legacy", "請重新啟動 " + brand.name + " 後台以檢查更新。"],
    ["unavailable", "暫時無法檢查更新"],
  ]) {
    data = { status };
    await page.reload();
    await page.locator("#noticeNav").click();
    await page.locator("#noticeList").getByText(label).waitFor();
    if (status === "current")
      assert.equal(await page.locator("#noticeList").innerText(), "無通知");
    if (status === "legacy")
      assert.equal(await page.locator("#noticeList p").innerText(), "無通知");
    assert.equal(await badge.isVisible(), false);
  }
  assert.deepEqual(errors, []);
});
