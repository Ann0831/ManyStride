// Only public display fields cross the workspace stream. Never forward a tool
// item wholesale (it may include a script, output, image data or a patch).
const short = (value) =>
  typeof value === "string" ? value.slice(0, 120) : undefined;
const file = (value) =>
  typeof value === "string" ? short(value.split(/[/\\]/).pop()) : undefined;
function commandProgram(command) {
  if (typeof command !== "string") return;
  return file(
    command
      .trim()
      .replace(/^(?:\S*\/)?(?:ba|z|da)?sh\s+-\w*c\s+['"]?/, "")
      .match(/^[\w./+-]+(?=\s|$|['"])/)?.[0],
  );
}

function actionPreview(item) {
  const { type } = item;
  switch (type) {
    case "commandExecution":
      return {
        type,
        command: commandProgram(item.command),
        commandActions: item.commandActions?.slice(0, 3).map((a) => ({
          type: short(a.type),
          name: file(a.path) || file(a.name),
          query: short(a.query),
        })),
      };
    case "imageView":
      return { type, path: file(item.path) };
    case "imageGeneration":
    case "fileChange":
    case "contextCompaction":
      return { type };
    case "webSearch":
      return { type, query: short(item.query || item.action?.query) };
    case "subAgentActivity":
    case "collabAgentToolCall":
    case "mcpToolCall":
    case "dynamicToolCall":
    case "functionCall":
    case "functionCallOutput":
      return {
        type,
        tool: short(item.tool || item.name),
        server: short(item.server),
      };
  }
}

function cardProgress(turn) {
  // A thinking interval can follow a short-lived tool call before the next
  // snapshot. Keep the last public step until a new message or operation arrives.
  const item = turn.items.findLast((i) => i.type !== "reasoning");
  const step = short(
    turn.planSteps?.find((s) => s.status === "inProgress")?.step,
  );
  const action = item && actionPreview(item);
  const reply =
    item?.type === "plan" ||
    (item?.type === "agentMessage" &&
      ["final_answer", "partial_answer"].includes(item.phase))
      ? item.text?.slice(-500)
      : undefined;
  const status =
    action &&
    (item.status === "failed" || item.status === "completed"
      ? item.status
      : item !== turn.items.at(-1)
        ? "previous"
        : undefined);
  return { step, action, reply, status };
}

module.exports = { cardProgress, commandProgram };
