import brand from "../shared/brand.json" with { type: "json" };
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import fs from "node:fs";
import { homedir } from "node:os";
import { endpoint } from "./transport.js";
import { requireDesktop, standaloneCli, wrapper } from "./environment.js";
async function desktopRunning() {
  const { executable } = requireDesktop();
  const { stdout } = await promisify(execFile)("/bin/ps", [
    "-ww",
    "-U",
    String(process.getuid()),
    "-o",
    "comm=",
  ]);
  return stdout.split("\n").some((line) => line.trim() === executable);
}
async function launchDesktop() {
  const { executable, cli } = requireDesktop();
  fs.accessSync(wrapper, fs.constants.X_OK);
  // Pass the override only to this new Desktop process, never to an existing instance.
  const child = spawn(executable, [], {
    cwd: homedir(),
    detached: true,
    stdio: "ignore",
    env: {
      ...process.env,
      MANYSTRIDE_NODE: process.execPath,
      MANYSTRIDE_BUNDLED_CLI: cli,
      CODEX_CLI_PATH: wrapper,
    },
  });
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("spawn", resolve);
  });
  child.unref();
}
export function desktopSession({
  running = desktopRunning,
  launch = launchDesktop,
  sleep = wait,
} = {}) {
  let generation = 0,
    phase = "idle",
    message = "";
  const status = () => ({ phase, message });
  function cancel() {
    generation++;
    phase = "idle";
    message = "";
  }
  function begin(connect, canSwitch) {
    if (["waiting", "starting"].includes(phase)) return status();
    if (!canSwitch()) throw Error("請先讓網頁任務結束，再切換共用模式。");
    const token = ++generation;
    phase = "waiting";
    message = `請在 ChatGPT 桌面版按 ⌘Q 完整退出，${brand.name} 會自動重開一次。`;
    async function run() {
      for (let i = 0; i < 600; i++) {
        if (token !== generation) return;
        if (!(await running())) break;
        if (i === 599) throw Error("已停止等待。準備好後可以再次切換。");
        await sleep(1000);
      }
      if (token !== generation) return;
      phase = "starting";
      message = "正在啟動桌面服務並驗證連線…";
      await sleep(1000);
      if (token !== generation) return;
      if (!canSwitch()) throw Error("網頁任務仍在執行，已取消切換。");
      const alreadyRunning = await running();
      if (token !== generation) return;
      if (!alreadyRunning) await launch();
      for (let i = 0; i < 60; i++) {
        if (token !== generation) return;
        await sleep(500);
        if (token !== generation) return;
        if (await connect()) {
          if (token === generation) cancel();
          return;
        }
      }
      throw Error("未收到桌面共用服務的回應。仍為獨立模式，草稿未送出。");
    }
    run().catch((err) => {
      if (token === generation) {
        phase = "failed";
        message = err.message;
      }
    });
    return status();
  }
  return { status, cancel, begin };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (!(await desktopRunning())) {
      await launchDesktop();
      for (let i = 0; i < 40 && !fs.existsSync(endpoint); i++) await wait(500);
    }
  } catch (error) {
    console.warn(error.message);
    if (!fs.existsSync(endpoint)) {
      try {
        standaloneCli();
        console.warn("將使用獨立 Codex CLI 啟動。");
      } catch (cliError) {
        console.error(cliError.message);
        process.exitCode = 1;
      }
    }
  }
}
