import { spawn } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import fs from "node:fs";
import { createInterface } from "node:readline";
import { endpoint, readEndpoint, socketFor } from "./transport.js";

const [cli, ...args] = process.argv.slice(2);
delete process.env.CODEX_CLI_PATH;
const index = args.indexOf("app-server");
const regular =
  index >= 0 &&
  (!args[index + 1] || args[index + 1].startsWith("-")) &&
  !args.some(
    (arg, n) =>
      /^--(?:print-startup-config|startup-|ws-|help|version)|^-[hV]$/.test(
        arg,
      ) ||
      (arg === "--listen" && args[n + 1] !== "stdio://") ||
      (arg.startsWith("--listen=") && arg !== "--listen=stdio://"),
  );
if (!regular) {
  const child = spawn(cli, args, { stdio: "inherit", windowsHide: true });
  child.on("error", () => process.exit(1));
  child.on("exit", (code) => process.exit(code ?? 1));
} else {
  const options = args.filter(
    (arg, n) =>
      !["--stdio", "--listen=stdio://", "--listen"].includes(arg) &&
      args[n - 1] !== "--listen",
  );
  const token = randomBytes(32).toString("hex");
  const digest = createHash("sha256").update(token).digest("hex");
  const child = spawn(
    cli,
    [
      ...options,
      "--listen",
      "ws://127.0.0.1:0",
      "--ws-auth",
      "capability-token",
      "--ws-token-sha256",
      digest,
    ],
    { stdio: ["ignore", "ignore", "pipe"], windowsHide: true },
  );
  let ws,
    published = false,
    stopping = false,
    requestId,
    port;
  const temp = endpoint + "." + process.pid;
  const deadline = setTimeout(() => stop(1), 20000);
  function unpublish() {
    try {
      if (published && readEndpoint().token === token) fs.unlinkSync(endpoint);
    } catch {}
    try {
      fs.unlinkSync(temp);
    } catch {}
  }
  function stop(code = 0) {
    if (stopping) return;
    stopping = true;
    clearTimeout(deadline);
    unpublish();
    ws?.terminate();
    child.kill();
    setTimeout(() => process.exit(code), 1500).unref();
    process.exitCode = code;
  }
  process.on("exit", () => {
    unpublish();
    if (child.exitCode === null) child.kill();
  });
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => stop());
  process.stdout.on("error", () => stop());
  process.stdin.on("end", () => stop());
  child.on("error", () => stop(1));
  child.on("exit", (code) => process.exit(process.exitCode ?? code ?? 1));
  // Wait for the bound listener reported by this exact child, not a guessed free port.
  createInterface({ input: child.stderr }).on("line", (line) => {
    if (ws || stopping) return;
    const match = line
      .replace(/\x1b\[[0-9;]*m/g, "")
      .match(/listening on:\s*ws:\/\/127\.0\.0\.1:(\d+)/);
    if (!match) return;
    port = Number(match[1]);
    ws = socketFor({ port, token });
    ws.on("error", () => stop(1));
    ws.on("close", () => stop());
    ws.on("message", (bytes) => {
      const line = bytes.toString();
      process.stdout.write(line + "\n");
      if (published || requestId == null) return;
      const event = JSON.parse(line);
      if (
        event.id !== requestId ||
        !event.result ||
        event.method ||
        event.error
      )
        return;
      clearTimeout(deadline);
      try {
        fs.writeFileSync(
          temp,
          JSON.stringify({ token, port, owner: process.pid }),
          { flag: "wx", mode: 0o600 },
        );
        fs.renameSync(temp, endpoint);
        published = true;
      } catch {
        console.error("Cannot publish private desktop endpoint.");
      }
    });
    ws.once("open", () => {
      createInterface({ input: process.stdin }).on("line", (line) => {
        if (stopping || !line.trim()) return;
        if (!published && requestId == null) {
          const msg = JSON.parse(line);
          if (msg.method === "initialize") requestId = msg.id;
        }
        ws.send(line);
      });
    });
  });
}
