import { runtimePath } from "../../shared/runtime-paths.js";
import { modePort, userConfig } from "../../backend/config.js";
import {
  bindWorkspace,
  findWorkspace,
  rememberWindowsWorkspace,
} from "../../backend/workspace-port.js";
import { createServer } from "node:net";
import { once } from "node:events";
import brand from "../../shared/brand.json" with { type: "json" };
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { prepare, previous, root, lock } from "../build/release.mjs";
import { preparePrivate, system, launchFile } from "../adapters/system.js";
import { standaloneCli } from "../adapters/environment.js";
import { shortcut } from "./shortcut.mjs";

export function configuration(args, settings = userConfig()) {
  const research = args.includes("--research"),
    mock = research || args.includes("--mock");
  const port = String(modePort({ mock, research }, settings));
  return {
    mock,
    research,
    port,
    url: "http://127.0.0.1:" + port,
    mode: research ? "research" : mock ? "mock" : "workspace",
  };
}

function selectPort(config, port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("Invalid workspace port.");
  config.port = String(port);
  config.url = "http://127.0.0.1:" + port;
}

// A current server reports its actual listening port over the launcher IPC
// channel. Older cached releases still require a fixed port before launch.
export async function workspaceReady(child, exited, config) {
  const message = once(child, "message", {
    signal: AbortSignal.timeout(25000),
  });
  const result = await Promise.race([message, exited]);
  if (!Array.isArray(result) || result[0]?.type !== "workspace")
    throw Error(brand.name + " server stopped during startup.");
  selectPort(config, result[0].port);
  if (!(await probe(config)))
    throw Error(brand.name + " server is unavailable.");
  return result[0].reused === true;
}

export async function probe({ url, mode }) {
  let response;
  try {
    response = await fetch(url + "/", {
      signal: AbortSignal.timeout(1800),
      redirect: "manual",
    });
  } catch (error) {
    if (error.cause?.code === "ECONNREFUSED") return false;
    throw error;
  }
  if (
    response.status !== 200 ||
    (response.headers.get("x-manystride-windows") ??
      response.headers.get("x-parallel-windows")) !== mode ||
    !/data-(?:manystride|parallel)-workspace| · Workspace<\/title>|Parallel · Codex/.test(
      await response.text(),
    )
  )
    throw Error(
      "This port is occupied by another service. Choose a free port in config.json.",
    );
  return true;
}

export function prepareBridge(base, release) {
  const dir = path.join(base, "private");
  preparePrivate(dir);
  // --previous can point to a build with the old desktop wrapper and environment.
  const legacy =
    JSON.parse(fs.readFileSync(path.join(release, "package.json"), "utf8"))
      .name === "parallel";
  const wrapper = path.join(
    release,
    "backend",
    legacy ? "parallel-cli.exe" : "manystride-cli.exe",
  );
  if (!fs.existsSync(wrapper)) {
    const out = wrapper + "." + process.pid + ".exe";
    system(
      "Add-Type -TypeDefinition ([IO.File]::ReadAllText($env:MANYSTRIDE_CS)) -OutputAssembly $env:MANYSTRIDE_OUT -OutputType ConsoleApplication",
      {
        MANYSTRIDE_CS: path.join(release, "backend", "Wrapper.cs"),
        MANYSTRIDE_OUT: out,
      },
      30000,
    );
    fs.renameSync(out, wrapper);
  }
  process.env.MANYSTRIDE_PRIVATE_DIR = dir;
  if (legacy) process.env.PARALLEL_PRIVATE_DIR = dir;
  return wrapper;
}
// Only cached releases predating config.json need these values. Derive them
// from this launch, never from inherited app, CLI or port overrides.
export function previousSettings(port, cli, settings = userConfig()) {
  const app = settings.chatgptApp || "";
  return {
    PORT: port,
    MANYSTRIDE_CHATGPT_APP: app,
    MANYSTRIDE_CODEX_CLI: cli,
    PARALLEL_CHATGPT_APP: app,
    PARALLEL_CODEX_CLI: cli,
    PARALLEL_NODE: process.execPath,
    PARALLEL_TEST_SOCKET: "",
    PARALLEL_LAUNCHED: "1",
    PARALLEL_SOURCE: root,
    PARALLEL_PREVIOUS: "1",
  };
}
function bridge(base, release, overrides) {
  delete process.env.MANYSTRIDE_PRIVATE_DIR;
  delete process.env.PARALLEL_PRIVATE_DIR;
  try {
    prepareBridge(base, release);
    execFileSync(process.execPath, ["backend/desktop-session.js"], {
      cwd: release,
      env: { ...process.env, ...overrides },
      stdio: "inherit",
      timeout: 40000,
      windowsHide: true,
    });
  } catch (error) {
    console.warn(
      "Desktop integration unavailable. Continuing with standalone Codex.",
      error.message,
    );
  }
}

async function open({ url, mock }) {
  if (!mock) {
    try {
      const r = await fetch(url + "/api", {
        method: "POST",
        headers: { Origin: url, "Content-Type": "application/json" },
        body: '{"op":"state"}',
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) throw Error(await r.text());
      console.log(
        (await r.json()).shared
          ? "Connected to desktop."
          : "Standalone CLI mode. Desktop tasks are not synchronized.",
      );
    } catch (error) {
      console.warn("Check Codex connection and login.", error.message);
    }
  }
  console.log(url + "/");
  try {
    await launchFile(null, [url + "/"]);
  } catch {
    console.warn("Open the URL above in a browser.");
  }
}

async function main() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (
    !(
      major > 22 ||
      (major === 22 && minor >= 12) ||
      (major === 20 && minor >= 19)
    )
  )
    throw Error("Install Node.js 22.12+ with npm.");
  if (process.platform !== "win32" || !process.env.LOCALAPPDATA)
    throw Error("This launcher requires native Windows.");
  const base = runtimePath(process.env.LOCALAPPDATA);
  fs.mkdirSync(path.join(base, "logs"), { recursive: true });
  const args = process.argv.slice(2);
  const config = configuration(args);
  const { port, mock, research } = config;
  delete process.env.MANYSTRIDE_TEST_SOCKET;
  delete process.env.CODEX_CLI_PATH;
  let child, exited;
  const stop = () => {
    if (child?.connected) child.send("shutdown");
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    const cache = path.join(base, "cache");
    // A slow build or a different port must not determine which copy owns the link.
    if (!mock) {
      try {
        await lock(cache, "desktop-shortcut", () => shortcut(base, root));
      } catch {
        console.warn("Desktop shortcut skipped.");
      }
    }
    await lock(cache, "port-" + port, async () => {
      if (mock) {
        if (await probe(config)) return;
      } else {
        const existing = await findWorkspace();
        if (existing) {
          selectPort(config, existing);
          if (await probe(config)) return;
        }
      }
      const previousBuild = args.includes("--previous");
      const release = previousBuild ? previous(base) : await prepare(base);
      const cli = mock ? "" : standaloneCli();
      const legacy =
        previousBuild &&
        !fs.existsSync(path.join(release, "backend/config.js"));
      const automatic =
        !mock && fs.existsSync(path.join(release, "backend/workspace-port.js"));
      if (!mock && !automatic) {
        const reservation = createServer();
        selectPort(config, await bindWorkspace(reservation));
        await new Promise((resolve) => reservation.close(resolve));
      }
      const overrides = legacy ? previousSettings(config.port, cli) : {};
      // Only a launch timestamp, mode and build id. No arguments or session data.
      try {
        fs.writeFileSync(
          path.join(base, "logs", config.mode + ".json"),
          JSON.stringify({
            started: new Date().toISOString(),
            mode: config.mode,
            release: path.basename(release),
          }),
        );
      } catch {}
      if (!mock) bridge(base, release, overrides);
      child = spawn(
        process.execPath,
        [
          "backend/server.js",
          ...(legacy || automatic ? [] : ["--port=" + config.port]),
          ...(mock ? ["--mock"] : []),
          ...(research ? ["--research"] : []),
        ],
        {
          cwd: release,
          stdio: ["ignore", "inherit", "inherit", "ipc"],
          windowsHide: true,
          env: {
            ...process.env,
            MANYSTRIDE_LAUNCHED: "1",
            MANYSTRIDE_SOURCE: root,
            MANYSTRIDE_PREVIOUS: previousBuild ? "1" : "0",
            ...overrides,
          },
        },
      );
      exited = new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (code) => resolve(code ?? 1));
      });
      if (automatic) {
        if (await workspaceReady(child, exited, config)) child = undefined;
        return;
      }
      for (let n = 0; n < 140; n++) {
        if ((await Promise.race([exited, delay(180)])) !== undefined)
          throw Error(brand.name + " server stopped during startup.");
        if (await probe(config)) {
          if (!mock)
            await rememberWindowsWorkspace(Number(config.port), child.pid);
          return;
        }
      }
      throw Error(brand.name + " did become ready in time.");
    });
    if (config.port !== port)
      console.log("Using fallback port " + config.port + ".");
    await open(config);
    if (child) {
      console.log(
        "Keep this window open. Press Ctrl+C to stop " + brand.name + ".",
      );
      process.exitCode = await exited;
    }
  } catch (error) {
    stop();
    throw error;
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url))
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
