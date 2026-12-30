import { preferenceRoute } from "./preferences-fixture.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openFrontend } from "../backend/frontend-assets.js";
import { createWorkspace } from "../frontend/src/features/workspace/store.js";

test("mock project moves keep the selected set and ignore stale paths", () => {
  const workspace = createWorkspace({
    mockMode: true,
    session: { threads: new Map() },
  });
  const initial = ["/A/Studio", "/B/Studio", "/Atlas"];
  workspace.seedMock(initial);
  assert.equal(workspace.moveProject(initial[0], initial[2]), true);
  assert.deepEqual(workspace.pinnedProjects, [
    "/B/Studio",
    "/Atlas",
    "/A/Studio",
  ]);
  const moved = workspace.pinnedProjects;
  assert.equal(workspace.moveProject("/missing", "/Atlas"), false);
  assert.equal(workspace.moveProject("/Atlas", "/missing"), false);
  assert.equal(workspace.moveProject("/Atlas", "/Atlas"), false);
  assert.equal(workspace.pinnedProjects, moved);
  workspace.beginSelection();
  workspace.applySelection();
  assert.deepEqual(workspace.pinnedProjects, moved);
});

test("dragging workspace projects survives a refresh, persists and never opens the card", async (t) => {
  const frontend = await openFrontend();
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1280, height: 1050 },
    hasTouch: true,
  });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const initial = ["/A/工作 #1", "/B/工作 #1", "/Atlas"];
  const data = initial.map((cwd, i) => ({
    id: String(i),
    cwd,
    name: "Chat " + i,
  }));
  let latest = "First";
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== "/api") {
      const asset = frontend(url.pathname);
      return asset ? route.fulfill(asset) : route.abort();
    }
    const { op, id } = route.request().postDataJSON();
    const replies = {
      models: [],
      list: { data },
      state: {
        active: [],
        owned: [],
        requests: [],
        shared: true,
        epoch: "one",
        latest: { 0: latest, 1: "Second", 2: "Third" },
      },
      read: { ...data[id], turns: [] },
    };
    return route.fulfill({ json: replies[op] ?? {} });
  });
  const prefs = await preferenceRoute(t, page, { projects: initial });
  const cards = page.locator(".card[data-project]");
  const order = () =>
    cards.evaluateAll((list) => list.map((c) => c.dataset.project));
  const center = async (locator) => {
    const { x, y, width, height } = await locator.boundingBox();
    return { x: x + width / 2, y: y + height / 2 };
  };
  const origin = "http://parallel.test/";
  await page.goto(origin);
  const grip = cards.first().locator(".projectGrip");
  await grip.waitFor();
  await cards.first().locator("p", { hasText: "First" }).waitFor();
  const geometry = (card) =>
    card.evaluate((el) => {
      const bounds = el.getBoundingClientRect();
      return [el, ...el.children].map((row) => {
        const rect = row.getBoundingClientRect();
        return [
          rect.left - bounds.left,
          rect.top - bounds.top,
          rect.width,
          rect.height,
        ];
      });
    });
  const original = await geometry(cards.first());
  const start = await center(grip);
  const end = await center(cards.last());
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  const lift = page.locator(".projectLift");
  await page.waitForFunction(
    () => document.querySelector(".projectSlot")?.style.order === "2",
  );
  await cards
    .nth(1)
    .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const lifted = await geometry(lift);
  assert.equal(lifted.length, original.length);
  for (const [i, row] of original.entries())
    for (const [j, value] of row.entries())
      assert.ok(
        Math.abs(value - lifted[i][j]) < 1,
        JSON.stringify({ original, lifted }),
      );
  const closeTo = (a, b) => {
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 2, JSON.stringify({ a, b }));
  };
  closeTo(await center(lift.locator(".projectGrip")), end);
  closeTo(await center(cards.nth(1).locator(".projectGrip")), start);
  closeTo(await center(cards.first()), end);
  assert.deepEqual((await prefs.read()).values.projects, initial);
  latest = "Refreshed";
  await page
    .locator(".projectSlot p", { hasText: latest })
    .waitFor({ state: "attached" });
  assert.equal(await lift.locator("p").textContent(), "First");
  closeTo(await center(cards.nth(1).locator(".projectGrip")), start);
  assert.deepEqual(await order(), initial);
  await page.mouse.up();
  const moved = [initial[1], initial[2], initial[0]];
  assert.deepEqual(await order(), moved);
  assert.equal(page.url(), origin);
  assert.equal(await lift.count(), 0);
  await page.reload();
  await grip.waitFor();
  assert.deepEqual(await order(), moved);
  await page.locator('[data-action="split"]').click();
  assert.deepEqual(
    await page
      .locator("article")
      .evaluateAll((panels) => panels.map((p) => p.dataset.id)),
    ["1", "2", "0"],
  );
  await page.locator("#home").click();
  const workspaceUrl = page.url();

  const preview = cards.first().locator("p");
  const box = await preview.boundingBox();
  await page.mouse.move(box.x + 1, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y + 10, { steps: 5 });
  await page.mouse.up();
  assert.match(await page.evaluate(() => String(getSelection())), /Second/);
  await page.evaluate(() => getSelection().removeAllRanges());
  await preview.dragTo(cards.last(), {
    sourcePosition: { x: box.width - 10, y: box.height - 10 },
  });
  assert.deepEqual(await order(), [initial[2], initial[0], initial[1]]);
  await cards.last().locator(".projectGrip").dragTo(cards.first());
  assert.deepEqual(await order(), moved);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 4 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.deepEqual(await order(), moved);
  assert.equal(await page.locator(".projectLift, .projectSlot").count(), 0);
  closeTo(await center(grip), start);
  await cards.last().locator("h2 button").dragTo(cards.first());
  assert.deepEqual(await order(), initial);
  await grip.press("ArrowRight");
  assert.deepEqual(await order(), [initial[1], initial[0], initial[2]]);
  assert.ok(await cards.nth(1).locator(".projectGrip:focus").count());

  await page.setViewportSize({ width: 390, height: 844 });
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, point) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: point ? [point] : [],
    });
  await touch("touchStart", await center(grip));
  await touch("touchMove", await center(cards.nth(1)));
  await touch("touchEnd");
  assert.deepEqual(await order(), initial);
  await grip.hover();
  await page.mouse.down();
  await page.mouse.move(190, 830, { steps: 5 });
  await page.waitForFunction(
    () => document.querySelector("#view").scrollTop > 0,
  );
  await page.mouse.move(190, 15);
  await page.mouse.up();
  assert.deepEqual(await order(), initial);
  assert.equal(page.url(), workspaceUrl);
  await cards.first().locator("h2 button").click();
  await page.locator(".threadCard").first().waitFor();
  assert.equal(await page.locator(".projectGrip").count(), 0);
  assert.deepEqual(errors, []);
});

async function checkWorkspace(page, url) {
  await page.goto(url);
  await page.waitForSelector("#recent .name");
  await page.locator("#recent [data-action=toggle]").first().click();
  await page.reload();
  await page.waitForSelector(".card");
  await page.locator(".card [data-action=project]").first().click();
  await page.locator(".threadList [data-action=open]").first().click();
  await page.waitForSelector("article .log");
  const href = await page
    .locator("article a[title]")
    .first()
    .getAttribute("href");
  assert.match(href, /^codex:\/\/threads\//);
  return href;
}

test("local workspace and mock interactions", async (t) => {
  const frontend = await openFrontend();
  const origin = "http://parallel.test";
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1260, height: 850 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(6000);
  const click = (a) =>
    page
      .locator('[data-action="' + a + '"]')
      .first()
      .click();
  if (process.env.MANYSTRIDE_TEST_LIVE === "1") {
    const { findWorkspace } = await import("../backend/workspace-port.js");
    const livePort = await findWorkspace();
    assert.ok(livePort, "Start the workspace before running the live test.");
    await preferenceRoute(t, page);
    await checkWorkspace(page, "http://127.0.0.1:" + livePort);
    await page.goto("about:blank");
  }
  let shared = false,
    switchPending = false;
  let active = [],
    requests = [],
    answered = false;
  const data = [1, 2, 3, 4].map((n) => ({
    id: "mock" + n,
    name: ["重構登入流程", "設計元件庫", "更新 API 文件", "修正單元測試"][
      n - 1
    ],
    cwd: n < 3 ? "/Projects/Studio" : "/Projects/Atlas",
    updatedAt: 1797000000 - n,
  }));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname !== "/api") {
      const asset = frontend(url.pathname);
      return asset ? route.fulfill(asset) : route.abort();
    }
    const a = route.request().postDataJSON();
    let json = {};
    if (a.op === "list") json = { data };
    if (a.op === "models") json = [];
    if (a.op === "switchDesktop") {
      switchPending = true;
      json = { phase: "waiting", message: "等待退出" };
    }
    if (a.op === "state")
      json = {
        active,
        requests,
        shared,
        desktop:
          switchPending && !shared
            ? { phase: "waiting", message: "等待退出" }
            : { phase: "idle" },
        owned: shared ? data.map((t) => t.id) : [],
        latest: {},
        cwd: "/Projects",
      };
    if (a.op === "read")
      json = {
        ...data.find((t) => t.id === a.id),
        turns: [
          {
            id: "past",
            items: [
              { type: "agentMessage", phase: "commentary", text: "正在檢查" },
              { type: "reasoning", summary: ["測試摘要"] },
              {
                type: "commandExecution",
                id: "cmd",
                command: "node --version",
                aggregatedOutput: "v26",
              },
              { type: "agentMessage", text: "完成 **測試**" },
            ],
          },
        ],
      };
    if (a.op === "send") {
      active.push(a.id);
      if (active.length === 1)
        requests = [{ id: 1, p: { threadId: a.id, command: "npm test" } }];
    }
    if (a.op === "live")
      json = { id: "turn", items: [{ type: "agentMessage", text: "執行中" }] };
    if (a.op === "answer") {
      answered = a.decision === "accept";
      requests = [];
    }
    if (a.op === "stop") active = active.filter((i) => i !== a.id);
    await route.fulfill({ json });
  });
  const prefs = await preferenceRoute(t, page);
  assert.equal(await checkWorkspace(page, origin), "codex://threads/mock1");
  await page.locator("#home").click();
  await prefs.update([
    { key: "projects", previous: ["/Projects/Studio"], value: [] },
  ]);
  await page.reload();
  await page.waitForSelector("#recent .name");
  await click("choose");
  assert.equal(await page.locator("#picker .name").count(), 2);
  for (const i of [0, 1]) await page.locator("#picker .name").nth(i).click();
  await click("apply");
  await click("split");
  assert.equal(await page.locator("article").count(), 2);
  const first = page.locator("article").first();
  await first.locator(".process > summary").click();
  for (const text of ["正在檢查", "測試摘要", "node --version"])
    assert.ok(await first.getByText(text).isVisible());
  await first.locator(".process > summary").click();
  for (const panel of await page.locator("article").all()) {
    for (const text of ["正在檢查", "測試摘要", "node --version"])
      assert.equal(await panel.getByText(text).isVisible(), false);
    assert.ok(await panel.locator(".log strong").isVisible());
  }
  await first.locator("textarea").fill("保留草稿");
  await first.locator("[data-action=send]").click();
  await page.locator("dialog [data-action=switchDesktop]").click();
  await page.waitForSelector("[data-action=cancelSwitch]");
  assert.equal(active.length, 0);
  shared = true;
  await page.waitForSelector("#desktopNotice", { state: "hidden" });
  assert.equal(await first.locator("textarea").inputValue(), "保留草稿");
  assert.equal(active.length, 0);
  for (const el of await page.locator("article").all()) {
    await el.locator("textarea").fill("test");
    await el.locator("[data-action=send]").click();
    if (!answered) {
      await page.locator("#approvalDialog [data-action=accept]").click();
      await page.locator("#approvalDialog").waitFor({ state: "hidden" });
    }
    await el.locator("textarea:placeholder-shown").waitFor();
    await el.locator("[data-action=send]:enabled").waitFor();
  }
  await page.waitForSelector("article [data-action=stop]");
  assert.equal(active.length, 2);
  assert.ok(answered);
  await click("stop");
  await page.waitForTimeout(500);
  assert.equal(active.length, 1);
  await click("home");
  await page.locator(".card [data-action=toggle]").first().click();
  assert.equal(await page.locator(".card").count(), 1);
  assert.deepEqual(errors, []);
});
