import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { connect } from "../backend/bridge.js";
const home = fs.mkdtempSync("/tmp/manystride-test-"),
  sock = home + "/api.sock";
process.env.CODEX_HOME = home;
process.env.RUST_LOG = "error";
process.env.MANYSTRIDE_TEST_SOCKET = sock;
const fixture = http.createServer(async (req, res) => {
  for await (const chunk of req) {
  }
  if (!req.url.endsWith("/responses")) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const emit = (type, content) =>
    res.write(
      "event: " +
        type +
        "\ndata: " +
        JSON.stringify({ type, ...content }) +
        "\n\n",
    );
  emit("response.created", { response: { id: "r" + step } });
  console.log("mock", step);
  const item =
    step % 2 === 0
      ? {
          type: "function_call",
          name: "exec_command",
          arguments: JSON.stringify({ cmd: "printf 'shared test'" }),
          call_id: "c" + step,
          id: "fc" + step,
        }
      : {
          type: "message",
          role: "assistant",
          id: "m" + step,
          content: [{ type: "output_text", text: "done" }],
        };
  emit("response.output_item.done", { item });
  emit("response.completed", {
    response: { id: "r" + step, status: "completed", output: [item] },
  });
  step++;
  res.end();
});
let step = 0;
await new Promise((r) => fixture.listen(0, "127.0.0.1", r));
fs.writeFileSync(
  home + "/config.toml",
  `model = "gpt-5.1-codex"
model_provider = "fixture"
[model_providers.fixture]
name="fixture"
base_url = "http://127.0.0.1:${fixture.address().port}/v1"
wire_api = "responses"
`,
);
const events = [[], []];
function listen(n) {
  return (msg, write) => {
    events[n].push({ ...msg, write });
    if (
      msg.id != null ||
      [
        "turn/started",
        "turn/completed",
        "serverRequest/resolved",
        "error",
      ].includes(msg.method)
    )
      console.log(
        n,
        msg.method,
        msg.id ?? "",
        msg.params?.turn?.error?.message || msg.params?.error?.message || "",
      );
  };
}
async function until(cb) {
  for (let i = 0; i < 180; i++) {
    if (await cb()) return;
    await wait(50);
  }
  throw Error("Timeout " + cb);
}
const a = connect(listen(0), {
  command: "./backend/desktop-cli",
  args: ["app-server", "--analytics-default-enabled"],
  name: "desktop_fixture",
});
let b, web;
const timer = setTimeout(() => {
  console.log("timed out");
  a.close();
  b?.close();
  process.exitCode = 1;
}, 24000);
try {
  await a.ready;
  await until(() => fs.existsSync(sock));
  b = connect(listen(1), { socket: sock });
  await b.ready;
  const { thread } = await a.call("thread/start", {
    cwd: home,
    approvalPolicy: "untrusted",
    sandbox: "read-only",
    approvalsReviewer: "user",
  });
  const threadId = thread.id;
  assert.ok((await b.call("thread/loaded/list", {})).data.includes(threadId));
  for (const [i, client] of [a, b].entries()) {
    for (const list of events) list.length = 0;
    await client.call("turn/start", {
      threadId,
      input: [{ type: "text", text: "fixture", text_elements: [] }],
    });
    if (!i) {
      await wait(500);
      const resumed = await b.call("thread/resume", { threadId });
      assert.equal(resumed.thread.id, threadId);
      console.log("shared", resumed.approvalPolicy);
    }
    const request = (list) =>
      list.find((e) => e.method.endsWith("/requestApproval"));
    await until(() => events.every(request));
    const { id, write } = request(events[1 - i]);
    write({ id, result: { decision: "decline" } });
    await until(() =>
      events.every(
        (list) =>
          list.some((e) => e.method === "serverRequest/resolved") &&
          list.some((e) => e.method === "turn/completed"),
      ),
    );
  }
  console.log("bidirectional approvals OK");
  b.close();
  web = spawn(process.execPath, ["backend/server.js", "--port=0", "--shared"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const url = await new Promise((r) =>
    web.stdout.once("data", (d) => r(d.toString().trim())),
  );
  const api = async (op, args = {}) => {
    const r = await fetch(url + "/api", {
      method: "POST",
      headers: { origin: url, "Content-Type": "application/json" },
      body: JSON.stringify({ op, ...args }),
    });
    if (!r.ok) throw Error(await r.text());
    return r.json();
  };
  const state = () => api("state", { watch: [threadId] });
  const image =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  for (const i of [0, 1]) {
    events[0].length = 0;
    if (!i) {
      await a.call("turn/start", {
        threadId,
        input: [{ type: "text", text: "fixture", text_elements: [] }],
      });
      await until(() => events[0].some((e) => e.id != null));
    } else await api("send", { id: threadId, text: "", image });
    await until(async () => (await state()).requests.length);
    const snapshot = await state();
    console.log(
      "HTTP shared / active / approvals",
      snapshot.shared,
      snapshot.active.length,
      snapshot.requests.length,
    );
    assert.equal(snapshot.shared, true);
    assert.ok(snapshot.active.includes(threadId));
    const key = snapshot.requests[0].id;
    if (!i) await api("answer", { key, decision: "accept" });
    else {
      const req = events[0].find((e) => e.id != null);
      req.write({ id: req.id, result: { decision: "decline" } });
    }
    await until(
      () =>
        events[0].some((e) => e.method === "serverRequest/resolved") &&
        events[0].some((e) => e.method === "turn/completed"),
    );
    await until(
      async () =>
        !(await state()).requests.length && !(await state()).active.length,
    );
    await assert.rejects(api("answer", { key, decision: "accept" }));
    if (i) {
      const history = await api("read", { id: threadId });
      const user = history.turns
        .at(-1)
        .items.find((item) => item.type === "userMessage");
      assert.equal(
        user.content.find((part) => part.type === "image")?.url,
        image,
      );
      console.log("Image-only round trip OK");
    }
  }
  events[0].length = 0;
  await a.call("turn/start", {
    threadId,
    input: [{ type: "text", text: "interrupt fixture", text_elements: [] }],
  });
  await until(async () => (await state()).requests.length);
  const active = await state();
  await assert.rejects(api("stop", { id: threadId, turnId: "stale" }));
  await api("send", {
    id: threadId,
    steer: true,
    turnId: active.turns[threadId],
    text: "follow up",
  });
  await api("stop", { id: threadId, turnId: active.turns[threadId] });
  await until(() =>
    events[0].some(
      (e) =>
        e.method === "turn/completed" && e.params.turn.status === "interrupted",
    ),
  );
  await until(
    async () =>
      !(await state()).requests.length && !(await state()).active.length,
  );
  console.log("Workspace API and steer / interrupt OK");
} finally {
  web?.kill();
  clearTimeout(timer);
  b?.close();
  a.close();
  fixture.close();
  fixture.closeAllConnections();
}
