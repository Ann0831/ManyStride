import { testEnv, preferencesAt } from "./preferences-fixture.js";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright-core";

const mockSkills = async (base) =>
  (await preferencesAt(base, undefined, true)).skills;
async function setSkills(page, base, skills) {
  const loaded = page.waitForResponse(
    async (response) =>
      response.url() === base + "/api" &&
      response.request().postDataJSON().op === "preferences/read" &&
      isDeepStrictEqual((await response.json()).values.skills, skills),
  );
  await preferencesAt(base, { skills }, true);
  await loaded;
}

async function setup(t) {
  const server = spawn(
    process.execPath,
    ["backend/server.js", "--port=0", "--mock"],
    {
      env: testEnv(t),
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  t.after(() => server.kill());
  const base = await Promise.race([
    once(server.stdout, "data").then(([chunk]) => chunk.toString().trim()),
    once(server, "exit").then(() => {
      throw Error("Mock server stopped");
    }),
  ]);
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    timeout: 15000,
  });
  t.after(() => browser.close());
  const context = await browser.newContext();
  const page = await context.newPage();
  await preferencesAt(base, { language: "zh-Hant" }, true);
  await page.addInitScript(() => (localStorage.parallelLanguage ??= "en"));
  page.setDefaultTimeout(5000);
  const errors = [],
    calls = [];
  page.context().on("page", (tab) => {
    tab.setDefaultTimeout(5000);
    tab.on("pageerror", (error) => errors.push(error.message));
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return { page, base, errors, calls };
}

test("same-tab project and chat links survive reload and browser history traversal", async (t) => {
  const { page, base, errors } = await setup(t);
  const dir = "/Studio/山徑日記";
  const projectUrl = base + "/#/projects/" + encodeURIComponent(dir);
  const chatUrl = (id) => base + "/#/sessions/" + encodeURIComponent(id);
  const panel = (id) => page.locator('article[data-id="' + id + '"]');
  const sidebar = (id) => page.locator('#library [data-id="' + id + '"] .name');
  await page.goto(base);
  await page.locator('.card[data-project="' + dir + '"] h2 button').click();
  assert.equal(page.url(), projectUrl);
  const cards = page.locator(".threadCard");
  const first = await cards.first().getAttribute("data-id");
  const second = await cards.nth(1).getAttribute("data-id");
  await cards.first().locator(".openThread").click();
  assert.equal(page.url(), chatUrl(first));
  await panel(first).locator("textarea").fill("keep this in memory");
  await sidebar(second).click();
  assert.equal(page.url(), chatUrl(second));
  await sidebar(second).click();
  await page.goBack();
  assert.equal(
    await panel(first).locator("textarea").inputValue(),
    "keep this in memory",
  );
  await page.goBack();
  await cards.first().waitFor();
  assert.equal(page.url(), projectUrl);
  await page.goBack();
  await page.locator(".tags").waitFor();
  assert.equal(page.url(), base + "/");
  await page.goForward();
  await cards.first().waitFor();
  await page.goForward();
  await panel(first).waitFor();
  await page.goForward();
  await panel(second).waitFor();
  await page.reload();
  await panel(second).locator(".log").waitFor({ state: "attached" });
  assert.equal(page.url(), chatUrl(second));
  await page.locator(".brand span").click();
  await page.locator(".overview .tags").waitFor();
  assert.equal(page.url(), base + "/");
  assert.deepEqual(errors, []);
});

test("session categories, filters and creating chats without sending a blank turn", async (t) => {
  const { page, base, errors, calls } = await setup(t);
  let rejectSend = false;
  const firstSend = Promise.withResolvers();
  await page.route("**/api", (route) => {
    const body = route.request().postDataJSON();
    calls.push(body);
    if (rejectSend && body.op === "send")
      return route.fulfill({ status: 400, body: "Test error" });
    if (body.op === "send")
      return firstSend.promise.then(() => route.continue());
    return route.continue();
  });
  await page.goto(base);
  const project = page.locator('.card[data-project="/Studio/山徑日記"]');
  const cards = page.locator(".threadCard");
  const open = page.locator(".threadSummary [data-action=new]");
  const kind = page.locator("article .sessionCategory");
  const filter = (name) => page.locator('[data-filter="' + name + '"]').click();
  const back = () => page.locator("#crumb [data-action=project]").click();
  await project.click();
  await cards.first().waitFor();
  const n = await cards.count();
  assert.ok(n > 1);
  const oldId = await cards.first().getAttribute("data-id");
  await cards.first().locator(".sessionCategory").selectOption("long");
  await filter("normal");
  assert.equal(await cards.count(), n - 1);
  await filter("long");
  assert.equal(await cards.count(), 1);
  await page.reload();
  await cards.first().waitFor();
  await filter("long");
  assert.equal(await cards.first().getAttribute("data-id"), oldId);
  await cards.first().locator("h2 button").click();
  await page.locator("article textarea").fill("unsent");
  await kind.selectOption("normal");
  assert.equal(await page.locator("article textarea").inputValue(), "unsent");
  await back();
  assert.equal(await cards.count(), 0);
  await open.click();
  assert.equal(await page.locator("#cwd").inputValue(), "/Studio/山徑日記");
  assert.equal(
    await page.locator("#body .sessionCategory").inputValue(),
    "long",
  );
  await page.locator("#body .effort").selectOption("high");
  await page.getByRole("button", { name: "開啟空白對話" }).click();
  await page.locator("article [data-action=discardDraft]").waitFor();
  assert.equal(
    page.url(),
    base + "/#/projects/" + encodeURIComponent("/Studio/山徑日記"),
  );
  await page
    .locator(".panelTitle [data-action=open]")
    .click({ button: "middle" });
  await page.locator("#toast", { hasText: "送出第一則訊息" }).waitFor();
  assert.equal(page.context().pages().length, 1);
  await back();
  await page.locator("[data-action=reload]").click();
  await cards.first().locator("h2 button").click();
  assert.equal(await kind.inputValue(), "long");
  assert.equal(calls.filter((c) => c.op === "send").length, 0);
  rejectSend = true;
  await page.locator("article textarea").fill("session test");
  await page.locator("[data-action=send]").click();
  await page.getByText("Test error").waitFor();
  assert.equal(
    await page.locator("article textarea").inputValue(),
    "session test",
  );
  rejectSend = false;
  await page.locator("[data-action=send]").click();
  await page.locator("article textarea").fill("next prompt");
  firstSend.resolve();
  await page.locator("article a[data-mock-desktop]").waitFor();
  assert.equal(
    await page.locator("article textarea").inputValue(),
    "next prompt",
  );
  const sent = calls.filter((c) => c.op === "send").at(-1);
  assert.equal(sent.id, undefined);
  assert.equal(sent.effort, "high");
  assert.equal(sent.cwd, "/Studio/山徑日記");
  assert.ok(!JSON.stringify(calls).includes("draft:"));
  const newId = await page.locator("article").getAttribute("data-id");
  assert.equal(page.url(), base + "/#/sessions/" + encodeURIComponent(newId));
  await page.reload();
  assert.equal(await page.locator("article").getAttribute("data-id"), newId);
  await back();
  await filter("long");
  assert.equal(await cards.count(), 1);
  assert.equal(await cards.first().getAttribute("data-id"), newId);
  await page.locator("#settingsNav").click();
  await page.locator("#language").selectOption("en");
  await page.locator("[data-action=backFromSettings]").click();
  await page.setViewportSize({ width: 390, height: 845 });
  await open.click();
  await page.locator("#body .sessionCategory").selectOption("normal");
  await page.locator("#prompt").fill("regular chat");
  await page.getByRole("button", { name: "Create and send" }).click();
  await page.locator("article a[data-mock-desktop]").waitFor();
  assert.equal(await kind.inputValue(), "normal");
  assert.ok(
    await page
      .locator(".panelTitle")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await back();
  assert.equal(await cards.count(), n + 1);
  assert.ok(
    await page
      .locator("#view")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  assert.deepEqual(errors, []);
});

test("composer distinguishes current Persistent mode from category and next-turn effort", async (t) => {
  const { page, base, errors } = await setup(t);
  await page.goto(base);
  await page.locator('.card[data-project="/Studio/山徑日記"]').click();
  await page.locator(".openThread").first().click();
  const composer = page.locator(".composer");
  const badge = composer.locator(".modeBadge");
  const effort = composer.locator(".effort");
  const input = composer.locator("textarea");
  await page.locator("article .log").waitFor();
  await input.fill("風速");
  await page.locator("article .sessionCategory").selectOption("long");
  assert.equal(await badge.innerText(), "一般模式");
  const color = () =>
    badge.evaluate((el) => getComputedStyle(el).backgroundColor);
  const regular = await color();
  await effort.selectOption("persistent");
  assert.equal(await badge.innerText(), "Persistent");
  assert.notEqual(await color(), regular);
  await page.locator("article .sessionCategory").selectOption("normal");
  assert.equal(await composer.getAttribute("data-mode"), "persistent");
  await composer.locator("[data-action=send]").click();
  await badge.filter({ hasText: "本輪 · Persistent" }).waitFor();
  await effort.selectOption("high");
  assert.equal(await badge.innerText(), "本輪 · Persistent");
  await page.locator("#settingsNav").click();
  await page.locator("#language").selectOption("en");
  await page.locator("[data-action=backFromSettings]").click();
  await badge.filter({ hasText: "Current · Persistent" }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await composer.evaluate((el) => el.scrollWidth <= el.clientWidth));
  const send = await composer.locator("[data-action=send]").boundingBox();
  const marker = await badge.boundingBox();
  assert.ok(marker.x + marker.width <= send.x);
  await composer.locator("[data-action=stop]").click();
  await badge.filter({ hasText: "Regular" }).waitFor();
  assert.equal(await effort.inputValue(), "high");
  assert.equal(await composer.getAttribute("data-mode"), "normal");
  assert.deepEqual(errors, []);
});

test("long-session instructions open separately, persist by ID and attach only by choice", async (t) => {
  const { page, base, errors, calls } = await setup(t);
  page.context().on("request", (req) => {
    if (req.url() === base + "/api" && req.postDataJSON().op === "send")
      calls.push(req.postDataJSON());
  });
  await page.goto(base);
  await page.locator('.card[data-project="/Studio/山徑日記"]').click();
  const cards = page.locator(".threadCard");
  assert.equal(await page.locator(".rulesLink").count(), 0);
  const first = cards.first();
  const id = await first.getAttribute("data-id");
  const launch = async (el) => {
    const promise = page.context().waitForEvent("page", { timeout: 5000 });
    await el.locator(".rulesLink").click();
    const tab = await promise;
    await tab.locator("#ruleForm").waitFor();
    return tab;
  };
  await first.locator(".sessionCategory").selectOption("long");
  const editor = await launch(first);
  assert.equal(editor.url(), base + "/#/sessions/" + id + "/principles");
  assert.equal(await editor.locator("#ruleForm textarea").count(), 6);
  assert.equal(await page.locator("article").count(), 0);
  const outcome = editor.locator('[name="outcome"]');
  const goal = "只修改指定檔案\n</textarea><b>驗收</b>";
  await outcome.fill(goal);
  await editor.locator("#settingsNav").click();
  await editor.locator("#language").selectOption("en");
  await editor.locator("[data-action=backFromSettings]").click();
  assert.equal(await outcome.inputValue(), goal);
  const save = editor.locator("#ruleForm [type=submit]");
  await save.click();
  await editor
    .locator("#ruleForm [role=status]", { hasText: "Saved on this computer" })
    .waitFor();
  await editor.reload();
  assert.equal(await outcome.inputValue(), goal);
  await first.locator("h2 button").click();
  const composer = page.locator("article textarea");
  await composer.fill("still here");
  const second = await launch(page.locator("article"));
  assert.equal(await second.locator('[name="outcome"]').inputValue(), goal);
  assert.equal(await composer.inputValue(), "still here");
  assert.equal(calls.length, 0);
  await page.locator("[data-action=send]").click();
  await page.locator("article [data-action=stop]").waitFor();
  assert.equal(calls[0].text, "still here");
  await editor.locator("[name=attach]").check();
  await save.click();
  await page.locator("article .rulesLink.attached").waitFor();
  await second.locator("[name=attach]:checked").waitFor();
  await page.locator("article [data-action=stop]").waitFor();
  await composer.fill("steer only");
  await page.locator("[data-action=send]").click();
  await page.waitForFunction(
    () => document.querySelector("article textarea").value === "",
  );
  await page.locator("article [data-action=send]:enabled").waitFor();
  assert.equal(calls.at(-1).steer, true);
  assert.equal(calls.at(-1).text, "steer only");
  editor.once("dialog", (dialog) => dialog.accept());
  await editor.locator("#clearRules").click();
  await second.locator("[name=attach]:not(:checked)").waitFor();
  assert.equal(await outcome.inputValue(), "");
  assert.equal(await second.locator("[name=outcome]").inputValue(), "");
  await editor.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await editor
      .locator("#view")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await page.locator("#crumb [data-action=project]").click();
  await cards.nth(1).locator(".sessionCategory").selectOption("long");
  const other = await launch(cards.nth(1));
  assert.equal(await other.locator('[name="outcome"]').inputValue(), "");
  await page.locator(".threadSummary [data-action=new]").click();
  await page.locator("#body .sessionCategory").selectOption("long");
  await page.locator("[data-action=create]").click();
  const draft = await launch(page.locator("article"));
  await draft.locator("[name=outcome]").fill("verify everything");
  await draft.locator("[name=attach]").check();
  await draft.locator("[type=submit]").click();
  await composer.fill("go");
  await page.locator("[data-action=send]").click();
  await page.locator("article a[data-mock-desktop]").waitFor();
  const real = await page.locator("article").getAttribute("data-id");
  await draft.waitForURL(base + "/#/sessions/" + real + "/principles");
  assert.match(calls.at(-1).text, /^go\n.*verify everything/s);
  assert.ok(!calls.at(-1).text.includes(goal));
  await draft.reload();
  assert.equal(
    await draft.locator("[name=outcome]").inputValue(),
    "verify everything",
  );
  assert.deepEqual(errors, []);
});

function observeSends(page, base, calls) {
  page.context().on("request", (req) => {
    if (req.url() === base + "/api" && req.postDataJSON().op === "send")
      calls.push(req.postDataJSON());
  });
}
test("Skills use the workspace URL, sync across existing tabs and apply to every chat in a project", async (t) => {
  const { page, base, errors, calls } = await setup(t);
  observeSends(page, base, calls);
  await page.goto(base);
  await page.locator('.card[data-project="/Studio/山徑日記"]').click();
  const cards = page.locator(".threadCard");
  const id = await cards.first().getAttribute("data-id");
  const other = await cards.nth(1).getAttribute("data-id");
  await cards.first().locator("h2 button").click();
  const input = page.locator("article .composer textarea");
  const button = page.locator("article .skillButton");
  await input.fill("保持草稿");
  assert.equal(await page.locator("#skillNav").innerText(), "Skills");
  await page.locator("#skillNav").click();
  assert.equal(await page.locator(".skillPage h1").innerText(), "Skills");
  assert.equal(page.url(), base + "/");
  assert.equal(page.context().pages().length, 1);
  await page.locator("#crumb [data-action=backFromSkills]").click();
  assert.equal(await input.inputValue(), "保持草稿");
  const manager = await page.context().newPage();
  await manager.goto(base);
  await manager.locator("#skillNav").click();
  await manager.locator("#addSkill").click();
  assert.equal(manager.url(), base + "/");
  assert.equal(await manager.locator("#skillForm [name=category]").count(), 0);
  assert.equal(
    await manager.locator("#skillBodyLabel").innerText(),
    "Skill 指示",
  );
  const name = "專欄 <範例>";
  const body = "保留段落\n</textarea><b>引用</b>";
  assert.equal(await manager.locator("[name=nativeName]").count(), 0);
  await manager.locator("[name=skillName]").fill(name);
  await manager.locator("[name=description]").fill("為專欄改稿時");
  await manager.locator("[name=instructions]").fill(body);
  const save = manager.locator("#skillForm [type=submit]");
  assert.equal(await manager.locator("#skillTargets").count(), 0);
  assert.equal(await manager.locator("#addSkillProject").isVisible(), false);
  await manager.locator("#settingsNav").click();
  await manager.locator("#language").selectOption("en");
  await manager.locator("[data-action=backFromSettings]").click();
  assert.equal(
    await manager.locator("#skillBodyLabel").innerText(),
    "Skill instructions",
  );
  assert.equal(await manager.locator("[name=instructions]").inputValue(), body);
  assert.equal(
    await manager.locator("[name=description]").inputValue(),
    "為專欄改稿時",
  );
  await save.click();
  await page.locator("#crumb [data-action=project]").click();
  await page.locator(".threadSummary .projectSkillButton").click();
  await page
    .locator("#body .skillOptions label")
    .filter({ hasText: name })
    .click();
  await page.locator("#applySkills").click();
  await page.locator('.threadCard[data-id="' + id + '"] h2 button').click();
  await button.click();
  await page
    .locator("#sessionSkills")
    .getByText("No skills are assigned specifically to this project.")
    .waitFor();
  assert.equal(await page.locator("#sessionSkills").getByText(name).count(), 0);
  assert.equal(await page.locator("#sessionSkills button").count(), 0);
  await page.keyboard.press("Escape");
  assert.equal(await input.inputValue(), "保持草稿");
  await manager.reload();
  await manager.locator("#skillNav").click();
  await manager.locator("#skillList button").filter({ hasText: name }).click();
  assert.equal(
    await manager.locator("[name=description]").inputValue(),
    "為專欄改稿時",
  );
  const label = manager.locator('#skillList [aria-pressed="true"] small');
  assert.equal(await label.innerText(), "All projects · Personal");
  assert.doesNotMatch(
    await manager.locator("#skillForm").innerText(),
    /Assign to chats/,
  );
  // Saving in the manager preserves this chat's pin from the other tab.
  await manager.locator("[name=instructions]").fill(body + "!");
  await save.click();
  await manager.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await manager
      .locator("#view")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  assert.equal(calls.length, 0);
  await page.locator("[data-action=send]").click();
  await page.locator("article [data-action=stop]").waitFor();
  assert.equal(calls[0].text, "保持草稿");
  assert.deepEqual(calls[0].skills, [
    (await mockSkills(base)).find((s) => s.name === name).id,
  ]);
  await input.fill("請精簡");
  await page.locator("[data-action=send]").click();
  await page.waitForFunction(
    () => document.querySelector("article textarea").value === "",
  );
  await page.locator("article [data-action=send]:enabled").waitFor();
  assert.equal(calls.at(-1).steer, true);
  assert.equal(calls.at(-1).text, "請精簡");
  assert.equal(calls.at(-1).skills, undefined);
  await page.locator("#crumb [data-action=project]").click();
  await page.locator('.threadCard[data-id="' + other + '"] h2 button').click();
  await input.fill("普通訊息");
  await page.locator("[data-action=send]").click();
  await page.locator("article [data-action=stop]").waitFor();
  assert.equal(calls.at(-1).text, "普通訊息");
  assert.deepEqual(calls.at(-1).skills, calls[0].skills);
  assert.equal(calls.at(-1).skillProject, "/Studio/山徑日記");
  await button.click();
  await page
    .locator("#sessionSkills")
    .getByText("No skills are assigned specifically to this project.")
    .waitFor();
  assert.equal(await page.locator("#sessionSkills").getByText(name).count(), 0);
  assert.equal(await page.locator("#sessionSkills button").count(), 0);
  await page.keyboard.press("Escape");
  manager.once("dialog", (d) => d.accept());
  await manager.locator("#deleteSkill").click();
  await page.locator("#crumb [data-action=project]").click();
  await page.locator(".threadSummary .projectSkillButton").click();
  assert.equal(
    await page.locator("#body .skillOptions label", { hasText: name }).count(),
    0,
  );
  assert.deepEqual(errors, []);
});
test("Skills fill the view and keep a scrollable library separate from drafts", async (t) => {
  const { page, base, errors } = await setup(t);
  await page.setViewportSize({ width: 2180, height: 900 });
  await page.goto(base);
  await page.locator("#skillNav").click();
  const list = page.locator("#skillList");
  const search = page.locator("#findSkill");
  const toggle = page.locator("#toggleSkillList");
  const body = page.locator("#skillForm textarea");
  await list.locator("button").nth(8).waitFor();
  const view = await page.locator("#view").boundingBox();
  assert.deepEqual(await page.locator(".skillPage").boundingBox(), view);
  const form = await page.locator("#skillForm").boundingBox();
  const sidebar = await page.locator("#skillLibrary").boundingBox();
  assert.equal(sidebar.x + sidebar.width, form.x);
  assert.equal(form.x + form.width, view.x + view.width);
  const footer = await page.locator(".skillFooter").boundingBox();
  assert.equal(footer.y + footer.height, view.y + view.height);
  await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
  assert.ok(await list.evaluate((el) => el.scrollTop > 0));
  assert.deepEqual(await page.locator(".skillFooter").boundingBox(), footer);
  await search.fill("no-such-skill");
  await page.locator("#noSkillResults").waitFor();
  await search.fill("科普解說");
  assert.match(await page.locator("#skillTotal").innerText(), /^1 \/ /);
  await list.locator("button:visible").click();
  await body.fill("保留草稿");
  await toggle.click();
  assert.equal(await list.isVisible(), false);
  assert.equal(
    (await page.locator("#skillForm").boundingBox()).width,
    view.width,
  );
  await toggle.click();
  assert.equal(await search.inputValue(), "科普解說");
  assert.equal(await body.inputValue(), "保留草稿");
  await page.setViewportSize({ width: 390, height: 844 });
  await list.waitFor({ state: "hidden" });
  await toggle.click();
  assert.equal(await body.isVisible(), false);
  await list.locator("button:visible").click();
  assert.equal(await list.isVisible(), false);
  assert.equal(await body.inputValue(), "保留草稿");
  assert.deepEqual(errors, []);
});
test("legacy Skills retain instructions and assignments without a text category", async (t) => {
  const { page, base, errors, calls } = await setup(t);
  observeSends(page, base, calls);
  await page.goto(base);
  await page.locator('.card[data-project="/Studio/山徑日記"]').click();
  const id = await page.locator(".threadCard").first().getAttribute("data-id");
  const legacy = {
    id: "legacy",
    name: "舊範本",
    body: "記得舉例",
    sessions: [id],
  };
  const older = { ...legacy, id: "older", name: "舊版", sessions: [] };
  await setSkills(page, base, [{ ...legacy, category: "text" }, older]);
  await page.locator("header [data-action=new]").click();
  await page.locator("#prompt").fill("草稿測試");
  await page.locator(".newSkills summary").click();
  const selection = page.locator("#body .skillOptions input[value=legacy]");
  assert.equal(
    await page
      .locator("#body .skillOptions label:has(input[value=legacy]) .skillType")
      .innerText(),
    "全部專案 · 個人",
  );
  await selection.check();
  await page.locator("#body .skillManage").click();
  assert.equal(
    page.url(),
    base + "/#/projects/" + encodeURIComponent("/Studio/山徑日記"),
  );
  assert.equal(page.context().pages().length, 1);
  const editor = page.locator("#skillDialog[open]");
  assert.equal(await editor.locator("[name=category]").count(), 0);
  assert.equal(
    await editor.locator("[name=instructions]").inputValue(),
    legacy.body,
  );
  assert.equal(await editor.locator("#skillTargets").count(), 0);
  await editor.locator("[type=submit]").click();
  await editor.locator("#skillForm:not([inert])").waitFor();
  const [saved, unchanged] = await mockSkills(base);
  assert.ok(Number.isFinite(saved.updatedAt));
  assert.deepEqual(saved, {
    ...legacy,
    nativeName: "舊範本",
    updatedAt: saved.updatedAt,
  });
  assert.deepEqual(unchanged, older);
  await editor.locator("#closeSkills").click();
  await editor.waitFor({ state: "hidden" });
  assert.equal(await page.locator("#prompt").inputValue(), "草稿測試");
  assert.ok(await selection.isChecked());
  assert.equal(calls.length, 0);
  assert.deepEqual(errors, []);
});
test("a skill description is opt-in for new conversations and independent of pins", async (t) => {
  const { page, base, errors, calls } = await setup(t);
  observeSends(page, base, calls);
  await page.goto(base);
  await page.locator('.card[data-project="/Studio/山徑日記"]').click();
  await page.locator("header [data-action=new]").click();
  await page.locator("#body [data-action=create]").click();
  await page.locator("article [data-action=discardDraft]").waitFor();
  const manager = await page.context().newPage();
  await manager.goto(base);
  await manager.locator("#skillNav").click();
  await manager.locator("#addSkill").click();
  await manager.locator("[name=skillName]").fill("摘要測試");
  await manager.locator("[name=instructions]").fill("不要傳送這段指示");
  const option = manager.locator("#skillIncludeDescription");
  const save = manager.locator("#skillForm [type=submit]");
  assert.equal(await option.isChecked(), false);
  await option.check();
  await save.click();
  const row = manager.locator("#skillList button", { hasText: "摘要測試" });
  await row.waitFor();
  await manager.reload();
  await manager.locator("#skillNav").click();
  await row.click();
  assert.ok(await option.isChecked());
  const id = (await mockSkills(base)).find((s) => s.includeDescription).id;
  await page.locator("article textarea").fill("草稿第一輪");
  await page.locator("[data-action=send]").click();
  await page.locator("article a[data-mock-desktop]").waitFor();
  assert.deepEqual(calls[0].skillDescriptionIds, [id]);
  assert.equal(calls[0].skills, undefined);
  assert.equal(calls[0].text, "草稿第一輪");
  await option.uncheck();
  await save.click();
  await page.locator("#crumb [data-action=project]").click();
  await page.locator("header [data-action=new]").click();
  await page.locator("#prompt").fill("不用描述");
  await page.locator("#body [data-action=create]").click();
  await page.locator("article a[data-mock-desktop]").waitFor();
  assert.equal(calls[1].skillDescriptionIds, undefined);
  assert.deepEqual(errors, []);
});

test("project skills apply to a first turn, carry into drafts, and can be detached", async (t) => {
  const { page, base, errors, calls } = await setup(t);
  observeSends(page, base, calls);
  await page.goto(base);
  await page.locator('.card[data-project="/Studio/山徑日記"]').click();
  for (const blank of [true, false]) {
    await page.locator("header [data-action=new]").click();
    await page.locator("#body .newSkills summary").click();
    await page.locator("#body .skillOptions input[value=article]").check();
    await page.locator("#body .skillOptions input[value=science]").check();
    if (!blank) await page.locator("#prompt").fill("寫一篇文章");
    await page.locator("#body [data-action=create]").click();
    await page
      .locator("#body [data-action=create]")
      .waitFor({ state: "hidden" });
    if (blank) {
      await page.locator("article [data-action=discardDraft]").waitFor();
      assert.equal(calls.length, 0);
      await page.locator("article textarea").fill("寫一篇文章");
      await page.locator("[data-action=send]").click();
    }
    await page.locator("article a[data-mock-desktop]").waitFor();
    assert.equal(calls.at(-1).text, "寫一篇文章");
    assert.deepEqual(calls.at(-1).skills, ["article", "science"]);
    const id = await page.locator("article").getAttribute("data-id");
    const saved = async () => JSON.stringify(await mockSkills(base));
    assert.equal(
      JSON.parse(await saved()).filter((s) =>
        s.assignedProjects?.includes("/Studio/山徑日記"),
      ).length,
      2,
    );
    assert.ok(!(await saved()).includes("draft:"));
    assert.ok(!(await saved()).includes(id));
    assert.equal(
      await page.evaluate(() => localStorage.getItem("parallelSkills:v1")),
      null,
    );
    await page.locator("#crumb [data-action=project]").click();
    await page.locator(".threadSummary .projectSkillButton").click();
    await page.locator("#body .skillOptions input[value=article]").uncheck();
    await page.locator("#body .skillOptions input[value=science]").uncheck();
    await page.locator("#applySkills").click();
    assert.ok(!(await saved()).includes(id));
  }
  assert.equal(calls.length, 2);
  assert.deepEqual(errors, []);
});

test("a session lists only project-specific pins and automatic skills, with paging and preview", async (t) => {
  const { page, base, errors, calls } = await setup(t);
  observeSends(page, base, calls);
  const dir = "/Studio/山徑日記";
  await page.route("**/api", async (route) => {
    if (route.request().postDataJSON().op !== "skills") return route.continue();
    const response = await route.fetch();
    const data = await response.json();
    // Leave the first plugin global. The other 17 are scoped to this project.
    for (const s of data.skills.slice(1)) {
      s.allowedProjects = [dir];
      s.projectAuto = true;
    }
    return route.fulfill({ response, json: data });
  });
  await page.goto(base);
  await page.locator('.card[data-project="/Studio/山徑日記"]').click();
  await page.locator(".threadCard h2 button").first().click();
  const id = await page.locator("article").getAttribute("data-id");
  const scoped = {
    sessions: [],
    allowedProjects: [dir],
    assignedProjects: [dir],
    projectAuto: true,
    updatedAt: Date.now() + 1e12,
    body: "Project notes",
  };
  await setSkills(page, base, [
    { ...scoped, id: "pin", name: "Fixed and automatic" },
    { ...scoped, id: "all", name: "Global pin", allowedProjects: null },
    {
      ...scoped,
      id: "other",
      name: "Same folder name",
      allowedProjects: ["/Other/山徑日記"],
    },
    {
      ...scoped,
      id: "manual",
      name: "Manual only",
      assignedProjects: [],
      projectAuto: false,
    },
    {
      ...scoped,
      id: "legacy",
      name: "Chat only",
      sessions: [id],
      assignedProjects: [],
      allowedProjects: null,
      projectAuto: false,
    },
  ]);
  const input = page.locator("article .composer textarea");
  await input.fill("未送出");
  await page.locator("article .skillButton").click();
  const list = page.locator("#sessionSkills .autoList");
  const rows = list.locator(".autoSkill");
  await rows.first().waitFor();
  assert.equal(
    await rows.first().locator("strong").innerText(),
    "Fixed and automatic",
  );
  assert.equal(
    await rows.first().locator(".skillMode").innerText(),
    "固定使用",
  );
  assert.equal(
    await rows.nth(1).locator(".skillMode").innerText(),
    "可自動觸發",
  );
  assert.equal(await rows.count(), 8);
  for (const count of [16, 18]) {
    await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await rows.nth(count - 1).waitFor();
    assert.equal(await rows.count(), count);
  }
  assert.doesNotMatch(
    await list.innerText(),
    /review-notes|Global pin|Same folder name|Manual only|Chat only/,
  );
  assert.equal(await list.locator(".fixed").count(), 1);
  const dates = await rows
    .locator("time")
    .evaluateAll((times) => times.map((t) => Date.parse(t.dateTime)));
  assert.deepEqual(
    dates,
    dates.toSorted((a, b) => b - a),
  );
  assert.equal(await list.locator(".autoMore").count(), 0);
  const last = rows.last();
  await last.scrollIntoViewIfNeeded();
  const before = await list.evaluate((el) => el.scrollTop);
  const name = await last.locator("strong").innerText();
  await last.click();
  await page.waitForFunction(
    (n) =>
      document
        .querySelector("#skillDialog [name=instructions]")
        ?.value.includes("name: " + n),
    name,
  );
  assert.equal(
    await page.locator("#skillDialog #skillTitle").innerText(),
    name,
  );
  assert.equal(
    await page
      .locator("#skillDialog [name=instructions]")
      .getAttribute("readonly"),
    "",
  );
  assert.equal(page.url(), base + "/#/sessions/" + encodeURIComponent(id));
  await page.locator("#closeSkills").click();
  await page.locator("#skillDialog").waitFor({ state: "hidden" });
  assert.equal(await list.evaluate((el) => el.scrollTop), before);
  // Changing the scope from another tab hides the pin without unassigning it.
  const manager = await page.context().newPage();
  await manager.goto(base);
  const skills = await mockSkills(base);
  skills.find((s) => s.id === "pin").allowedProjects = null;
  await setSkills(page, base, skills);
  await rows
    .filter({ hasText: "Fixed and automatic" })
    .waitFor({ state: "detached" });
  assert.equal(await rows.count(), 17);
  assert.equal(await list.locator(".fixed").count(), 0);
  await manager.close();
  await page.keyboard.press("Escape");
  assert.equal(await input.inputValue(), "未送出");
  assert.equal(calls.length, 0);
  assert.deepEqual(errors, []);
});

test("new chat picks a local project without losing the draft or sending on selection", async (t) => {
  const { page, base, errors, calls } = await setup(t);
  const chosen = '/Studio/新專案 "AI" & Demo';
  const waiting = Promise.withResolvers();
  let attempt = 0;
  await page.route("**/api", async (route) => {
    const body = route.request().postDataJSON();
    calls.push(body);
    if (body.op === "state") {
      const response = await route.fetch();
      return route.fulfill({
        response,
        json: { ...(await response.json()), folderPicker: true },
      });
    }
    if (body.op === "chooseFolder") {
      attempt++;
      if (attempt === 1) {
        await waiting.promise;
        return route.fulfill({ json: { cwd: null } });
      }
      if (attempt === 2)
        return route.fulfill({
          status: 400,
          body: "無法選擇資料夾，請重試或直接輸入路徑。",
        });
      return route.fulfill({ json: { cwd: chosen } });
    }
    return route.continue();
  });
  await page.goto(base);
  await page.locator('.card[data-project="/Studio/山徑日記"]').click();
  await page.locator(".threadSummary [data-action=new]").click();
  const cwd = page.locator("#cwd");
  const choose = page.getByRole("button", { name: "選擇資料夾" });
  const create = page.getByRole("button", { name: "建立並送出" });
  await page.locator("#prompt").fill("draft");
  await page.locator("#body .sessionCategory").selectOption("long");
  await choose.click();
  assert.ok(await create.isDisabled());
  assert.ok(await choose.isDisabled());
  waiting.resolve();
  await page.waitForSelector("#body [data-action=chooseFolder]:enabled");
  assert.equal(await cwd.inputValue(), "/Studio/山徑日記");
  await choose.click();
  await page
    .locator("#error")
    .getByText(/無法選擇資料夾/)
    .waitFor();
  assert.equal(await cwd.inputValue(), "/Studio/山徑日記");
  assert.ok(await cwd.isEditable());
  await page.setViewportSize({ width: 390, height: 845 });
  assert.ok(
    await page
      .locator(".folderField")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await choose.click();
  await page.waitForFunction(
    (v) => document.querySelector("#cwd").value === v,
    chosen,
  );
  await page.waitForSelector("#body [data-action=create]:enabled");
  assert.ok(calls.some((c) => c.op === "skills" && c.cwds.includes(chosen)));
  assert.ok(
    calls
      .filter((c) => c.op === "chooseFolder")
      .every((c) => c.cwd === "/Studio/山徑日記"),
  );
  assert.ok(!calls.some((c) => c.op === "send"));
  assert.equal(await page.locator("#prompt").inputValue(), "draft");
  assert.equal(
    await page.locator("#body .sessionCategory").inputValue(),
    "long",
  );
  await create.click();
  await page.locator("article a[data-mock-desktop]").waitFor();
  assert.equal(calls.find((c) => c.op === "send").cwd, chosen);
  await page.unrouteAll({ behavior: "wait" });
  assert.deepEqual(errors, []);
});

test("Skill manager project pin includes sibling and new chats and can be removed", async (t) => {
  const { page, base, errors } = await setup(t);
  await page.goto(base);
  await page.locator('.card[data-project="/Studio/山徑日記"]').click();
  const cards = page.locator(".threadCard");
  const one = await cards.first().getAttribute("data-id");
  const two = await cards.nth(1).getAttribute("data-id");
  const open = (id) =>
    page.locator('.threadCard[data-id="' + id + '"] h2 button').click();
  const pick = page
    .locator("#body .skillOptions label")
    .filter({ hasText: "範圍測試" });
  const scope = page.locator("#skillScope");
  const allProjects = scope.getByRole("radio", { name: "適用所有專案" });
  const selectedProjects = scope.getByRole("radio", { name: "只適用特定專案" });
  const save = page.locator("#skillForm [type=submit]");
  const back = page.locator("[data-action=backFromSkills]");
  await page.locator("#skillNav").click();
  const details = page
    .locator("#skillList button")
    .filter({ hasText: "範圍測試" })
    .locator("small");
  assert.equal(await page.locator("#skillTargets, #skillCount").count(), 0);
  assert.equal(
    await page.locator("#skillList button small").first().innerText(),
    "全部專案 · 個人",
  );
  await page
    .locator("#skillList button small", { hasText: "全部專案 · 外掛" })
    .first()
    .waitFor();
  assert.doesNotMatch(
    await page.locator("#skillList").innerText(),
    /0 個對話|已指派給/,
  );
  await page.locator("#addSkill").click();
  await page.locator("[name=skillName]").fill("範圍測試");
  await page.locator("[name=instructions]").fill("僅測試");
  const picker = page.locator("#projectPicker");
  assert.equal(await scope.getByRole("radio").count(), 2);
  assert.ok(await allProjects.isVisible());
  assert.ok(await selectedProjects.isVisible());
  assert.ok(await allProjects.isChecked());
  assert.equal(await picker.isVisible(), false);
  await scope.getByText("只適用特定專案").click();
  assert.ok(await selectedProjects.isChecked());
  assert.ok(await picker.isVisible());
  await save.click();
  await page.locator("#toast", { hasText: "請至少選擇一個專案" }).waitFor();
  const add = page.getByRole("button", { name: "加入專案", exact: true });
  const dirs = page.locator("#projectChoices button");
  const included = page.locator("#skillProjects button");
  const projectSearch = page.locator("#skillProjectSearch");
  assert.equal(await included.count(), 0);
  assert.equal(await projectSearch.isVisible(), false);
  await add.click();
  assert.ok((await dirs.count()) > 2);
  await projectSearch.fill("山徑");
  assert.equal(await dirs.count(), 1);
  await dirs.first().click();
  assert.equal(await included.count(), 1);
  assert.equal(await projectSearch.isVisible(), false);
  await add.click();
  assert.equal(await dirs.filter({ hasText: "山徑日記" }).count(), 0);
  await dirs.first().click();
  assert.equal(await included.count(), 2);
  await included.last().click();
  assert.equal(await included.count(), 1);
  assert.match(await page.locator("#skillProjects").innerText(), /山徑日記/);
  await add.click();
  await projectSearch.press("Escape");
  assert.equal(await projectSearch.isVisible(), false);
  await allProjects.check();
  assert.equal(await picker.isVisible(), false);
  await selectedProjects.check();
  assert.equal(await included.count(), 1);
  const pin = page.locator(".projectPin input");
  assert.equal(await pin.isChecked(), false);
  await pin.check();
  await save.click();
  await page.locator("#skillForm:not([inert])").waitFor();
  await page.locator("#scopeFilter").selectOption("selected");
  assert.equal(await page.locator("#skillList button:visible").count(), 1);
  assert.equal(await details.innerText(), "限 1 個專案 · 個人");
  await back.click();
  await page.locator(".threadSummary .projectSkillButton").click();
  assert.ok(await pick.locator("input").isChecked());
  assert.equal(
    await pick.locator(".skillType").innerText(),
    "限 1 個專案 · 個人",
  );
  await page.locator("#applySkills").click();
  for (const id of [one, two]) {
    await open(id);
    await page.locator("article .skillButton").click();
    const row = page.locator("#sessionSkills .autoSkill", {
      hasText: "範圍測試",
    });
    await row.locator(".skillMode.fixed").waitFor();
    assert.equal(
      await page.locator("#sessionSkills [data-action=skills]").count(),
      0,
    );
    await page.keyboard.press("Escape");
    await page.locator("#crumb [data-action=project]").click();
  }
  await page.locator("header [data-action=new]").click();
  await page.locator(".newSkills summary").click();
  await page.locator("#cwd").fill("/Studio/山徑日記");
  await page.locator("#cwd").dispatchEvent("change");
  await pick.waitFor();
  assert.ok(await pick.locator("input").isChecked());
  await page.locator("#cwd").fill("/Other/山徑日記");
  await page.locator("#cwd").dispatchEvent("change");
  await pick.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await page.locator("#skillNav").click();
  await page
    .locator("#skillList button")
    .filter({ hasText: "範圍測試" })
    .click();
  assert.ok(await selectedProjects.isChecked());
  assert.equal(await details.innerText(), "限 1 個專案 · 個人");
  assert.equal(await included.count(), 1);
  assert.ok(await page.locator(".projectPin input").isChecked());
  await page.locator(".projectPin input").uncheck();
  await scope.getByText("適用所有專案").click();
  assert.ok(await allProjects.isChecked());
  assert.equal(await picker.isVisible(), false);
  await save.click();
  await page.locator("#skillForm:not([inert])").waitFor();
  await back.click();
  await page.locator(".threadSummary .projectSkillButton").click();
  assert.equal(await pick.locator("input").isChecked(), false);
  assert.deepEqual(errors, []);
});

test("a project pin covers current and future chats, never another folder", async (t) => {
  const { page, base, calls, errors } = await setup(t);
  observeSends(page, base, calls);
  const cwd = "/Studio/山徑日記";
  const openProject = () =>
    page.locator('.card[data-project="' + cwd + '"]').click();
  const select = page.locator("#body .skillOptions input[value=article]");
  await page.goto(base);
  await openProject();
  const projectButton = page.locator(".threadSummary .projectSkillButton");
  await projectButton.click();
  await select.check();
  await page.locator("#applySkills").click();
  await projectButton.filter({ hasText: "1" }).waitFor();
  await page.reload();
  await projectButton.filter({ hasText: "1" }).waitFor();
  await page.locator(".threadSummary [data-action=new]").click();
  await page.locator(".newSkills summary").click();
  assert.ok(await select.isChecked());
  await select.uncheck();
  const folder = page.locator("#cwd");
  for (const next of ["/Other/山徑日記", cwd + "/nested", cwd]) {
    await folder.fill(next);
    await folder.dispatchEvent("change");
    assert.equal(await select.isChecked(), next === cwd);
  }
  await page.locator("#prompt").fill("new session");
  await page.locator("#body [data-action=create]").click();
  await page.locator("article a[data-mock-desktop]").waitFor();
  assert.deepEqual(calls[0].skills, ["article"]);
  await page.locator("#crumb [data-action=project]").click();
  await projectButton.click();
  await select.uncheck();
  await page.locator("#applySkills").click();
  await projectButton.click();
  assert.equal(await select.isChecked(), false);
  assert.deepEqual(errors, []);
});

test("plan mode follows the new session from a blank draft through reload and stays local to that chat", async (t) => {
  const { page, base, errors } = await setup(t);
  await page.goto(base);
  await page.locator('.card[data-project="/Studio/山徑日記"]').click();
  const other = await page
    .locator(".threadCard")
    .first()
    .getAttribute("data-id");
  await page.locator(".threadSummary [data-action=new]").click();
  await page.locator("#body .planMode").check();
  await page.locator("#body [data-action=create]").click();
  const toggle = page.locator("article .planMode");
  assert.ok(await toggle.isChecked());
  await page.locator("article .composer textarea").fill("規劃測試");
  await page.locator("article [data-action=send]").click();
  await page.locator(".proposedPlan li").first().waitFor();
  await page.reload();
  await page.locator(".proposedPlan").waitFor();
  assert.ok(await toggle.isChecked());
  await page.locator('#library [data-id="' + other + '"] .name').click();
  await page.locator("article .log").waitFor();
  assert.equal(await toggle.isChecked(), false);
  assert.deepEqual(errors, []);
});
