// Preserve the Desktop client's own initialization, MCP settings and JSON-RPC IDs.
// A second independent WebSocket goes to the same Codex process from ManyStride.
import fs from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";
import { openSocket, endpoint, directory, testSocket } from "./transport.js";
const [cli, ...args] = process.argv.slice(2);
const command = args.indexOf("app-server");
if (args[command + 1] && !args[command + 1].startsWith("-")) {
  const proc = spawn(cli, args, { stdio: "inherit" });
  proc.on("exit", (code) => process.exit(code ?? 1));
} else {
  const dir = testSocket ? process.env.CODEX_HOME : directory;
  fs.mkdirSync(dir, { mode: 0o700, recursive: true });
  const info = fs.lstatSync(dir);
  if (!info.isDirectory() || info.uid !== process.getuid() || info.mode & 0o077)
    throw Error("共享目錄須為私人目錄 (0700)");
  // Desktop can start a short-lived bootstrap CLI before its main local service.
  // Publish each private socket only after Desktop has finished its handshake.
  const name = "/desktop-" + process.pid + ".sock";
  // Leave room for the terminating NUL in macOS sockaddr_un.sun_path.
  // Keep publishing the same private endpoint even for deeply nested homes.
  const temp =
    Buffer.byteLength(dir + name) > 103
      ? fs.mkdtempSync("/tmp/manystride-socket-")
      : null;
  const socket = (temp || dir) + name;
  let published = false;
  let initializeId;
  function publish() {
    // Rename on the endpoint's volume even if the socket lives in /tmp.
    const link = endpoint + "." + process.pid + ".link";
    fs.symlinkSync(socket, link);
    fs.renameSync(link, endpoint);
    published = true;
  }
  process.on("exit", () => {
    try {
      if (published && fs.readlinkSync(endpoint) === socket)
        fs.unlinkSync(endpoint);
    } catch {}
    if (temp) {
      try {
        fs.unlinkSync(socket);
      } catch {}
      try {
        fs.rmdirSync(temp);
      } catch {}
    }
  });
  const options = args.filter(
    (arg, i) =>
      arg !== "--stdio" &&
      arg !== "--listen" &&
      args[i - 1] !== "--listen" &&
      !arg.startsWith("--listen="),
  );
  const server = spawn(cli, [...options, "--listen", "unix://" + socket], {
    stdio: ["ignore", "inherit", "inherit"],
  });
  let ws,
    ending = false;
  function stop() {
    if (ending) return;
    ending = true;
    ws?.close();
    server.kill("SIGTERM");
    setTimeout(() => server.kill("SIGKILL"), 5000).unref();
  }
  server.on("exit", (code) => process.exit(ending ? 0 : (code ?? 1)));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.on(signal, stop);
  process.on("exit", () => {
    if (server.exitCode === null) server.kill();
  });
  process.stdout.on("error", stop);
  process.stdin.on("end", stop);
  for (let n = 0; n < 200 && !ending; n++) {
    if (!fs.existsSync(socket)) {
      await wait(50);
      continue;
    }
    ws = openSocket(socket);
    const ready = await new Promise((resolve) => {
      ws.once("open", () => resolve(true));
      ws.once("error", () => resolve(false));
    });
    if (!ready) {
      await wait(50);
      continue;
    }
    ws.on("close", stop);
    ws.on("error", stop);
    ws.on("message", (data) => {
      const line = data.toString();
      process.stdout.write(line + "\n");
      // Desktop can proceed after the initialize response without sending
      // an initialized notification. Match its own request, including string IDs.
      if (published || initializeId == null) return;
      let response;
      try {
        response = JSON.parse(line);
      } catch {
        return;
      }
      if (response.id === initializeId && response.result && !response.error)
        publish();
    });
    createInterface({ input: process.stdin }).on("line", (line) => {
      if (!ending && line.trim()) {
        ws.send(line);
        if (!published && line.includes("initialize")) {
          let event;
          try {
            event = JSON.parse(line);
          } catch {
            return;
          }
          if (event.method === "initialize") initializeId = event.id;
        }
      }
    });
    break;
  }
  if (ws?.readyState !== 1) stop();
}
