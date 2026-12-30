import progressPreview from "../shared/card-progress.cjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  describeActivity,
  editedFiles,
  elapsed,
} from "../frontend/src/shared/activity.js";
import { setLanguage } from "../frontend/src/shared/i18n/index.js";
import { renderTurn } from "../frontend/src/features/conversation/timeline.js";

setLanguage("zh-Hant");

test("edited files appear only after the turn, once per relative path", () => {
  const edit = (path, status = "completed") => ({
    type: "fileChange",
    status,
    changes: [{ path }],
  });
  const items = [
    edit("/project/src/index.js"),
    edit("./src/index.js"),
    edit("test/index.js"),
    edit("docs/<draft>.md"),
    edit("ignored", "failed"),
    edit("denied", "declined"),
    edit("pending", "inProgress"),
    { type: "agentMessage", phase: "final_answer", text: "完成工作" },
  ];
  const turn = { id: "turn", status: "completed", items };
  assert.equal(describeActivity(items[0], true), "修改檔案");
  assert.doesNotMatch(renderTurn(turn, 0, true), /editedFiles|index\.js/);
  assert.doesNotMatch(
    renderTurn({ ...turn, status: "inProgress" }, 0, false),
    /editedFiles/,
  );
  assert.deepEqual(editedFiles(items, "/project/"), [
    "src/index.js",
    "test/index.js",
    "docs/<draft>.md",
  ]);
  const html = renderTurn(turn, 0, false, "/project");
  assert.match(html, /完成工作.*class="editedFiles".*已編輯 3 個檔案/s);
  const list = html.split('class="editedFiles"')[1].replace(/<[^>]+>/g, "");
  assert.equal(list.match(/src\/index\.js/g).length, 1);
  assert.match(list, /docs\/&lt;draft&gt;\.md/);
  assert.doesNotMatch(list, /project|ignored|denied|pending/);
  assert.doesNotMatch(
    renderTurn({ items: [edit("a", "failed")] }, 0, false),
    /editedFiles/,
  );
});

test("renames followed by edits show a single entry", () => {
  assert.deepEqual(
    editedFiles([
      {
        type: "fileChange",
        status: "completed",
        changes: [
          { path: "old.md", kind: { type: "update", movePath: "new.md" } },
          { path: "new.md" },
        ],
      },
    ]),
    ["old.md → new.md"],
  );
});

test("elapsed uses native duration, second timestamps or millisecond item boundaries", () => {
  assert.equal(
    elapsed({ durationMs: 3661000, startedAt: 0, completedAt: 1 }),
    "1 小時 1 分鐘 1 秒",
  );
  assert.equal(
    elapsed({ durationMs: null, startedAt: 10, completedAt: 75 }),
    "1 分鐘 5 秒",
  );
  assert.equal(
    elapsed({ items: [{ startedAtMs: 9000 }, { completedAtMs: 11000 }] }),
    "2 秒",
  );
  assert.equal(elapsed({ items: [], startedAt: 1, completedAt: null }), "");
  assert.equal(elapsed({ items: [], startedAt: 10, completedAt: 2 }), "");
});

test("a single process keeps named actions in order without repeating final results", () => {
  const turn = {
    id: "turn",
    status: "completed",
    durationMs: 72000,
    items: [
      { type: "agentMessage", phase: "commentary", text: "先檢查" },
      {
        type: "commandExecution",
        command: "cat sample",
        commandActions: [{ type: "read", path: "/tmp/example.md" }],
      },
      { type: "imageView", path: "/tmp/<preview>.png", id: "view" },
      { type: "imageGeneration", id: "art", hasImage: true },
      {
        type: "fileChange",
        changes: [{ path: "docs/test.md", diff: "+ demo" }],
      },
      { type: "webSearch", query: "example" },
      { type: "mcpToolCall", tool: "lookup", server: "docs" },
      { type: "agentMessage", phase: "final_answer", text: "全部完成" },
    ],
  };
  const html = renderTurn(turn, 0, false);
  assert.equal(html.match(/class="process"/g).length, 1);
  assert.match(html, /執行過程 · 1 分鐘 12 秒 · 7 項/);
  assert.match(
    html,
    /先檢查.*已讀取 example.md.*查看圖片 &lt;preview&gt;.png.*生成圖片.*已編輯 test.md.*網路搜尋 example.*使用工具 docs · lookup/s,
  );
  assert.match(html, /<\/div><\/details>.*data-item-id="art".*全部完成/s);
  assert.equal(html.match(/全部完成/g).length, 1);
  assert.equal(
    describeActivity({
      type: "commandExecution",
      command: "/bin/zsh -lc 'npm test'",
    }),
    "執行指令 npm",
  );
});

const cmd = (id, command, extra = {}) => ({
  type: "commandExecution",
  id,
  command,
  status: "completed",
  ...extra,
});

test("plan steps and commentary do not wrap commands or render inferred titles", () => {
  const items = [
    { type: "agentMessage", phase: "commentary", text: "我會先檢查設定。" },
    cmd("a", "cat a", { planStep: "同一任務" }),
    { type: "reasoning", summary: [], content: ["sensitive"] },
    cmd("b", "echo '<img>'", {
      planStep: "同一任務",
      status: "failed",
      exitCode: 1,
    }),
    { type: "agentMessage", phase: "final_answer", text: "結果" },
  ];
  for (const live of [false, true]) {
    const html = renderTurn({ items }, 0, live);
    assert.doesNotMatch(html, /commandGroup|同一任務|sensitive|<img>/);
    assert.match(
      html,
      /已執行 cat a.*已執行 echo '&lt;img&gt;'.*離開代碼 1.*結果/s,
    );
    assert.equal(html.match(/class="activityStep"/g).length, 2);
    if (!live) assert.match(html, /執行過程 · 3 項/);
  }
});

test("flat activity lists mixed operations, exit codes and compaction in order", () => {
  const items = [
    {
      type: "agentMessage",
      phase: "commentary",
      text: "我會先整理任務群組與進度標題，再做測試。",
    },
    cmd("a", "/bin/zsh -lc 'pwd; git status'"),
    cmd("b", "cat sessions.js", {
      commandActions: [{ type: "read", path: "src/sessions.js" }],
    }),
    cmd("c", "rg plan README.md", {
      commandActions: [{ type: "search", query: "plan", path: "README.md" }],
    }),
    cmd("d", "ls", { commandActions: [{ type: "listFiles" }] }),
    cmd("e", "rg AGENTS", {
      commandActions: [{ type: "search", query: "AGENTS" }],
      exitCode: 1,
    }),
    { type: "contextCompaction", id: "compact" },
    { type: "agentMessage", phase: "commentary", text: "接下來測試分組邏輯。" },
    cmd("f", "npm test"),
  ];
  const html = renderTurn({ items }, 0, false);
  assert.match(
    html,
    /整理任務群組與進度標題.*已執行 pwd; git status.*已讀取 sessions.js.*已搜尋 README.md 中的 plan.*已列出檔案.*已搜尋 AGENTS.*離開代碼 1.*上下文已自動精簡.*測試分組邏輯.*已執行 npm test/s,
  );
  assert.doesNotMatch(html, /commandGroup/);
  assert.match(html, /執行過程 · 9 項/);
});

test("public summaries stay separate from commands without exposing raw reasoning", () => {
  const items = [
    {
      type: "reasoning",
      summary: ["**核對相依性**\n\n公開摘要"],
      content: ["raw"],
    },
    cmd("a", "pwd"),
    cmd("b", "git status"),
    { type: "reasoning", summary: ["說明內容"], content: ["secret"] },
    cmd("c", "node --test"),
    cmd("d", "npm test"),
  ];
  const html = renderTurn({ items }, 0, true);
  assert.match(
    html,
    /核對相依性.*已執行 pwd.*已執行 git status.*說明內容.*已執行 node --test.*已執行 npm test/s,
  );
  assert.doesNotMatch(html, /raw|secret|commandGroup/);
});

test("one completed history follows the last steer and includes activities from both sides", () => {
  const user = (text) => ({
    type: "userMessage",
    content: [{ type: "text", text }],
  });
  const items = [
    user("第一則要求"),
    cmd("first", "pwd"),
    { type: "agentMessage", phase: "partial_answer", text: "階段報告" },
    user("中途追加"),
    cmd("second", "npm test"),
    { type: "agentMessage", phase: "final_answer", text: "最後的回覆" },
  ];
  const turn = {
    id: "steered",
    status: "completed",
    durationMs: 652121,
    items,
  };
  const html = renderTurn(turn, 0, false);
  assert.equal(html.match(/class="process"/g).length, 1);
  assert.match(
    html,
    /第一則要求.*階段報告.*中途追加.*class="turnResult".*執行過程 · 10 分鐘 52 秒 · 2 項.*pwd.*npm test.*<\/details>.*最後的回覆/s,
  );
  assert.doesNotMatch(renderTurn(turn, 0, true), /turnResult|class="process"/);
  const stopped = renderTurn(
    { ...turn, status: "interrupted", items: items.slice(0, 4) },
    0,
    false,
  );
  assert.match(stopped, /中途追加.*class="process".*pwd/s);
  const noSteps = renderTurn(
    { ...turn, items: [user("單純提問"), items.at(-1)] },
    0,
    false,
  );
  assert.match(
    noSteps,
    /單純提問.*class="processTime".*10 分鐘 52 秒.*最後的回覆/s,
  );
});

test("per-file diffs sit between inspection and validation in the original order", () => {
  const items = [
    {
      type: "agentMessage",
      phase: "commentary",
      text: "我會把已完成回合的指令群組改成預設收合，執行中的群組維持展開。",
    },
    cmd("a", "pwd; git status"),
    { type: "reasoning", summary: [] },
    cmd("b", "sed -n '1,24p' src/view.js"),
    {
      type: "fileChange",
      id: "patch",
      status: "completed",
      changes: [
        {
          path: "src/<demo>.js",
          diff: "--- a/demo\n+++ b/demo\n@@ -1 +1 @@\n-before\n+<after>\n@@ -5 +5 @@\n+second",
        },
        { path: "tests/demo.test.js", diff: "@@ -0,0 +1 @@\n+test" },
      ],
    },
    cmd(
      "c",
      "git diff --check && node --test tests/demo.test.js && npm run build",
    ),
    cmd("d", "node --test tests/other.test.js"),
  ];
  const html = renderTurn({ items }, 0, false);
  assert.match(html, /執行過程 · 6 項/);
  assert.match(
    html,
    /已執行 pwd.*已執行 sed.*已編輯 &lt;demo&gt;.js.*editAdded">\+2.*editRemoved">−1.*&lt;after&gt;.*已編輯 demo.test.js.*已執行 git diff.*已執行 node --test/s,
  );
  assert.doesNotMatch(html, /commandGroup|<demo>|<after>/);
  assert.equal(html.match(/class="editedFiles"/g).length, 1);
  const live = renderTurn({ items }, 0, true);
  assert.doesNotMatch(live, /editAdded|editedFiles|已編輯|&lt;after&gt;/);
});

test("live cards keep the last visible action without command arguments, output or reasoning", () => {
  const { cardProgress } = progressPreview;
  const tool = {
    type: "commandExecution",
    command: "/bin/zsh -lc 'npm test --secret'",
    aggregatedOutput: "secret",
    status: "completed",
    commandActions: [
      { type: "read", path: "/secret/app.js", command: "secret" },
    ],
  };
  const turn = {
    items: [tool, { type: "reasoning", text: "secret", summary: ["secret"] }],
    planSteps: [{ step: "讀取專案", status: "inProgress" }],
  };
  const preview = cardProgress(turn);
  assert.equal(preview.step, "讀取專案");
  assert.equal(preview.action.command, "npm");
  assert.equal(preview.status, "completed");
  assert.equal(describeActivity(preview.action, true), "讀取檔案 app.js");
  assert.doesNotMatch(JSON.stringify(preview), /secret/);
  turn.items.push({ type: "userMessage", text: "secret" });
  assert.equal(cardProgress(turn).action, undefined);
  turn.items.push({ type: "plan", text: "x".repeat(1000) + "最新" });
  assert.equal(cardProgress(turn).reply.length, 500);
  assert.ok(cardProgress(turn).reply.endsWith("最新"));
});
