import { realpath } from "node:fs/promises";
import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveHtml,
  openHtml,
  resolveImage,
  readText,
  openPresentation,
} from "../backend/local-html.js";
import { mkdtemp, writeFile, symlink, mkdir, rm } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import os from "node:os";
import path from "node:path";
import MarkdownIt from "markdown-it";

test("Markdown and its images require both a cited document and a matching project file", async (t) => {
  const dir = await realpath(
    await mkdtemp(path.join(os.tmpdir(), "parallel-docs-")),
  );
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cwd = path.join(dir, "project");
  await mkdir(path.join(cwd, "docs"), { recursive: true });
  const name = "設計 原則.MARKDOWN";
  const file = path.join(cwd, "docs", name);
  const href = pathToFileURL(file).href + "#section";
  const doc = [
    "## 文件",
    "![圖](<圖 表.svg>)",
    "[上層](../other.png)",
    "![越界](../../outside.svg)",
    "![外部](https://example.org/other.png)",
    "`![範例](unlisted.png)`",
  ].join("\n\n");
  await writeFile(file, doc);
  await writeFile(path.join(cwd, "docs", "圖 表.svg"), "svg");
  await writeFile(path.join(cwd, "docs", "unlisted.png"), "unlisted");
  await writeFile(path.join(cwd, "other.png"), "image");
  await writeFile(path.join(cwd, "unlisted.md"), doc);
  await writeFile(path.join(dir, "outside.md"), doc);
  await writeFile(path.join(dir, "outside.svg"), "outside");
  await symlink("../../outside.md", path.join(cwd, "docs", "escape.md"));
  const thread = {
    cwd,
    turns: [
      {
        items: [
          {
            type: "agentMessage",
            text: `[檔案](${href}) [越界](docs/escape.md)`,
          },
        ],
      },
    ],
  };
  assert.deepEqual(await readText(thread, href), { name, text: doc });
  const image = encodeURIComponent("圖 表.svg");
  assert.equal(
    await resolveImage(thread, image, href),
    path.join(cwd, "docs", "圖 表.svg"),
  );
  assert.equal(
    await resolveImage(thread, "../other.png", href),
    path.join(cwd, "other.png"),
  );
  await assert.rejects(resolveImage(thread, image), /對話/);
  await assert.rejects(resolveImage(thread, "unlisted.png", href), /對話/);
  await assert.rejects(
    resolveImage(thread, "https://example.org/other.png", href),
    /專案內/,
  );
  await assert.rejects(
    resolveImage(thread, "../../outside.svg", href),
    /專案內/,
  );
  await assert.rejects(resolveImage(thread, image, "unlisted.md"), /對話/);
  await assert.rejects(readText(thread, "unlisted.md"), /對話/);
  await assert.rejects(readText(thread, "docs/escape.md"), /專案內/);
});

test("local HTML links respect the conversation and project boundary", async (t) => {
  const base = await mkdtemp(path.join(os.tmpdir(), "parallel-html-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const cwd = base + "/測試 目錄";
  await mkdir(cwd);
  const target = cwd + "/系統 架構.html";
  await writeFile(target, "<title>測試</title>");
  await writeFile(base + "/other.html", "");
  await symlink(base + "/other.html", cwd + "/escape.html");
  const lookup = (link, href = link) =>
    resolveHtml(
      {
        cwd,
        turns: [
          {
            items: [
              { type: "agentMessage", text: "**[開啟](<" + link + ">)**" },
            ],
          },
        ],
      },
      href,
    );
  const url = pathToFileURL(target).href;
  assert.equal(
    await lookup(target, new MarkdownIt().normalizeLink(target)),
    pathToFileURL(await realpath(target)).href,
  );
  assert.ok(
    (await lookup(encodeURI("系統 架構.html") + "#info")).endsWith("html#info"),
  );
  assert.ok((await lookup(url)).endsWith(".html"));
  const link = url + "?view=preview#info";
  const thread = {
    cwd,
    turns: [
      { items: [{ type: "agentMessage", text: "[page](" + link + ")" }] },
    ],
  };
  await openHtml(thread, link, async (command, args) => {
    assert.equal(command, "/usr/bin/open");
    assert.deepEqual(args, [
      pathToFileURL(await realpath(target)).href + "?view=preview#info",
    ]);
  });
  await assert.rejects(lookup("escape.html"), /專案內/);
  await assert.rejects(lookup("../other.html"), /專案內/);
  await assert.rejects(lookup("missing.html"), /找不到 HTML/);
  await assert.rejects(lookup("other.html", url), /對話/);
});

test("PPTX opens only verified project files from assistant citations and links", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "parallel-pptx-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cwd = path.join(dir, "project");
  await mkdir(cwd);
  const name = "簡報 35秒 #50%.pptx";
  const file = path.join(cwd, name);
  await writeFile(file, "test");
  await writeFile(path.join(dir, "other.pptx"), "outside");
  await symlink("../other.pptx", path.join(cwd, "escape.pptx"));
  const cite = (p) =>
    ':codex-file-citation{path="' +
    p +
    '" artifact_kind="presentation" purpose="output"}';
  const calls = [];
  const launch = async (cmd, args) => calls.push([cmd, args]);
  const lookup = (text, href, type = "agentMessage", run = launch) =>
    openPresentation({ cwd, turns: [{ items: [{ type, text }] }] }, href, run);
  const href = pathToFileURL(file).pathname;
  await lookup(cite(file), href);
  await lookup(
    "[開啟](" + pathToFileURL(file).href + ")",
    pathToFileURL(file).href,
  );
  await lookup(
    "[開啟](" + encodeURIComponent(name) + ")",
    encodeURIComponent(name),
  );
  await assert.rejects(
    lookup(cite("../other.pptx"), "../other.pptx"),
    /專案內/,
  );
  await assert.rejects(lookup(cite("escape.pptx"), "escape.pptx"), /專案內/);
  await assert.rejects(
    lookup("[檔案](tool.command)", "tool.command"),
    /請選擇 PPTX/,
  );
  await assert.rejects(lookup(cite("missing.pptx"), href), /對話/);
  await assert.rejects(lookup(cite(file), href, "userMessage"), /對話/);
  await assert.rejects(lookup("`" + cite(file) + "`", href), /對話/);
  await assert.rejects(
    lookup(cite(file), href, "agentMessage", async () => {
      throw Error();
    }),
    /Keynote/,
  );
  assert.deepEqual(
    calls,
    Array(3).fill(["/usr/bin/open", [await realpath(file)]]),
  );
});

test("TXT preview only reads linked UTF-8 files inside the project", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "parallel-txt-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cwd = path.join(dir, "project");
  await mkdir(cwd);
  const name = "00_請先閱讀.txt";
  const file = path.join(cwd, name);
  await writeFile(file, "\uFEFF你好\n");
  await writeFile(dir + "/other.txt", "outside");
  await symlink("../other.txt", cwd + "/escape.txt");
  await writeFile(cwd + "/bad.txt", Buffer.from([255]));
  await writeFile(cwd + "/large.txt", Buffer.alloc(2 * 1024 * 1024 + 1));
  const lookup = (link, href = link) =>
    readText(
      {
        cwd,
        turns: [
          { items: [{ type: "agentMessage", text: "[檔案](<" + link + ">)" }] },
        ],
      },
      href,
    );
  for (const url of [encodeURI(name), pathToFileURL(file).href + "#L1"])
    assert.deepEqual(await lookup(url), { name, text: "你好\n" });
  await assert.rejects(lookup("other.txt", encodeURI(name)), /對話/);
  await assert.rejects(lookup("../other.txt"), /專案內/);
  await assert.rejects(lookup("escape.txt"), /專案內/);
  await assert.rejects(lookup("report.html"), /請選擇 TXT/);
  await assert.rejects(lookup("large.txt"), /2 MiB/);
  await assert.rejects(lookup("bad.txt"), /UTF-8/);
});
