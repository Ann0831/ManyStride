import { preferenceRoute } from "./preferences-fixture.js";
import brand from "../shared/brand.json" with { type: "json" };
import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openFrontend } from "../backend/frontend-assets.js";

test("workspace and conversations use the available width", async (t) => {
  const frontend = await openFrontend();
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3500);
  let active = ["1"],
    activity,
    items = [],
    requests = [];
  const sent = [],
    answers = [];
  const latest = {
    oldest: "**這是另一則回覆**，附上 [說明文件](https://example.com)",
    2: "**完成**，請看 [文件](https://example.com)",
    9: "舊問題？",
  };
  const data = Array.from({ length: 9 }, (_, index) => index + 1).map((i) => ({
    id: String(i),
    cwd: "/project" + i,
    model: "a",
    reasoningEffort: "high",
    name: "測試 " + i,
    updatedAt: i,
  }));
  const older = [
    {
      ...data[0],
      id: "oldest",
      cwd: "/project1/",
      name: "最舊",
      updatedAt: 0.1,
    },
    { ...data[0], id: "older", name: "較早", updatedAt: 0.5 },
    {
      ...data[0],
      id: "unrelated",
      cwd: "/other/project1",
      name: "同名資料夾",
      updatedAt: 0.4,
    },
  ];
  let progressStream = false;
  const reads = new Set();
  await page.route("**/*", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api") {
      const { op, id, key, refresh, cursor } = route.request().postDataJSON();
      if (op === "read") reads.add(id);
      if (op === "send") {
        sent.push(route.request().postDataJSON());
        return route.fulfill({ json: { id: id || "new-thread" } });
      }
      if (op === "answer") {
        answers.push(route.request().postDataJSON());
        requests = requests.filter((request) => request.id !== key);
        return route.fulfill({ json: {} });
      }
      const json = {
        quota: {
          windows: refresh
            ? [
                { remaining: 15, minutes: 300, resetsAt: null },
                { remaining: 95, minutes: 10080, resetsAt: null },
              ]
            : [
                {
                  remaining: 96,
                  minutes: 10080,
                  resetsAt: Date.now() / 1000 + 3600,
                },
              ],
          checkedAt: Date.now(),
        },
        state: {
          shared: true,
          progressStream,
          owned: [],
          requests,
          active,
          activity,
          latest,
        },
        models: ["a", "b"].map((model) => ({
          model,
          isDefault: model === "a",
          displayName: "Test model " + model,
          defaultReasoningEffort: "medium",
          supportedReasoningEfforts: (model === "a"
            ? ["low", "medium", "high", "xhigh"]
            : ["low", "medium"]
          ).map((reasoningEffort) => ({ reasoningEffort })),
        })),
        live: { id: "current", items },
        list: cursor ? { data: older } : { data, nextCursor: "more" },
        read: {
          ...[...data, ...older].find((t) => t.id === id),
          turns: [
            {
              id: "turn",
              items: [
                {
                  type: "agentMessage",
                  text:
                    "**範例回覆** 和 `程式碼` <img src=x> " +
                    "長文字".repeat(200),
                },
              ],
            },
          ],
        },
      }[op];
      return route.fulfill({ json });
    }
    const asset = frontend(path);
    return asset ? route.fulfill(asset) : route.abort();
  });
  await page.addInitScript(() => {
    // Simulate a connected legacy server that streams commentary only.
    window.EventSource = class {
      readyState = 1;
      close() {}
    };
    localStorage.parallelLanguage = "en";
    localStorage.parallelPins = '["unrelated"]';
  });
  const prefs = await preferenceRoute(t, page, {
    language: "zh-Hant",
    projects: ["/project1"],
  });
  await page.goto("http://parallel.test/");
  const quotaToggle = page.locator(".quota > summary");
  await page.locator("#quota strong").waitFor({ state: "attached" });
  assert.equal(await page.locator("#quota").isVisible(), false);
  assert.equal(await page.locator("#refreshQuota").isVisible(), false);
  await quotaToggle.click();
  await page.locator("#quota", { hasText: "重置" }).waitFor();
  assert.equal(await page.locator("#quota strong").textContent(), "96%");
  await page.locator("#refreshQuota").click();
  await page.locator("#quota .low").waitFor();
  assert.deepEqual(await page.locator("#quota strong").allTextContents(), [
    "15%",
    "95%",
  ]);
  assert.equal(
    await page.locator("#quota .low progress").getAttribute("value"),
    "15",
  );
  await quotaToggle.press("Enter");
  await page.locator("#quota").waitFor({ state: "hidden" });
  async function checkSpinner(selector) {
    const name = await page
      .locator(selector + " .running")
      .evaluate((node) => getComputedStyle(node, "::before").animationName);
    assert.equal(name, "agent-spin");
  }
  await checkSpinner(".card");
  assert.equal(await page.locator(".card").count(), 1);
  assert.deepEqual((await prefs.read()).values.projects, ["/project1"]);
  assert.equal(
    await page.locator("#library .row [data-action=toggle]").count(),
    0,
  );
  assert.equal(await page.locator(".card p").textContent(), "思考中…");
  assert.equal(reads.has("1"), false);
  active = [];
  await page.locator(".card p strong").waitFor();
  assert.equal(await page.locator(".card p strong").textContent(), "範例回覆");
  assert.equal(await page.locator(".card p code").textContent(), "程式碼");
  assert.equal(await page.locator(".card p img").count(), 0);
  active = ["1"];
  await page.locator(".card .running").waitFor();
  assert.equal(await page.locator(".card p").textContent(), "思考中…");
  async function fits(selector, parent) {
    const box = await page.locator(selector).first().boundingBox();
    const outer = await page.locator(parent).first().boundingBox();
    assert.ok(
      box.width >= outer.width - 52 && box.width <= outer.width,
      selector + " " + box.width + " / " + outer.width,
    );
    assert.ok(
      await page.evaluate(
        () =>
          document.body.scrollWidth <= innerWidth &&
          document.querySelector("#view").scrollWidth <=
            document.querySelector("#view").clientWidth,
      ),
    );
  }
  async function checkCards(columns) {
    await fits(".cards", "main");
    const boxes = await page
      .locator(".card")
      .evaluateAll((cards) =>
        cards.map((card) => card.getBoundingClientRect().toJSON()),
      );
    assert.equal(boxes.filter((box) => box.y === boxes[0].y).length, columns);
    for (const box of boxes) {
      const scale = page.viewportSize().width <= 440 ? 1.2 : 1.5;
      assert.ok(box.width >= 260 * scale && box.width <= 360 * scale);
      assert.ok(box.height >= 226 * scale);
      assert.ok(Math.abs(box.width - boxes[0].width) < 1);
    }
  }
  for (const width of [2560, 1440, 390]) {
    await page.setViewportSize({ width, height: 850 });
    await checkCards(1);
    await page.locator(".card .latest").click();
    assert.deepEqual(
      await page.locator(".threadList .name").allTextContents(),
      ["測試 1", "較早", "最舊"],
    );
    await checkCards(width === 390 ? 1 : width === 1440 ? 2 : 3);
    await checkSpinner(".threadCard");
    assert.ok(await page.locator(".projectLabel").isVisible());
    assert.equal(await page.locator(".threadCard time:visible").count(), 3);
    assert.equal(
      await page.locator(".threadCard [data-action=toggle]").count(),
      0,
    );
    assert.equal(
      await page.locator(".threadCard p a").first().textContent(),
      "說明文件",
    );
    await page.locator('.threadCard[data-id="older"] p strong').waitFor();
    await page.locator(".threadCard .replyBubble").first().click();
    await page.waitForSelector(".message");
    assert.equal(await page.title(), "project1 · 測試 1");
    await checkSpinner(".panelTitle");
    assert.equal(
      await page.locator(".activity.running").innerText(),
      "思考中…",
    );
    await fits(".messages", "main");
    await fits(".composer", "main");
    const navigation = page.locator("#crumb");
    const backToProject = navigation.getByRole("button", {
      name: "返回本專案",
    });
    assert.ok(
      await navigation.getByRole("button", { name: "返回工作區" }).isVisible(),
    );
    assert.ok(await backToProject.isVisible());
    assert.ok(
      await navigation.evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
    if (width === 1440) {
      await page.locator('#library [data-id="2"] .name').click();
      assert.equal(await page.title(), "project2 · 測試 2");
      data[1].name = "重新命名 & 測試";
      await page.locator("[data-action=reload]").click();
      await page.waitForFunction(
        () => document.title === "project2 · 重新命名 & 測試",
      );
      data[1].name = "測試 2";
      await page.locator('#library [data-id="oldest"] .name').click();
      assert.equal(await page.title(), "project1 · 最舊");
    }
    await backToProject.click();
    assert.equal(await page.title(), brand.name + " · Workspace");
    assert.equal(
      await page.locator(".projectBanner h1").textContent(),
      "project1",
    );
    assert.equal(await backToProject.count(), 0);
    assert.equal(await page.locator(".threadList .threadCard").count(), 3);
    await page.locator("#crumb [data-action=home]").click();
  }
  await page.setViewportSize({ width: 1920, height: 900 });
  // Check a request made after returning home, not the preceding project poll.
  const homePoll = await page.waitForRequest(
    (r) => r.url().endsWith("/api") && r.postDataJSON().op === "state",
  );
  assert.deepEqual(homePoll.postDataJSON().watch.sort(), [
    "1",
    "older",
    "oldest",
  ]);
  await page.locator(".card h2 button").click();
  await page.locator("header [data-action=new]").click();
  assert.equal(await page.locator("#cwd").inputValue(), "/project1");
  await page.locator("[data-action=close]").click();
  older[0].updatedAt = 20;
  await page.locator("[data-action=reload]").click();
  await page
    .locator(".threadList .threadCard:first-child", { hasText: "最舊" })
    .waitFor();
  await page.locator("#home").click();
  assert.equal(await page.locator(".card").getAttribute("data-id"), "1");
  assert.equal(
    await page.locator(".card .latest").textContent(),
    "目前進度 · 測試 1",
  );
  assert.equal(await page.locator(".tags .running").textContent(), "1 執行中");
  active = [];
  assert.equal(
    await page.locator(".card p strong").textContent(),
    "這是另一則回覆",
  );
  assert.equal(await page.locator(".card .dot").textContent(), "本機紀錄");
  active = ["1"];
  await page.locator('.card[data-id="1"] .running').waitFor();
  requests = [
    {
      id: 9,
      method: "item/fileChange/requestApproval",
      p: { threadId: "older" },
    },
  ];
  await page.locator("#approvalDialog").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".card .waiting").count(), 0);
  assert.equal(await page.locator(".card [data-action=inbox]").count(), 0);
  await page.locator(".card h2 button").click();
  const waiting = page.locator('.threadCard[data-id="older"]');
  await waiting.locator(".waiting").waitFor();
  await waiting.locator("[data-action=inbox]").click();
  await page.locator("#approvalDialog").waitFor();
  requests = [];
  await page.locator("#approvalDialog").waitFor({ state: "hidden" });
  older[0].updatedAt = 0.1;
  await page.locator("[data-action=reload]").click();
  await page
    .locator(".threadList .threadCard:first-child", { hasText: "測試 1" })
    .waitFor();
  await page.locator("#home").click();
  await page.locator("[data-action=sidebar]").click();
  await checkCards(1);
  await page.locator("[data-action=sidebar]").click();
  for (const id of ["2", "3"])
    await page
      .locator(
        '#library [data-project="/project' + id + '"] [data-action=toggle]',
      )
      .click();
  await checkCards(3);
  const cardState = (id, label) =>
    page
      .locator('.card[data-id="' + id + '"] .dot', { hasText: label })
      .waitFor();
  await cardState(1, "思考中…");
  // Return from a session while a longer status can wrap in just one card.
  activity = { 1: { type: "imageView" } };
  await page.setViewportSize({ width: 2020, height: 900 });
  await page.locator('.card[data-id="1"] h2 button').click();
  await page.locator('.threadCard[data-id="1"] .openThread').click();
  await page.locator("#crumb [data-action=home]").click();
  await cardState(1, "正在查看圖片…");
  assert.equal(await page.locator("#view").evaluate((el) => el.scrollTop), 0);
  // A long reply should use the space reserved by its running neighbour.
  // Short replies still need the same footer position, including at larger type.
  await page.locator('.card[data-id="3"] p code').waitFor();
  for (const scale of [1, 1.3, 1.5]) {
    const row = await page.evaluate((scale) => {
      document.documentElement.style.setProperty("--font-scale", scale);
      return [...document.querySelectorAll(".cards .card")].map((card) => {
        const preview = card.querySelector("p");
        return {
          footer: card.lastElementChild.getBoundingClientRect().top,
          lines:
            preview.clientHeight /
            parseFloat(getComputedStyle(preview).lineHeight),
          clamp: Number(getComputedStyle(preview).webkitLineClamp),
        };
      });
    }, scale);
    assert.equal(row.length, 3);
    for (const card of row) {
      assert.ok(Math.abs(card.footer - row[0].footer) < 1, JSON.stringify(row));
      assert.ok(card.lines > 4.9 && card.clamp >= 5, JSON.stringify(row));
    }
  }
  await page.evaluate(() =>
    document.documentElement.style.removeProperty("--font-scale"),
  );
  activity = undefined;
  await page.setViewportSize({ width: 1920, height: 900 });
  items = [
    { type: "agentMessage", phase: "commentary", text: "我會先整理資料。" },
  ];
  await page
    .locator('.card[data-id="1"] p', { hasText: "我會先整理資料。" })
    .waitFor();
  progressStream = true;
  items = [{ type: "imageView", path: "/project1/測試圖.png" }];
  await page
    .locator('.card[data-id="1"] p', { hasText: "查看圖片 測試圖.png" })
    .waitFor();
  items = [{ type: "commandExecution", status: "inProgress" }];
  await cardState(1, "正在執行…");
  progressStream = false;
  active = ["1", "2", "3"];
  activity = {
    1: { type: "agentMessage", phase: "final_answer", hasText: true },
    2: items[0],
    3: null,
  };
  await cardState(1, "正在回覆…");
  await cardState(2, "正在執行…");
  await cardState(3, "思考中…");
  active = ["1"];
  activity = {};
  items = [];
  assert.equal(
    await page.locator('.card[data-id="2"] p strong').textContent(),
    "完成",
  );
  assert.equal(
    await page.locator('.card[data-id="2"] p a').textContent(),
    "文件",
  );
  requests = [1, 2].map((id) => ({
    id,
    method: "item/commandExecution/requestApproval",
    p: { threadId: String(id), command: "npm test" },
  }));
  await cardState(1, "等待批准");
  assert.equal(await page.locator(".card .running").count(), 0);
  const inbox = page.locator("#approvalDialog");
  await inbox.waitFor();
  assert.equal(await inbox.locator(".request").count(), 2);
  await page.keyboard.press("Enter");
  assert.equal(requests.length, 2);
  await page.locator("dialog [data-action=accept]").first().click();
  await page.waitForSelector('dialog .request[data-key="1"]', {
    state: "detached",
  });
  assert.ok(await inbox.isVisible());
  await page.locator("dialog [data-action=accept]").click();
  await inbox.waitFor({ state: "hidden" });
  assert.equal(requests.length, 0);
  await page.locator("[data-action=split]").click();
  await checkSpinner(".panelTitle");
  assert.equal(await page.locator(".activity:visible").count(), 1);
  const first = page.locator('article[data-id="1"]');
  const second = page.locator('article[data-id="2"]');
  assert.equal(await first.locator(".effort").inputValue(), "high");
  await first.locator(".effort").selectOption("xhigh");
  await first.locator("textarea").fill("steer");
  await first.locator("[data-action=send]").click();
  await first.locator("textarea:placeholder-shown").waitFor();
  await first.locator("[data-action=send]:enabled").waitFor();
  assert.equal(sent.at(-1).steer, true);
  assert.equal(sent.at(-1).effort, undefined);
  assert.equal(await second.locator(".effort").inputValue(), "high");
  await second.locator(".model").selectOption("b");
  assert.equal(await second.locator(".effort").inputValue(), "medium");
  assert.equal(await second.locator(".effort option").count(), 2);
  items = [{ type: "agentMessage", phase: "commentary", text: "先檢查" }];
  await first.locator(".liveProgress", { hasText: "先檢查" }).waitFor();
  items[0].text += "依賴套件。";
  await first
    .locator(".liveProgress", { hasText: "先檢查依賴套件。" })
    .waitFor();
  assert.equal(await second.locator(".liveProgress").isVisible(), false);
  items = [
    { type: "commandExecution", command: "npm test", status: "inProgress" },
  ];
  await page.locator(".activity", { hasText: "正在執行…" }).waitFor();
  items = [{ type: "agentMessage", phase: "final_answer", text: "回覆" }];
  await page.locator(".activity", { hasText: "正在回覆…" }).waitFor();
  requests = [{ id: 1, p: { threadId: "1", command: "npm test" } }];
  await page.waitForSelector(".panelTitle .waiting");
  await inbox.waitFor();
  assert.equal(await page.locator(".activity:visible").count(), 0);
  assert.equal(await page.locator(".panelTitle .running").count(), 0);
  requests = [];
  await inbox.waitFor({ state: "hidden" });
  await checkSpinner(".panelTitle");
  active = [];
  await page.waitForSelector(".panelTitle .running", { state: "detached" });
  await page.locator("#home").click();
  await page.locator("[data-action=split]").click();
  assert.equal(await first.locator(".effort").inputValue(), "xhigh");
  await first.locator("textarea").fill("new turn");
  await first.locator("[data-action=send]").click();
  await first.locator("textarea:placeholder-shown").waitFor();
  await first.locator("[data-action=send]:enabled").waitFor();
  assert.equal(sent.at(-1).effort, "xhigh");
  assert.equal(await page.locator(".activity:visible").count(), 0);
  await fits("article:last-child", "main");
  await fits(".composer", "article");
  await page.locator("#home").click();
  for (const { id } of data.slice(3))
    await page
      .locator(
        '#library [data-project="/project' + id + '"] [data-action=toggle]',
      )
      .click();
  for (const [width, columns] of [
    [2560, 5],
    [1920, 3],
    [1440, 2],
    [1024, 1],
    [390, 1],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await checkCards(columns);
  }
  await page.locator("header [data-action=new]").click();
  await page.locator("#cwd").fill("/project1");
  await page.locator("dialog .effort").selectOption("low");
  await page.locator("#prompt").fill("fixture");
  requests = [
    { id: 10, method: "item/fileChange/requestApproval", p: { threadId: "2" } },
  ];
  await inbox.waitFor();
  assert.ok(await inbox.getByText("測試 2").isVisible());
  assert.equal(await page.locator("dialog[open]").count(), 2);
  await inbox.locator('[data-action="decline"]').click();
  await inbox.waitFor({ state: "hidden" });
  assert.equal(await page.locator("#prompt").inputValue(), "fixture");
  await page.locator("[data-action=create]").click();
  await page.locator('article[data-id="new-thread"]').waitFor();
  assert.equal(sent.at(-1).effort, "low");
  assert.equal((await prefs.read()).values.projects.length, 9);
  await page.locator("article textarea").fill("另一個對話的草稿");
  const approval = {
    id: 11,
    method: "item/permissions/requestApproval",
    p: { threadId: "3", permissions: {} },
  };
  requests = [approval];
  await inbox.waitFor();
  await page.keyboard.press("Escape");
  await inbox.waitFor({ state: "hidden" });
  requests = [
    approval,
    {
      id: 12,
      method: "item/tool/requestUserInput",
      p: { threadId: "1", questions: [{ id: "x", question: "回答" }] },
    },
  ];
  await page.locator("#badge", { hasText: "2" }).waitFor({ state: "attached" });
  await inbox.waitFor();
  assert.equal(await inbox.locator(".request").count(), 2);
  assert.equal(await inbox.locator("[data-action=skipQuestion]").count(), 0);
  await inbox.locator("input").fill("保留回答");
  requests.push({ ...approval, id: 13 });
  await inbox.locator('[data-key="13"]').waitFor();
  assert.equal(await inbox.locator("input").inputValue(), "保留回答");
  await inbox.locator("[data-action=closeApprovals]").click();
  assert.equal(
    await page.locator("article textarea").inputValue(),
    "另一個對話的草稿",
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator("aside [data-action=inbox]").click();
  requests = requests.slice(1);
  await inbox.locator('[data-key="11"]').waitFor({ state: "detached" });
  assert.equal(await inbox.locator("input").inputValue(), "保留回答");
  await inbox.locator("[data-action=answer]").click();
  await inbox.locator("input").waitFor({ state: "detached" });
  assert.deepEqual(answers.at(-1).answers, { x: "保留回答" });
  requests = [];
  await inbox.waitFor({ state: "hidden" });
  await page.evaluate(() => {
    window.notices = [];
    window.Notification = class {
      static permission = "default";
      static async requestPermission() {
        return (this.permission = "granted");
      }
      constructor(title) {
        this.title = title;
        window.notices.push(this);
      }
      close() {
        this.closed = true;
      }
    };
    document.hasFocus = () => false;
  });
  await page.locator("aside [data-action=inbox]").click();
  await inbox.getByText("開啟桌面通知").click();
  await inbox.getByText("關閉桌面通知").waitFor();
  await inbox.locator("[data-action=closeApprovals]").click();
  requests = [approval];
  await inbox.waitFor();
  assert.equal(await page.evaluate(() => window.notices.length), 1);
  await page.keyboard.press("Escape");
  await inbox.waitFor({ state: "hidden" });
  await page.evaluate(() => window.notices[0].onclick());
  await inbox.waitFor();
  assert.ok(await page.evaluate(() => window.notices[0].closed));
  requests = [];
  await inbox.waitFor({ state: "hidden" });

  // Plain text, even an explicit question, never creates an input request.
  const before = [sent.length, answers.length];
  const noticeCount = await page.evaluate(() => window.notices.length);
  latest[1] = "Would you like a summary?\n\n1. 摘要\n2. 完整報告";
  latest[2] = "需要我再附上圖表嗎？";
  latest[3] = "請選擇下一步" + "。".repeat(294);
  for (let n = 0; n < 2; n++)
    await page.waitForResponse(
      (r) =>
        r.url().endsWith("/api") && r.request().postDataJSON().op === "state",
    );
  assert.equal(await inbox.isVisible(), false);
  assert.equal(await page.locator("#badge").textContent(), "");
  assert.equal(await page.evaluate(() => window.notices.length), noticeCount);
  assert.deepEqual([sent.length, answers.length], before);
  assert.equal(
    await page.locator("article textarea").inputValue(),
    "另一個對話的草稿",
  );
  active = ["2"];
  await page.locator("#home").click();
  await page
    .locator('.card[data-project="/project1"] [data-action=toggle]')
    .click();
  await page.reload();
  await page.locator('#library [data-id="oldest"]').waitFor();
  assert.equal(await page.locator(".card").count(), 8);
  assert.equal(
    await page.locator('.card[data-project="/project1"]').count(),
    0,
  );
  await page.locator('[data-action="choose"]').first().click();
  await page.locator("#filter").fill("較早");
  assert.equal(await page.locator("#picker .row").count(), 1);
  await page.locator("#picker .name").click();
  await page.locator("#apply").click();
  await page.locator('.card[data-project="/project1"] h2 button').click();
  assert.equal(await page.locator(".threadList .threadCard").count(), 3);
  for (let i = 0; i < 25; i++) {
    older.push({
      ...data[0],
      id: "archive-" + i,
      name: "歷史對話 " + i,
      updatedAt: 0,
    });
  }
  await page.locator("[data-action=reload]").click();
  const lastCard = page.locator('.threadCard[data-id="archive-24"]');
  await lastCard.waitFor({ state: "attached" });
  await page.locator('.threadCard[data-id="archive-0"] p strong').waitFor();
  assert.ok(!reads.has("archive-24"));
  await lastCard.scrollIntoViewIfNeeded();
  await lastCard.locator("p strong").waitFor();
});
