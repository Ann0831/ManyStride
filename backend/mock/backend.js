import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createCompletions } from "../completions.js";
import history from "../../shared/history-page.cjs";
import * as lab from "./research.js";

// Fictional projects. No Codex connection, user files or shell execution.
const examples = [
  [
    "山徑日記",
    "步道路線卡片",
    "幫我設計合歡北峰的路線卡。",
    "**合歡北峰**的日間版已完成。山景下方保留海拔、往返距離與預估時間。",
  ],
  [
    "風向資料站",
    "週末風速趨勢",
    "整理各測站的風速資料。",
    "已彙整 **12 座測站** 的逐時資料，並將異常讀值標在報表上。",
  ],
  [
    "拾光相簿",
    "照片自動分類",
    "依照拍攝日期把照片分組。",
    "已將 **128 張相片** 依日期分成 6 本相簿，並移除重複項目。",
    {
      progress: "正在比對拍攝時間和地點，同一天的照片會收進同一本旅途相簿。",
      command: "node group.mjs",
      duration: 26000,
    },
  ],
  [
    "島嶼聲景",
    "環境音波形",
    "讓播放器可以預覽環境音。",
    "**海浪、森林、雨聲** 的波形圖已更新。拖曳時間軸就能試聽。",
  ],
  [
    "山徑日記",
    "路線搜尋與篩選",
    "幫我加上步道篩選條件。",
    "可依**海拔、難度與步行時間**篩選步道，也能儲存常用條件。",
  ],
  [
    "山徑日記",
    "離線地圖",
    "山上沒訊號時也能看地圖嗎？",
    "下載範圍會隨地圖縮放更新。已儲存的路線在飛航模式也能開啟。",
  ],
  [
    "山徑日記",
    "登山裝備清單",
    "整理一份登山裝備清單。",
    "已分成**衣物、飲水、導航與急救**四類，勾選進度會保留在裝置上。",
  ],
  [
    "風向資料站",
    "測站位置",
    "把測站加到地圖。",
    "地圖已標示 12 座測站。點選測站可查看最新風向。",
  ],
  [
    "島嶼聲景",
    "播放清單",
    "按地點整理錄音。",
    "已整理成北海岸、東部山林和離島三份清單。",
  ],
  [
    "漫遊手帳",
    "離線筆記同步",
    "加入離線編輯功能。",
    "已加入離線草稿。網路恢復後會自動同步，保留兩端的修改紀錄。",
  ],
  [
    "潮汐旅店",
    "訂房日曆",
    "確認訂房日曆的顯示。",
    "**14 項測試全部通過**，手機和桌面版的訂房日期顯示一致。",
  ],
];
const now = () => Math.floor(Date.now() / 1000);
const reply = (text) => ({ type: "agentMessage", phase: "final_answer", text });
const user = (text, image) => ({
  type: "userMessage",
  content: [
    ...(text ? [{ type: "text", text }] : []),
    ...(image ? [{ type: "image", url: image }] : []),
  ],
});
const progress = (text) => ({
  type: "agentMessage",
  phase: "commentary",
  text,
});
const command = (command) => ({
  id: randomUUID(),
  type: "commandExecution",
  command,
  status: "inProgress",
});
function picture(night) {
  const bytes = readFileSync(
    new URL(night ? "night.jpg" : "day.jpg", import.meta.url),
  );
  return (
    "\n\n![合歡北峰](data:image/jpeg;base64," + bytes.toString("base64") + ")"
  );
}
const model = {
  model: "gpt-6.3-astra",
  displayName: "GPT-6.3-Astra",
  isDefault: true,
  defaultReasoningEffort: "medium",
  supportedReasoningEfforts: [
    "low",
    "medium",
    "high",
    "xhigh",
    "persistent",
  ].map((reasoningEffort) => ({ reasoningEffort })),
};

export function createMock({ delay = 1, research = false } = {}) {
  const completions = createCompletions();
  const threads = new Map(),
    planModes = new Map(),
    jobs = new Map(),
    approvals = new Map();
  const latest = {},
    revisions = {},
    epoch = randomUUID(),
    base = now();
  const projects = [];
  function add(cwd, name, updatedAt = now()) {
    const id = randomUUID();
    threads.set(id, {
      id,
      cwd,
      name,
      updatedAt,
      model: model.model,
      reasoningEffort: "medium",
      turns: [],
    });
    revisions[id] = 0;
    return id;
  }
  function finish(job, text, image = "", status = "completed") {
    const { id, turn } = job;
    jobs.delete(id);
    approvals.delete(id);
    for (const i of turn.items)
      if (i.status === "inProgress") i.status = status;
    if (text)
      turn.items.push(
        planModes.has(id)
          ? { type: "plan", id: randomUUID(), text }
          : reply(text + image),
      );
    turn.status = status;
    completions.record(id, turn);
    turn.durationMs = Date.now() - job.startedAt;
    const thread = threads.get(id);
    thread.turns.push(turn);
    thread.updatedAt = now();
    latest[id] = text || "已中斷";
    revisions[id]++;
  }
  function later(job, ms, step) {
    setTimeout(() => {
      if (jobs.get(job.id) === job) step();
    }, ms * delay).unref();
  }
  function start(id, message) {
    const job = {
      id,
      startedAt: Date.now(),
      turn: { id: randomUUID(), status: "inProgress", items: [message] },
    };
    jobs.set(id, job);
    revisions[id]++;
    return job;
  }
  const conversations = research ? lab.examples : examples;
  for (const [
    index,
    [project, name, prompt, result, background],
  ] of conversations.entries()) {
    const cwd = "/Studio/" + project;
    if (research ? !projects.includes(cwd) : index < 4) projects.push(cwd);
    const id = add(cwd, name, base - index * 3800);
    latest[id] = background?.progress ?? result;
    if (background) {
      const job = start(id, user(prompt));
      job.turn.items.push(
        progress(background.progress),
        command(background.command),
      );
      later(job, background.duration, () => finish(job, result));
    } else {
      threads.get(id).turns.push({
        id: randomUUID(),
        status: "completed",
        items: [
          user(prompt),
          progress("整理專案資料"),
          reply(
            result +
              (research
                ? lab.details[index] || ""
                : index === 0
                  ? picture(false)
                  : ""),
          ),
        ],
      });
    }
  }
  function send(a) {
    const text = a.inputPreview || a.text?.trim();
    if (!text && !a.image && !a.filename) throw Error("請輸入訊息或附加檔案");
    const id =
      a.id ||
      add(
        a.cwd?.trim() || projects[0],
        text?.slice(0, 60) || a.filename || "圖片",
      );
    const thread = threads.get(id);
    if (!thread) throw Error("找不到模擬對話");
    const message = user(text, a.image);
    if (a.inputPreview)
      message.content[0] = { type: "inputFile", preview: a.inputPreview, inputId: a.inputId };
    if (a.filename)
      message.content.push({ type: "attachment", name: a.filename });
    if (a.steer) {
      const job = jobs.get(id);
      if (!job || job.turn.id !== a.turnId) throw Error("此回合已結束");
      job.turn.items.push(message);
      return { id };
    }
    if (jobs.has(id)) throw Error("對話已執行中");
    thread.updatedAt = now();
    thread.reasoningEffort = a.effort || thread.reasoningEffort;
    if (a.collaborationMode === "plan")
      planModes.set(id, {
        model: thread.model,
        effort: thread.reasoningEffort,
      });
    else if (a.collaborationMode === "default") planModes.delete(id);
    const job = start(id, message);
    if (planModes.has(id)) {
      later(job, 900, () =>
        finish(
          job,
          "1. 確認需求與驗收條件。\n2. 列出受影響的模組。\n3. 規劃修改與回歸測試。",
        ),
      );
      return { id, turn: job.turn.id };
    }
    const items = job.turn.items;
    const task = research && lab.researchTask(thread, text);
    if (task) {
      job.task = task;
      later(job, 1400, () => items.push(progress(task.progress)));
      later(job, 2700, () => items.push(command(task.command)));
      later(job, task.duration, () => {
        if (!task.approval) return finish(job, task.result, task.detail());
        approvals.set(id, {
          id: randomUUID(),
          method: "item/commandExecution/requestApproval",
          decisions: ["accept", "decline"],
          p: { threadId: id, cwd: thread.cwd, ...task.approval },
        });
      });
      return { id, turn: job.turn.id };
    }
    const night = /夜間|夜景|星空|深色/.test(text);
    const wind = /風速|測站/.test(text);
    later(job, 1500, () =>
      items.push(
        progress(night ? "調整夜間配色與星空圖層" : "整理資料並檢查輸入"),
      ),
    );
    later(job, 3000, () =>
      items.push(command(wind ? "node compare.mjs" : "npm run build")),
    );
    if (night || /測試|批准/.test(text)) {
      job.night = night;
      later(job, 10000, () =>
        approvals.set(id, {
          id: randomUUID(),
          method: "item/commandExecution/requestApproval",
          decisions: ["accept", "decline"],
          p: {
            threadId: id,
            cwd: thread.cwd,
            command: night ? "npm run test:visual" : "npm test",
            reason: night
              ? "允許執行視覺測試，比對日間與夜間的路線卡片嗎？"
              : "允許執行專案測試嗎？",
          },
        }),
      );
    } else {
      later(job, wind ? 8300 : 5100, () =>
        finish(
          job,
          wind
            ? "週六平均風速 **3.2 m/s**，週日 **5.8 m/s**。週六的風速較低。"
            : "已完成模擬任務，沒有變更任何檔案。",
        ),
      );
    }
    return { id, turn: job.turn.id };
  }
  function answer(a) {
    const q = [...approvals.values()].find((q) => q.id === a.key);
    if (!q || !q.decisions.includes(a.decision)) throw Error("無效的批准請求");
    const id = q.p.threadId,
      job = jobs.get(id);
    approvals.delete(id);
    if (a.decision === "decline")
      finish(
        job,
        job.task ? "已取消評估，未使用 GPU。" : "已取消測試，保留原本的版本。",
        "",
        "interrupted",
      );
    else if (job.task) {
      job.turn.items.push(command(q.p.command));
      later(job, 5600, () => finish(job, job.task.result, job.task.detail()));
    } else {
      job.turn.items.push(command(q.p.command));
      later(job, 3400, () =>
        job.night
          ? finish(
              job,
              "**夜間版已完成**。月光、星空與山稜都已更新，路線資訊維持原位。",
              picture(true),
            )
          : finish(job, "**測試通過**，所有模擬案例均符合預期。"),
      );
    }
    return {};
  }
  const skills = [
    ["review-notes", "Check notes for unsupported claims."],
    ["plot-results", "Compare measurements in a chart."],
    ["edit-abstract", "Review a research abstract for clarity."],
    ["check-units", "Check physical units and dimensional consistency."],
    ["summarize-papers", "Compare findings and limitations across papers."],
    ["prepare-slides", "Turn a report into a short slide outline."],
    ["write-captions", "Describe a figure and its main result."],
    ["review-training", "Summarize model training logs."],
    ["clean-data", "Check tables for missing or inconsistent values."],
    ["document-api", "Write examples for API endpoints."],
    ["test-plan", "Draft a test plan for a proposed feature."],
    ["audit-layout", "Check layouts at narrow viewport widths."],
    ["compare-runs", "Compare results from two experiments."],
    ["review-citations", "Verify references against source notes."],
    ["plan-interview", "Prepare focused research questions."],
    ["release-notes", "Summarize user-facing changes."],
    ["review-accessibility", "Check keyboard and screen reader access."],
    ["localize-ui", "Review user interface translations."],
  ].map(([name, body], i) => ({
    id: i ? "native:mock-" + name : "native:mock-review",
    category: "native",
    source: "plugin",
    name,
    nativeName: name,
    body,
    cwds: projects,
    path: "mock/skills/" + name + "/SKILL.md",
    updatedAt: (base - i * 3600) * 1000,
  }));
  return function action(a) {
    switch (a.op) {
      case "skillDocument":
      case "automaticSkills":
        if (a.skillId) {
          const s = skills.find((s) => s.id === a.skillId);
          if (!s) throw Error("無法使用");
          return {
            document:
              "---\nname: " +
              s.name +
              "\ndescription: " +
              s.body +
              "\n---\n\n" +
              s.body,
          };
        }
        return { skills, skipped: 0 };
      case "skills":
        return { skills };
      case "list":
        return {
          projects,
          data: [...threads.values()].map(({ turns, ...summary }) => summary),
        };
      case "models":
        return [model];
      case "persistent":
        return [...jobs.keys()]
          .map((id) => threads.get(id))
          .filter((t) => t.reasoningEffort === "persistent")
          .map(({ id, name, cwd }) => ({ id, name, cwd }));
      case "quota": {
        const weekly = {
          minutes: 10080,
          remaining: 72,
          resetsAt: base + 186400,
        };
        if (research)
          return { planType: "pro", windows: [weekly], checkedAt: Date.now() };
        return {
          windows: [
            { minutes: 300, remaining: 86, resetsAt: base + 14400 },
            weekly,
          ],
          checkedAt: Date.now(),
        };
      }
      case "read": {
        const thread = threads.get(a.id);
        return a.paged && thread
          ? { ...thread, ...history.slicePage(thread.turns, a.cursor) }
          : thread;
      }
      case "live":
        return jobs.get(a.id)?.turn || null;
      case "state":
        return {
          epoch,
          planModes: Object.fromEntries(planModes),
          shared: true,
          owned: [...threads.keys()],
          cwd: projects[0],
          latest,
          revisions,
          active: [...jobs.keys()],
          ...completions.snapshot(),
          requests: [...approvals.values()],
          turns: Object.fromEntries(
            [...jobs].map(([id, j]) => [id, j.turn.id]),
          ),
          activity: Object.fromEntries(
            [...jobs].map(([id, j]) => {
              const { type, status, phase } = j.turn.items.at(-1);
              return [id, { type, status, phase }];
            }),
          ),
        };
      case "send":
        return send(a);
      case "answer":
        return answer(a);
      case "stop": {
        const job = jobs.get(a.id);
        if (!job || job.turn.id !== a.turnId) throw Error("此回合已結束");
        finish(job, "", "", "interrupted");
        return {};
      }
      default:
        throw Error("模擬模式不會連接桌面或開啟本機檔案。");
    }
  };
}
