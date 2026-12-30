import progressPreview from "../../../shared/card-progress.cjs";
import { language, tr } from "./i18n/index.js";

const units = new Map();
function unit(value, name) {
  const key = language + name;
  if (!units.has(key))
    units.set(
      key,
      new Intl.NumberFormat(language, { style: "unit", unit: name }),
    );
  return units.get(key).format(value);
}

// Codex provides turn timestamps in seconds, item timestamps in milliseconds.
export function elapsed(turn) {
  let ms = turn.durationMs;
  if (!Number.isFinite(ms) || ms < 0) {
    if (Number.isFinite(turn.startedAt) && Number.isFinite(turn.completedAt))
      ms =
        (turn.completedAt - turn.startedAt) *
        (turn.startedAt >= 1e12 ? 1 : 1000);
    else {
      const start = turn.items.find((i) =>
        Number.isFinite(i.startedAtMs),
      )?.startedAtMs;
      const end = turn.items.findLast((i) =>
        Number.isFinite(i.completedAtMs),
      )?.completedAtMs;
      ms = end - start;
    }
  }
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return unit(Math.round(ms), "millisecond");
  const seconds = Math.round(ms / 1000);
  return [
    seconds >= 3600 && unit(Math.floor(seconds / 3600), "hour"),
    Math.floor(seconds / 60) % 60 &&
      unit(Math.floor(seconds / 60) % 60, "minute"),
    seconds % 60 && unit(seconds % 60, "second"),
  ]
    .filter(Boolean)
    .join(" ");
}

const basename = (path) => path?.split(/[/\\]/).pop();
function shellText(command) {
  const text = command?.trim() ?? "";
  return (
    text.match(/^(?:\S*\/)?(?:ba|z|da)?sh\s+-\w*c\s+(['"])([\s\S]*)\1$/)?.[2] ??
    text
  );
}

function actionLabel(action) {
  const name = action.path?.split(/[/\\]/).filter(Boolean).pop() || action.name;
  switch (action.type) {
    case "read":
      return [tr("已讀取"), name].filter(Boolean).join(" ");
    case "listFiles":
      return [tr("已列出檔案"), name].filter(Boolean).join(" ");
    case "search":
      return name && action.query
        ? tr("已搜尋 {file} 中的 {query}", { file: name, query: action.query })
        : [tr("已搜尋"), action.query || name].filter(Boolean).join(" ");
    default:
      return "";
  }
}

export function commandSummary(item) {
  const actions = item.commandActions?.map(actionLabel);
  if (actions?.length && actions.every(Boolean))
    return [...new Set(actions)].join(" · ");
  const command = shellText(item.command).replace(/\s+/g, " ");
  const preview = command.length > 150 ? command.slice(0, 149) + "…" : command;
  return [tr("已執行"), preview].filter(Boolean).join(" ");
}

function commandLabel(item) {
  const actions = new Set();
  for (const action of item.commandActions ?? []) {
    const name = basename(action.path) || action.name;
    switch (action.type) {
      case "read":
        actions.add([tr("讀取檔案"), name].filter(Boolean).join(" "));
        break;
      case "listFiles":
        actions.add([tr("列出檔案"), name].filter(Boolean).join(" "));
        break;
      case "search":
        actions.add(
          [tr("搜尋檔案"), action.query || name].filter(Boolean).join(" "),
        );
        break;
    }
  }
  if (actions.size) return [...actions].join(" · ");
  // Keep shell arguments and multi-line scripts behind the disclosure.
  const program = progressPreview.commandProgram(item.command);
  return [tr("執行指令"), program].filter(Boolean).join(" ");
}

// Plain labels only. The caller chooses textContent or escapes for markup.
export function describeActivity(item, live = false) {
  let action, target;
  switch (item.type) {
    case "commandExecution":
      return commandLabel(item);
    case "imageView":
      action = tr("查看圖片");
      target = basename(item.path);
      break;
    case "imageGeneration":
      action = tr("生成圖片");
      target = basename(item.savedPath);
      break;
    case "fileChange":
      action = tr("修改檔案");
      if (live) return action;
      target = item.changes?.map((c) => basename(c.path)).join(", ");
      break;
    case "webSearch":
      action = tr("網路搜尋");
      target = item.query || item.action?.query || item.action?.url;
      break;
    case "contextCompaction":
      return tr("整理上下文");
    case "subAgentActivity":
    case "collabAgentToolCall":
      action = tr("子代理活動");
      target = item.agentPath || item.tool;
      break;
    case "mcpToolCall":
    case "dynamicToolCall":
    case "functionCall":
    case "functionCallOutput":
      action = tr("使用工具");
      target = [item.server, item.tool || item.name]
        .filter(Boolean)
        .join(" · ");
      break;
    default:
      return item.tool || item.name || item.query || "";
  }
  return [action, target].filter(Boolean).join(" ");
}

// Scope the list to this turn. A project-wide Git diff would also include
// unrelated edits by the user and other sessions working in the same folder.
export function editedFiles(items, cwd = "") {
  const root = cwd && cwd.replace(/\/+$/, "") + "/";
  const relative = (path) =>
    root && path.startsWith(root)
      ? path.slice(root.length)
      : path.replace(/^\.\//, "");
  const files = new Map();
  for (const item of items) {
    if (
      item.type !== "fileChange" ||
      (item.status && item.status !== "completed")
    )
      continue;
    for (const change of item.changes ?? []) {
      if (!change.path) continue;
      const from = relative(change.path);
      const to = change.kind?.movePath ? relative(change.kind.movePath) : from;
      const original = files.get(from) ?? from;
      if (from !== to) files.delete(from);
      files.set(to, original);
    }
  }
  return Array.from(files, ([path, from]) =>
    from === path ? path : from + " → " + path,
  );
}
