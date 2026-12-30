import { writeTestVideo } from "./video-fixture.js";
import { testEnv, preferencesAt } from "./preferences-fixture.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { WebSocketServer } from "ws";
import { chromium } from "playwright-core";
import { prepareVideo } from "../backend/local-video.js";

test("local video requires a link in this conversation and a file in this project", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "parallel-links-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const cwd = path.join(dir, "project");
  await fs.mkdir(cwd);
  await fs.writeFile(path.join(dir, "outside.mp4"), "video");
  await fs.symlink("../outside.mp4", path.join(cwd, "escape.mp4"));
  await fs.writeFile(path.join(cwd, "測試 1.mp4"), "video");
  const lookup = (url, href = url) =>
    prepareVideo(
      {
        cwd,
        turns: [
          { items: [{ type: "agentMessage", text: "[影片](" + url + ")" }] },
        ],
      },
      href,
    );
  const file = encodeURI("測試 1.mp4");
  assert.equal((await lookup(file)).name, "測試 1.mp4");
  await assert.rejects(lookup("missing.mp4"), /找不到 MP4/);
  await assert.rejects(lookup("escape.mp4"), /專案內/);
  await assert.rejects(lookup("../outside.mp4"), /專案內/);
  await assert.rejects(lookup("file.html"), /請選擇 MP4/);
  await assert.rejects(lookup("other.mp4", file), /對話/);
});

async function testPage(t) {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  return browser.newPage();
}

async function openConversation(t, cwd, text, { activity = [], page } = {}) {
  const dir = await fs.mkdtemp("/tmp/parallel-files-");
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const sock = dir + "/mock.sock";
  const mock = http.createServer();
  const ws = new WebSocketServer({ server: mock });
  const thread = {
    id: "mock",
    name: "檔案",
    cwd,
    updatedAt: 123,
    turns: [
      {
        id: "demo",
        status: "completed",
        items: [
          ...activity,
          {
            type: "agentMessage",
            text,
          },
        ],
      },
    ],
  };
  ws.on("connection", (c) =>
    c.on("message", (raw) => {
      const { id, method } = JSON.parse(raw);
      if (id == null) return;
      const result =
        {
          "thread/list": { data: [thread] },
          "thread/read": { thread },
          "model/list": { data: [] },
          "thread/loaded/list": { data: [] },
        }[method] || {};
      c.send(JSON.stringify({ id, result }));
    }),
  );
  mock.listen(sock);
  await once(mock, "listening");
  t.after(() => {
    for (const client of ws.clients) client.terminate();
    ws.close();
    mock.close();
  });
  const server = spawn(process.execPath, ["backend/server.js", "--port=0"], {
    env: { ...testEnv(t), MANYSTRIDE_TEST_SOCKET: sock },
  });
  t.after(() => server.kill());
  const base = (await once(server.stdout, "data"))[0].toString().trim();
  page ??= await testPage(t);
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await preferencesAt(base, { language: "zh-Hant" });
  await page.goto(base);
  await page.locator("#library [data-action=open]").first().click();
  return { page, errors, base };
}

test("clicking a local TXT opens a plain text preview with copy and errors", async (t) => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "parallel-chinese-"));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const name = "00_請先閱讀.txt";
  const file = path.join(cwd, "測試 run", name);
  await fs.mkdir(path.dirname(file));
  const content = "實驗說明\n<img src=x> & **原文**";
  await fs.writeFile(file, content);
  const { page, errors } = await openConversation(
    t,
    cwd,
    "📄 [" +
      name +
      "](<" +
      file +
      ">) [網頁](https://example.org/a.txt) [遺失](gone.txt)",
  );
  const link = page.getByRole("link", { name, exact: true });
  await link.click();
  const preview = page.locator("#textPreview");
  await preview.locator("pre").waitFor();
  assert.equal(await page.locator("#title").textContent(), name);
  assert.equal(await preview.locator("pre").textContent(), content);
  assert.equal(await preview.locator("img").count(), 0);
  await preview.locator(".copyButton").click();
  await preview.locator(".copied").waitFor();
  await page.keyboard.press("Escape");
  await preview.waitFor({ state: "hidden" });
  assert.equal(
    await page.getByRole("link", { name: "網頁" }).getAttribute("href"),
    "https://example.org/a.txt",
  );
  await page.getByRole("link", { name: "遺失" }).click();
  await preview.getByText(/找不到 TXT/).waitFor();
  await page.locator("dialog[open] [data-action=close]").click();
  await preview.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
});

test("a viewed temporary screenshot renders inline and opens at full size", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp("/tmp/parallel-preview-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "groups.png");
  await fs.copyFile("backend/mock/lora.png", file);
  const { page, errors } = await openConversation(
    t,
    process.cwd(),
    "![指令群組預覽](" + file + ")\n\n![遺失](missing.png)",
    { activity: [{ type: "imageView", id: "view", path: file }] },
  );
  const thumb = page.locator(".log a[data-inline] img");
  await thumb.waitFor();
  const width = await thumb.evaluate(async (img) => {
    await img.decode();
    return img.naturalWidth;
  });
  assert.ok(width > 0);
  await page
    .locator('.log a[data-preview-error][data-image="missing.png"]')
    .waitFor();
  await thumb.click();
  const full = page.locator("#imageViewer[open] img");
  await full.waitFor();
  assert.equal(
    await full.evaluate(async (img) => {
      await img.decode();
      return img.naturalWidth;
    }),
    width,
  );
  assert.deepEqual(errors, []);
});

test("preview SVG links in a conversation and relative images in a nested Markdown file", async (t) => {
  const cwd = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "manystride-svg-")),
  );
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const dir = path.join(cwd, "reports");
  await fs.mkdir(dir);
  const top = path.join(dir, "overview.svg");
  const report = path.join(dir, "report.md");
  const svg = (width) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="64"><rect width="${width}" height="64" fill="blue"/></svg>`;
  await fs.writeFile(top, svg(656));
  await fs.writeFile(path.join(dir, "detail.svg"), svg(2151));
  await fs.writeFile(report, "# 測試報告\n\n![概覽](overview.svg)\n");
  const { page, errors } = await openConversation(
    t,
    cwd,
    [
      `![概覽](<${top}>)`,
      `- [完整圖表](reports/detail.svg)\n- [查看報告](<${report}>)`,
      `:codex-file-citation{path="${report}" artifact_kind="document"}`,
      "[外部](https://example.org/design.md) [遺失](missing.md)",
    ].join("\n\n"),
  );
  const open = page.locator("#imageViewer[open] img");
  const checkImage = async (img, width) => {
    await img.waitFor();
    const size = await img.evaluate(async (el) => {
      await el.decode();
      return el.naturalWidth;
    });
    assert.equal(size, width);
    assert.match(
      await img.getAttribute("src"),
      /^data:image\/svg\+xml;base64,/,
    );
  };
  const thumb = page.locator(".log a[data-inline] img");
  await checkImage(thumb, 656);
  await thumb.click();
  await checkImage(open, 656);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "完整圖表" }).click();
  await checkImage(open, 2151);
  await page.keyboard.press("Escape");
  const preview = page.locator("#textPreview");
  await page.getByRole("link", { name: "查看報告" }).click();
  await preview.locator("h1").waitFor();
  assert.equal(
    await page.locator("#title").textContent(),
    path.basename(report),
  );
  assert.equal(await preview.locator("h1").innerText(), "測試報告");
  const diagram = preview.locator("a[data-inline]").first();
  await diagram.scrollIntoViewIfNeeded();
  await checkImage(diagram.locator("img"), 656);
  await diagram.click();
  await checkImage(open, 656);
  await page.keyboard.press("Escape");
  assert.ok(await preview.isVisible());
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: path.basename(report) }).click();
  await preview.locator("h1").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(
    await page.getByRole("link", { name: "外部" }).getAttribute("href"),
    "https://example.org/design.md",
  );
  await page.getByRole("link", { name: "遺失" }).click();
  await preview.getByText(/找不到 Markdown/).waitFor();
  assert.deepEqual(errors, []);
});

test("PPTX citations and Markdown links dispatch the same local open action", async (t) => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "parallel-deck-"));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const name = "測試_35秒.pptx";
  const file = path.join(cwd, "CD 簡報", name);
  const citation =
    ':codex-file-citation{path="' +
    file +
    '" artifact_kind="presentation" purpose="output"}';
  const { page, errors } = await openConversation(
    t,
    cwd,
    [
      citation,
      "[點此開啟](<" + file + ">)",
      "[外部簡報](https://example.org/deck.pptx)",
      "`" + citation + "`",
    ].join("\n\n"),
  );
  const message = page.locator("article .message");
  await message.locator("a[data-presentation]").first().waitFor();
  assert.deepEqual(
    await message.locator("a[data-presentation]").allTextContents(),
    [name, "點此開啟"],
  );
  assert.equal(await message.locator("code").textContent(), citation);
  assert.equal(
    await message.getByRole("link", { name: "外部簡報" }).getAttribute("href"),
    "https://example.org/deck.pptx",
  );
  for (const label of [name, "點此開啟"]) {
    const [request] = await Promise.all([
      page.waitForRequest(
        (r) =>
          r.url().endsWith("/api") &&
          r.postDataJSON()?.op === "openPresentation",
      ),
      message.getByRole("link", { name: label }).click(),
    ]);
    assert.deepEqual(request.postDataJSON(), {
      op: "openPresentation",
      id: "mock",
      href: encodeURI(file),
    });
    // A missing file exercises the real server route without launching a GUI.
    await page.locator("#toast", { hasText: "找不到 PPTX 檔案" }).waitFor();
  }
  assert.deepEqual(errors, []);
});

test("MP4 link plays, seeks, downloads and closes in the workspace", async (t) => {
  const cwd = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "manystride-mp4-")),
  );
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const page = await testPage(t);
  const file = path.join(cwd, "sample.mp4");
  if (!(await writeTestVideo(page, file)))
    return t.skip("Chrome lacks an MP4 recorder");
  const info = await fs.stat(file);
  const { errors, base } = await openConversation(
    t,
    cwd,
    "[播放影片](" + encodeURI(file) + ")",
    { page },
  );
  await page.locator(".message .videoFrame").waitFor();
  await page.waitForFunction(
    () => document.querySelector(".videoFrame video")?.videoWidth > 0,
  );
  await page.locator(".message .videoFrame").click();
  const player = page.locator("#videoViewer video");
  await player.waitFor();
  await page.waitForFunction(
    () => document.querySelector("#videoViewer video").currentTime > 0.05,
  );
  const { url, duration, width } = await player.evaluate((v) => {
    v.pause();
    v.currentTime = v.duration / 2;
    return { url: v.src, duration: v.duration, width: v.videoWidth };
  });
  assert.equal(width, 160);
  assert.ok(Number.isFinite(duration) && duration > 0);
  await page.waitForFunction(() => {
    const v = document.querySelector("#videoViewer video");
    return (
      !v.seeking &&
      Math.abs(v.currentTime - v.duration / 2) < 0.1 &&
      v.readyState >= 2
    );
  });
  for (const range of [
    "bytes=0-7",
    "bytes=-8",
    "bytes=" + (info.size - 8) + "-",
  ]) {
    const r = await fetch(url, { headers: { range } });
    assert.equal(r.status, 206);
    assert.equal((await r.arrayBuffer()).byteLength, 8);
  }
  assert.equal(
    (await fetch(url, { headers: { range: "bytes=" + info.size + "-" } }))
      .status,
    416,
  );
  assert.equal((await fetch(base + "/video/unknown")).status, 404);
  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#videoViewer a").click(),
  ]);
  assert.equal(dl.suggestedFilename(), path.basename(file));
  assert.ok(
    (await fs.readFile(await dl.path())).equals(await fs.readFile(file)),
  );
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => !document.querySelector("#videoViewer video").hasAttribute("src"),
  );
  assert.deepEqual(errors, []);
});
