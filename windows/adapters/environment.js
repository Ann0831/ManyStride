import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { system } from "./system.js";
import { userConfig } from "./config.js";
import { execFileSync } from "node:child_process";

export const wrapper = fileURLToPath(
  new URL("./manystride-cli.exe", import.meta.url),
);
function file(p) {
  try {
    return (
      !!p &&
      path.isAbsolute(p) &&
      fs.statSync(p).isFile() &&
      fs.realpathSync(p) !== wrapper
    );
  } catch {
    return false;
  }
}
function inspect(root) {
  for (const base of [root, path.join(root, "app")]) {
    for (const name of ["Codex.exe", "ChatGPT.exe"]) {
      const executable = path.join(base, name);
      if (!file(executable)) continue;
      for (const rel of [
        "resources/codex.exe",
        "resources/codex-cli/codex.exe",
        "resources/bin/codex.exe",
      ]) {
        const cli = path.join(base, rel);
        if (file(cli)) return { executable, cli };
      }
      const override = userConfig().codexCli || cliOnPath(process.env);
      if (file(override) && /\.exe$/i.test(override))
        return { executable, cli: override };
    }
  }
}
let cached;
export function findDesktop() {
  if (cached !== undefined) return cached;
  const env = process.env;
  const override = userConfig().chatgptApp;
  if (override) {
    if (!path.isAbsolute(override)) return;
    const app = inspect(file(override) ? path.dirname(override) : override);
    if (app && file(override)) app.executable = override;
    return (cached = app || null);
  }
  const roots = [];
  try {
    roots.push(
      ...system(
        `Get-AppxPackage | Where-Object { $_.Name -in @('OpenAI.Codex','OpenAI.ChatGPT-Desktop','OpenAI.ChatGPT') } | Sort-Object Name -Descending | ForEach-Object { $_.InstallLocation }`,
      ).split(/\r?\n/),
    );
  } catch {}
  for (const parent of [
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Programs"),
    env.ProgramFiles,
  ]) {
    if (parent)
      for (const name of ["Codex", "ChatGPT"])
        roots.push(path.join(parent, name));
  }
  for (const root of roots.filter((p) => p && path.isAbsolute(p))) {
    const app = inspect(root);
    if (app) return (cached = app);
  }
  return (cached = null);
}
export function requireDesktop() {
  const app = findDesktop();
  if (!app)
    throw Error(
      "Windows desktop integration unavailable. Check chatgptApp and codexCli in config.json.",
    );
  return app;
}
function cliOnPath(env) {
  const roots = (env.PATH || env.Path || "")
    .split(path.delimiter)
    .map((p) => p.replace(/^"|"$/g, ""))
    .filter(path.isAbsolute);
  if (env.APPDATA) roots.push(path.join(env.APPDATA, "npm"));
  if (env.USERPROFILE) roots.push(path.join(env.USERPROFILE, ".local", "bin"));
  for (const dir of roots) {
    const pkg = path.join(dir, "node_modules", "@openai", "codex");
    const arch = process.arch === "arm64" ? "arm64" : "x64";
    const target = arch === "arm64" ? "aarch64" : "x86_64";
    const vendor = "vendor/" + target + "-pc-windows-msvc/codex/codex.exe";
    for (const candidate of [
      path.join(dir, "codex.exe"),
      path.join(pkg, vendor),
      path.join(pkg, "node_modules", "@openai", "codex-win32-" + arch, vendor),
      path.join(pkg, "bin", "codex.js"),
    ]) {
      if (file(candidate)) return candidate;
    }
  }
}
export function standaloneCli(
  env = process.env,
  lookup = findDesktop,
  override = userConfig().codexCli,
) {
  if (override) {
    if (file(override) && /\.(exe|js|mjs)$/i.test(override)) return override;
    throw Error(
      "codexCli in config.json must point to codex.exe, codex.js or codex.mjs.",
    );
  }
  const cli = cliOnPath(env) || lookup()?.cli;
  if (cli) return cli;
  throw Error(
    "Codex CLI not found. Install Codex and run codex login, or set codexCli in config.json.",
  );
}
export function desktopRunning() {
  const { executable } = requireDesktop();
  return (
    system(
      "Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($env:MANYSTRIDE_EXE)) -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:MANYSTRIDE_EXE } | ForEach-Object { $_.Id }; exit 0",
      { MANYSTRIDE_EXE: executable },
    ) !== ""
  );
}
export function checkTransport(cli) {
  const help = execFileSync(cli, ["app-server", "--help"], {
    windowsHide: true,
    timeout: 10000,
    encoding: "utf8",
  });
  if (
    !["--ws-auth", "--ws-token-sha256", "capability-token"].every((s) =>
      help.includes(s),
    )
  )
    throw Error("Desktop CLI lacks authenticated WebSocket support.");
}
