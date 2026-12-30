import brand from "../shared/brand.json" with { type: "json" };
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { openSocket } from "./transport.js";
export function connect(
  onEvent,
  {
    socket,
    command = "codex",
    args = ["app-server", "--stdio"],
    onClose = () => {},
    name = "manystride_workspace",
  } = {},
) {
  const child = socket
    ? null
    : spawn(command, args, { stdio: ["pipe", "pipe", "inherit"] });
  const ws = socket ? openSocket(socket) : null;
  let seq = 0,
    dead = false;
  const pending = new Map();
  function fail() {
    if (dead) return;
    dead = true;
    for (const p of pending.values()) p.reject(Error("Codex 已離線"));
    pending.clear();
    onClose();
  }
  function write(data) {
    if (dead) throw Error("Codex 已離線");
    if (ws) ws.send(JSON.stringify(data));
    else child.stdin.write(JSON.stringify(data) + "\n");
  }
  function call(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      write({ id, method, params });
      pending.set(id, { resolve, reject });
    });
  }
  function receive(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.method) {
      if (!dead) onEvent(msg, write);
      return;
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error) p.reject(Error(msg.error.message));
    else p.resolve(msg.result);
  }
  let opening;
  if (ws) {
    opening = new Promise((resolve, reject) => {
      ws.once("open", resolve);
      ws.once("error", reject);
      ws.once("close", () => reject(Error("共用連線中斷")));
    });
    ws.on("message", receive).on("error", fail).on("close", fail);
  } else {
    child.on("error", fail).on("close", fail);
    child.stdin.on("error", fail);
    createInterface({ input: child.stdout }).on("line", receive);
  }
  const ready = Promise.resolve(opening)
    .then(() =>
      call("initialize", {
        clientInfo: { name, title: brand.name, version: "1.1.0" },
        capabilities: { experimentalApi: true, requiredHumanApproval: true },
      }),
    )
    .then(() => write({ method: "initialized" }));
  ready.catch(fail);
  return {
    ready,
    call: async (...args) => {
      await ready;
      return call(...args);
    },
    close: () => {
      if (ws) ws.close();
      else child.kill();
    },
    online: () => !dead,
  };
}
