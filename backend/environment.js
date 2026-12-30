import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { userConfig } from "./config.js";

export const wrapper = fileURLToPath(new URL("./desktop-cli", import.meta.url));
const wrappers = [
  wrapper,
  path.resolve(path.dirname(wrapper), "../desktop-cli"),
];

function executable(file) {
  if (!file || !path.isAbsolute(file)) return false;
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function isCli(file) {
  return executable(file) && !wrappers.includes(fs.realpathSync(file));
}

// Memoize only the system lookup, not executable checks. A reconnect loop
// shouldn't start osascript on every poll if Desktop isn't installed.
let registered;
function registeredApp() {
  if (process.platform !== "darwin") return;
  if (registered !== undefined) return registered;
  try {
    registered = execFileSync(
      "/usr/bin/osascript",
      [
        "-l",
        "JavaScript",
        "-e",
        'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier("com.openai.codex").path.js',
      ],
      { encoding: "utf8", timeout: 2500, stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  } catch {
    registered = "";
  }
  return registered;
}

export function findDesktop({
  app = userConfig().chatgptApp,
  roots = ["/Applications", path.join(os.homedir(), "Applications")],
  lookup = registeredApp,
} = {}) {
  function inspect(bundle) {
    if (!bundle || !path.isAbsolute(bundle)) return;
    const contents = path.join(bundle, "Contents");
    const binary = path.join(contents, "MacOS/ChatGPT");
    if (!executable(binary)) return;
    const cli = [
      "Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
      "Resources/codex",
    ]
      .map((name) => path.join(contents, name))
      .find(isCli);
    if (cli) return { executable: fs.realpathSync(binary), cli };
  }
  if (app) return inspect(app);
  for (const root of roots) {
    const desktop = inspect(path.join(root, "ChatGPT.app"));
    if (desktop) return desktop;
  }
  return inspect(lookup());
}

export function requireDesktop() {
  const desktop = findDesktop();
  if (!desktop)
    throw Error(
      "找不到內含 Codex 的 ChatGPT.app。請檢查安裝位置或設定 config.json 的 chatgptApp。",
    );
  return desktop;
}

// The standalone server can run with a CLI-only installation. Never send
// Desktop's CODEX_CLI_PATH back to the wrapper as its own target.
export function standaloneCli(
  env = process.env,
  lookup = findDesktop,
  override = userConfig().codexCli,
) {
  if (override) {
    if (isCli(override)) return override;
    throw Error("config.json 的 codexCli 必須指向可執行的 Codex CLI。");
  }
  const cli =
    (env.PATH || "")
      .split(path.delimiter)
      .filter(path.isAbsolute)
      .map((dir) => path.join(dir, "codex"))
      .find(isCli) || lookup()?.cli;
  if (!cli)
    throw Error(
      "找不到 Codex CLI。請安裝內含 Codex 的 ChatGPT.app 或設定 config.json 的 codexCli。",
    );
  return cli;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log(requireDesktop().cli);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
