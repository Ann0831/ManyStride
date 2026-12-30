import { testEnv } from "./preferences-fixture.js";
import brand from "../shared/brand.json" with { type: "json" };
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import catalog from "../frontend/src/shared/i18n/catalog.json" with { type: "json" };
import {
  language,
  setLanguage,
  tr,
} from "../frontend/src/shared/i18n/index.js";

test("locale dictionaries cover interface labels and preserve placeholders", () => {
  const html = readFileSync("frontend/index.html", "utf8");
  const js = readdirSync("frontend/src", { recursive: true })
    .filter((file) => file.endsWith(".js"))
    .map((file) => readFileSync("frontend/src/" + file, "utf8"))
    .join("\n");
  const labels = [
    ...html.matchAll(/data-i18n(?:-[\w-]+)?="([^"]+)"/g),
    ...js.matchAll(/\btr\(\s*"([^"]+)"/g),
  ];
  const variables = (s) => (s.match(/\{\w+\}/g) || []).sort();
  const picker = html.match(
    /<select id="language"[^>]*>([\s\S]*?)<\/select>/,
  )[1];
  assert.deepEqual(
    [...picker.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]).sort(),
    ["auto", "zh-Hant", ...Object.keys(catalog)].sort(),
  );
  for (const messages of Object.values(catalog)) {
    for (const [, key] of labels) assert.ok(messages[key], key);
    assert.deepEqual(
      Object.keys(messages).sort(),
      Object.keys(catalog.en).sort(),
    );
    for (const [key, value] of Object.entries(messages)) {
      for (const phrase of typeof value === "string"
        ? [value]
        : [value.one, value.other]) {
        assert.ok(phrase.trim(), key);
        // A translation may mention the app by name even if the source omits it.
        const args = variables(phrase).filter(
          (arg) => arg !== "{appName}" || key.includes(arg),
        );
        assert.deepEqual(args, variables(key), key);
      }
    }
  }
});

test("the workspace name is shared by every locale", (t) => {
  const original = language;
  t.after(() => setLanguage(original));
  for (const locale of ["zh-Hant", ...Object.keys(catalog)]) {
    setLanguage(locale);
    for (const key of [
      "{appName} 有新版本可更新",
      "可用範圍適用於 {appName}。",
      "點一下回到 {appName} 查看並決定。",
    ]) {
      assert.ok(tr(key).includes(brand.name), locale + " · " + key);
      assert.ok(!tr(key).includes("{appName}"));
    }
  }
});

test("project count uses the active locale's plural rules without a browser", (t) => {
  const original = language;
  t.after(() => setLanguage(original));
  for (const [tag, counts] of [
    ["en", ["0 projects", "1 project", "2 projects"]],
    ["zh-Hant", ["0 個專案", "1 個專案", "2 個專案"]],
    ["zh-Hans", ["0 个项目", "1 个项目", "2 个项目"]],
    ["ja", ["0 プロジェクト", "1 プロジェクト", "2 プロジェクト"]],
    ["ko", ["프로젝트 0개", "프로젝트 1개", "프로젝트 2개"]],
    ["es", ["0 proyectos", "1 proyecto", "2 proyectos"]],
    ["fr", ["0 projet", "1 projet", "2 projets"]],
    ["de", ["0 Projekte", "1 Projekt", "2 Projekte"]],
    ["pt-BR", ["0 projeto", "1 projeto", "2 projetos"]],
  ]) {
    setLanguage(tag);
    assert.equal(language, tag);
    assert.deepEqual(
      [0, 1, 2].map((n) => tr("{n} 個專案", { n })),
      counts,
      tag,
    );
  }
  setLanguage("auto", ["pl-PL", "fr-CA", "en-US"]);
  assert.equal(language, "fr");
  assert.equal(tr("{n} 個專案", { n: 0 }), "0 projet");
});

async function openMockWorkspace(t) {
  const server = spawn(
    process.execPath,
    ["backend/server.js", "--port=0", "--mock", "--research"],
    { env: testEnv(t) },
  );
  t.after(() => server.kill());
  const base = (await once(server.stdout, "data"))[0].toString().trim();
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext({
    locale: "en-US",
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base);
  return { page, errors, base };
}

test("font size scales the workspace and open chats, persists and resets across tabs", async (t) => {
  const { page, errors, base } = await openMockWorkspace(t);
  const size = (tab, selector) =>
    tab
      .locator(selector)
      .first()
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const slider = page.locator("#fontScale");
  const card = ".card h2 button";
  const cardSize = await size(page, card);
  assert.equal(await page.locator(".brand span").innerText(), brand.name);
  assert.equal(await page.title(), brand.name + " · Workspace");
  const brandSize = await size(page, ".brand");
  await page.locator("#settingsNav").click();
  assert.equal(await slider.inputValue(), "100");
  const headingSize = await size(page, "#settingsHeading");
  await slider.fill("125");
  assert.equal(await page.locator("#fontScaleValue").innerText(), "125%");
  assert.equal(await size(page, "#settingsHeading"), headingSize * 1.25);
  assert.equal(await size(page, ".brand"), brandSize * 1.25);
  await page.reload();
  assert.equal(await size(page, card), cardSize * 1.25);

  const chat = await page.context().newPage();
  chat.setDefaultTimeout(5000);
  await chat.goto(base);
  await chat
    .locator('.card[data-project="/Studio/凝態物理研究"] h2 button')
    .click();
  await chat.locator(".openThread").first().click();
  const draft = chat.locator(".composer textarea");
  await draft.fill("Draft");
  const textSize = await size(chat, ".message");
  const inputSize = await size(chat, ".composer textarea");
  await page.locator("#settingsNav").click();
  await page.setViewportSize({ width: 375, height: 812 });
  await slider.press("End");
  assert.equal(await slider.getAttribute("aria-valuetext"), "150%");
  assert.ok(
    await page
      .locator("#settingsPage")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await chat.waitForFunction(
    () => document.querySelector("#fontScale").value === "150",
  );
  assert.equal(await size(chat, ".message"), textSize * 1.2);
  assert.equal(await size(chat, ".composer textarea"), inputSize * 1.2);
  await slider.press("Home");
  assert.equal(await slider.inputValue(), "80");
  await page.locator("[data-action=resetFontScale]").click();
  assert.equal(await slider.inputValue(), "100");
  await chat.waitForFunction(
    () => document.querySelector("#fontScale").value === "100",
  );
  assert.equal(await draft.inputValue(), "Draft");
  assert.equal(await size(chat, ".message"), textSize / 1.25);
  assert.deepEqual(errors, []);
});

test("switching language keeps conversations, drafts, settings and pending answers", async (t) => {
  const { page, errors } = await openMockWorkspace(t);
  const picker = page.locator("#language");
  const settings = page.locator("#settingsNav");
  const back = page.locator("[data-action=backFromSettings]");
  const selectLanguage = async (value) => {
    await settings.click();
    await picker.selectOption(value);
    await back.click();
  };
  const lang = () => page.locator("html").getAttribute("lang");
  await page.locator(".card").first().waitFor();
  assert.equal(await lang(), "en");
  assert.equal(await picker.inputValue(), "en");
  assert.equal(await page.locator("#home span").innerText(), "My workspace");
  assert.equal(await page.locator("aside #language").count(), 0);
  assert.equal(await picker.isVisible(), false);
  await settings.click();
  assert.equal(await page.locator("#settingsHeading").innerText(), "Settings");
  await picker.selectOption("zh-Hant");
  assert.equal(await page.locator("#settingsHeading").innerText(), "設定");
  assert.equal(await page.locator("#view").isVisible(), false);
  assert.equal(
    await page.locator('header [data-action="new"]').isVisible(),
    false,
  );
  await picker.selectOption("en");
  assert.equal(await page.title(), "Settings · " + brand.name);
  assert.equal(await page.locator("#settingsHeading").innerText(), "Settings");
  await page.locator("#settingsSound").click();
  assert.equal(
    await page.locator("#requestSound").getAttribute("aria-checked"),
    "true",
  );
  await page.locator("aside [data-action=inbox]").click();
  await page.locator("#requestSound").click();
  assert.equal(
    await page.locator("#settingsSound").getAttribute("aria-checked"),
    "false",
  );
  await page.locator("[data-action=closeApprovals]").click();
  await back.click();
  assert.equal(await lang(), "en");
  assert.equal(await page.title(), brand.name + " · Workspace");
  assert.equal(await page.locator("#home span").innerText(), "My workspace");
  assert.match(
    await page.locator(".tags").innerText(),
    /8 projects\s+20 chats/,
  );
  await page.locator(".quota > summary").click();
  await page
    .locator("#quota")
    .getByText(/Weekly/)
    .first()
    .waitFor();
  assert.match(await page.locator("#quota").innerText(), /Resets/);
  await page
    .locator('.card[data-project="/Studio/凝態物理研究"] h2 button')
    .click();
  await page.locator(".openThread").first().click();
  await page.locator(".process > summary").first().click();
  const chatTitle =
    "凝態物理研究 · " +
    (await page.locator(".panelTitle > button .clip").innerText());
  assert.equal(await page.title(), chatTitle);
  const text = page.locator(".composer textarea");
  const draft = "我的工作區 · draft";
  await text.fill(draft);
  await page.locator(".effort").selectOption("high");
  await page.locator(".composer input[type=file]").setInputFiles({
    name: "草稿.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await page.locator(".attachment img").waitFor();
  await selectLanguage("zh-Hans");
  assert.equal(await lang(), "zh-Hans");
  assert.equal(await page.title(), chatTitle);
  assert.match(await page.locator(".attachment").textContent(), /草稿.png/);
  assert.equal(await page.locator(".attachment img").count(), 1);
  assert.match(await page.locator("#crumb").textContent(), /返回本项目/);
  assert.match(await page.locator(".log").innerText(), /石墨烯/);
  assert.equal(await text.inputValue(), draft);
  assert.equal(await page.locator(".effort").inputValue(), "high");
  assert.equal(await page.locator(".process[open]").count(), 1);
  const threadId = await page.locator("article").getAttribute("data-id");
  await page.route("**/api", async (route) => {
    if (route.request().postDataJSON().op !== "state") return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    json.requests = [
      {
        id: "ask",
        method: "item/tool/requestUserInput",
        p: { threadId, questions: [{ question: "選哪一個？", id: "a" }] },
      },
      {
        id: "cmd",
        method: "item/commandExecution/requestApproval",
        p: { threadId, command: "echo 你好" },
      },
    ];
    await route.fulfill({ response, json });
  });
  const answer = page.locator("#requestList input");
  await answer.fill("選項 A");
  await page.locator("[data-action=closeApprovals]").click();
  for (const [tag, heading, approve] of [
    ["ja", "設定", "今回だけ承認"],
    ["ko", "설정", "한 번만 승인"],
    ["es", "Configuración", "Aprobar una vez"],
    ["fr", "Paramètres", "Approuver une fois"],
    ["de", "Einstellungen", "Einmal freigeben"],
    ["pt-BR", "Configurações", "Aprovar uma vez"],
  ]) {
    await selectLanguage(tag);
    assert.equal(await lang(), tag);
    assert.equal(await settings.innerText(), heading);
    assert.equal(await text.inputValue(), draft);
    await page.locator("aside [data-action=inbox]").click();
    assert.equal(await answer.inputValue(), "選項 A");
    assert.equal(
      await page.locator("#requestList [data-action=accept]").innerText(),
      approve,
    );
    await page.locator("[data-action=closeApprovals]").click();
  }
  await selectLanguage("auto");
  assert.equal(await lang(), "en");
  await page.locator("aside [data-action=inbox]").click();
  assert.equal(await answer.inputValue(), "選項 A");
  assert.equal(
    await page.locator("#requestList [data-action=accept]").innerText(),
    "Approve once",
  );
  assert.match(await page.locator("#requestList").innerText(), /echo 你好/);
  await page.locator("[data-action=closeApprovals]").click();
  await page.unrouteAll({ behavior: "wait" });
  await page.reload();
  await page.locator('article[data-id="' + threadId + '"]').waitFor();
  assert.equal(await lang(), "en");
  assert.equal(await picker.inputValue(), "auto");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("[data-action=sidebar]").click();
  await settings.click();
  await picker.waitFor();
  assert.ok(
    await page
      .locator("#settingsPage")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  assert.ok(!(await page.locator("aside").isVisible()));
  await page.locator("#settingsSound").click();
  assert.equal(
    await page.locator("#settingsSound").getAttribute("aria-checked"),
    "true",
  );
  const bounds = await picker.boundingBox();
  assert.ok(
    bounds.x >= 0 &&
      bounds.x + bounds.width <= 390 &&
      bounds.y + bounds.height <= 844,
  );
  for (const [tag, expected] of [
    ["zh-CN", "zh-Hans"],
    ["zh-HK", "zh-Hant"],
    ["ja-JP", "ja"],
    ["ko-KR", "ko"],
    ["es-MX", "es"],
    ["fr-CA", "fr"],
    ["de-AT", "de"],
    ["pt-PT", "pt-BR"],
    ["pt-BR", "pt-BR"],
    [["pl-PL", "fr-FR", "en-US"], "fr"],
    ["pl-PL", "en"],
  ]) {
    await page.evaluate((value) => {
      Object.defineProperty(navigator, "languages", {
        value: [value].flat(),
        configurable: true,
      });
      window.dispatchEvent(new Event("languagechange"));
    }, tag);
    assert.equal(await lang(), expected);
    assert.ok(
      await page
        .locator("#settingsPage")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      expected,
    );
  }
  await picker.selectOption("zh-Hans");
  await page.reload();
  assert.equal(await lang(), "zh-Hans");
  assert.deepEqual(errors, []);
});
