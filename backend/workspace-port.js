import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { defaultFallbackPorts, userConfig } from "./config.js";
import { directory, locked, replace } from "./private-files.js";

const host = "127.0.0.1";
export const workspaceInstance = randomUUID();

export function workspacePorts(config = userConfig()) {
  const fallbacks = config.fallbackPorts ?? defaultFallbackPorts;
  return [...new Set([config.port, ...fallbacks])].filter(
    (port) => port !== config.mockPort && port !== config.researchPort,
  );
}

function runFile(home) {
  if (!path.isAbsolute(home)) throw Error("Invalid home directory.");
  return path.join(
    directory(directory(home, ".manystride"), "run"),
    "workspace.json",
  );
}

// A port number alone may now belong to another application. Never POST to
// a discovered listener or follow a redirect while identifying a workspace.
function identify(port, expected, preferred = false) {
  return new Promise((resolve) => {
    const request = http.get(
      { host, port, path: "/", agent: false },
      (response) => {
        const headers = response.headers;
        const windows =
          headers["x-manystride-windows"] ?? headers["x-parallel-windows"];
        const mode = headers["x-manystride-mode"] ?? windows;
        // Older macOS workspaces only have a recognizable page on the configured port.
        if (
          response.statusCode !== 200 ||
          (mode ? mode !== "workspace" : !preferred) ||
          (expected?.instance &&
            headers["x-manystride-instance"] !== expected.instance) ||
          (expected?.windowsPid && windows !== "workspace")
        ) {
          response.destroy();
          return resolve(false);
        }
        let html = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          html += chunk;
          if (html.length > 262144) response.destroy();
        });
        response.once("end", () => {
          if (
            !response.complete ||
            html.includes("<body data-mock>") ||
            !(
              /data-(?:manystride|parallel)-workspace|Parallel · Codex/.test(
                html,
              ) ||
              (html.includes(" · Workspace</title>") &&
                html.includes('id="skillNav"'))
            )
          )
            return resolve(false);
          if (/src="\/(?:frontend|src)\/bootstrap\.js"/.test(html))
            return resolve("legacy");
          resolve(true);
        });
        response.once("close", () => resolve(false));
        response.once("error", () => resolve(false));
      },
    );
    const timer = setTimeout(() => request.destroy(), 1000);
    request.once("close", () => {
      clearTimeout(timer);
      resolve(false);
    });
    request.once("error", () => resolve(false));
  });
}

function previous(file) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 1024) return;
    const { port, instance, windowsPid } = JSON.parse(
      fs.readFileSync(file, "utf8"),
    );
    if (!Number.isInteger(port) || port < 1 || port > 65535) return;
    if (typeof instance === "string" && instance.length === 36)
      return { port, instance };
    if (Number.isSafeInteger(windowsPid) && windowsPid > 0) {
      process.kill(windowsPid, 0);
      return { port, windowsPid };
    }
  } catch {
    // A stale or missing runtime hint is harmless.
  }
}

export async function findWorkspace(
  config = userConfig(),
  home = os.homedir(),
) {
  const ports = workspacePorts(config);
  const saved = previous(runFile(home));
  if (
    saved &&
    saved.port !== config.mockPort &&
    saved.port !== config.researchPort &&
    (await identify(saved.port, saved)) === true
  )
    return saved.port;
  // Limit simultaneous connections even for a long user-supplied list.
  const batchSize = 8;
  for (let i = 0; i < ports.length; i += batchSize) {
    const batch = ports.slice(i, i + batchSize);
    const matches = await Promise.all(
      batch.map((port) => identify(port, undefined, port === config.port)),
    );
    const found = matches.findIndex(Boolean);
    if (found < 0) continue;
    if (matches[found] === "legacy")
      throw Error(
        "舊版工作區後台正在執行。請先保存草稿，等任務結束後在原本的啟動視窗按 Control+C，再雙擊啟動檔。",
      );
    return batch[found];
  }
}

// --previous can run a cached Windows build that predates instance headers.
// Its launcher has verified the Windows workspace response and owns this PID.
export function rememberWindowsWorkspace(
  port,
  windowsPid,
  home = os.homedir(),
) {
  const file = runFile(home);
  return locked(file, () => replace(file, { port, windowsPid }, 1024), 300);
}

// Bind the real HTTP server. Never release a probe socket and assume the
// port is still free. Only the OS allocation may need a retry for a mock port.
export async function bindWorkspace(server, config = userConfig()) {
  for (const port of [...workspacePorts(config), 0]) {
    for (let n = 0; n < 8; n++) {
      try {
        server.listen(port, host);
        await once(server, "listening");
      } catch (error) {
        if (port && ["EADDRINUSE", "EACCES"].includes(error.code)) break;
        throw error;
      }
      const actual = server.address().port;
      if (actual !== config.mockPort && actual !== config.researchPort)
        return actual;
      await new Promise((resolve) => server.close(resolve));
    }
  }
  throw Error("No free workspace port.");
}

export async function listenWorkspace(
  server,
  config = userConfig(),
  home = os.homedir(),
) {
  const file = runFile(home);
  // Serialize discovery and binding across copies, including two concurrent
  // launches where all fixed ports are occupied.
  return locked(
    file,
    async () => {
      const existing = await findWorkspace(config, home);
      if (existing) return { port: existing, reused: true };
      const port = await bindWorkspace(server, config);
      replace(file, { port, instance: workspaceInstance }, 1024);
      return { port, reused: false };
    },
    300,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const port = await findWorkspace();
    if (port) console.log(port);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
